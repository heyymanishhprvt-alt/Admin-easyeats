// Rider operations for the Easy Eats admin server.
// Adds: rider applications + approval, admin -> rider order assignment, rider earnings / payouts /
// cash deposits, online-offline history, rider analytics, and the rider-app endpoints that feed them.
// Everything is mounted by ONE call from server.ts: registerRiderOps(app, deps).
// Existing routes and tables are not modified; pickup/delivery keep using the existing
// PATCH /orders/:id/status and POST /orders/:id/deliver endpoints.
import crypto from "crypto";
import type { EventEmitter } from "events";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { initRiderSchema } from "./schema";

export interface RiderDeps {
  db: any; // better-sqlite3 Database
  requireAuth: (...roles: any[]) => any;
  wrap: (fn: (req: any, res: Response, next: NextFunction) => any) => any;
  HttpError: new (status: number, message: string) => Error;
  audit: (req: Request | null, userId: string | null | undefined, action: string, detail?: Record<string, unknown>) => void;
  createRateLimiter: (windowMs: number, limit: number) => any;
  hashPassword: (pw: string) => Promise<string>;
  encrypt: (s: string) => string;
  decrypt: (s: string) => string;
  readUserPhone: (u: any) => string;
  blindIndex: (s: string) => string;
  bus: EventEmitter;
  ORDER_STAFF: readonly string[];
  OWNER: readonly string[];
}

const MIN = 60_000;
const DAY = 86_400_000;
const ONLINE_FRESH_MS = 3 * MIN; // heartbeat older than this = treated as offline

const UUID = z.string().uuid();
const Paise = z.number().int().min(0).max(5_000_000);
const iso = () => new Date().toISOString();

export function registerRiderOps(app: express.Express, d: RiderDeps) {
  const { db, requireAuth, wrap, HttpError, audit, bus, ORDER_STAFF, OWNER } = d;
  initRiderSchema(db);

  // ---------------------------------------------------------------- helpers
  const getSetting = (key: string): string | null => {
    const r = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    return r ? r.value : null;
  };
  const offerSeconds = () => {
    const n = Number(getSetting("riderOfferSeconds"));
    return Number.isFinite(n) && n >= 15 && n <= 900 ? Math.floor(n) : 60;
  };
  const defaultRatePaise = () => {
    const n = Number(getSetting("riderDefaultPaise"));
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  };
  const rateFor = (riderId: string) => {
    const p = db.prepare("SELECT per_delivery_paise FROM rider_profiles WHERE user_id = ?").get(riderId) as
      | { per_delivery_paise: number }
      | undefined;
    return p && p.per_delivery_paise > 0 ? p.per_delivery_paise : defaultRatePaise();
  };

  function normalizePhone(raw: string): string {
    const digits = String(raw).replace(/\D/g, "");
    if (/^[6-9]\d{9}$/.test(digits)) return digits;
    if (digits.length === 12 && digits.startsWith("91") && /^[6-9]\d{9}$/.test(digits.slice(2))) return digits.slice(2);
    throw new HttpError(400, "Enter a 10-digit Indian mobile number");
  }
  const shortId = (id: string) => id.slice(0, 8);
  const parseZones = (raw: string | null | undefined): string[] => {
    try {
      const v = JSON.parse(raw || "[]");
      return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  const isFresh = (lastSeen: string | null | undefined) =>
    !!lastSeen && Date.now() - new Date(lastSeen).getTime() <= ONLINE_FRESH_MS;

  function dateRange(q: { from?: string; to?: string }, defaultDays = 7) {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - defaultDays * DAY);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || from >= to) throw new HttpError(400, "Invalid date range");
    if (to.getTime() - from.getTime() > 400 * DAY) throw new HttpError(400, "Date range too long");
    return { from: from.toISOString(), to: to.toISOString() };
  }
  // tz = minutes east of UTC (IST = 330)
  const tzOf = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && Math.abs(n) <= 840 ? Math.trunc(n) : 330;
  };
  const startOfLocalDay = (tz: number, daysBack = 0) => {
    const local = Date.now() + tz * MIN;
    return new Date(Math.floor(local / DAY) * DAY - daysBack * DAY - tz * MIN).toISOString();
  };
  const startOfLocalMonth = (tz: number) => {
    const l = new Date(Date.now() + tz * MIN);
    return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), 1) - tz * MIN).toISOString();
  };
  const rangeFor = (name: string, tz: number) => {
    const from = name === "month" ? startOfLocalMonth(tz) : startOfLocalDay(tz, name === "week" ? 6 : 0);
    return { from, to: new Date(Date.now() + MIN).toISOString() };
  };

  // Online time per rider inside [from, to), from the session history.
  function onlineMsByRider(from: string, to: string, riderId?: string): Map<string, number> {
    const rows = db
      .prepare(
        `SELECT rider_id, started_at, last_ping_at, ended_at FROM rider_sessions
         WHERE started_at < ? AND COALESCE(ended_at, last_ping_at) >= ? ${riderId ? "AND rider_id = ?" : ""}`
      )
      .all(...(riderId ? [to, from, riderId] : [to, from])) as Record<string, string>[];
    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    const nowMs = Date.now();
    const out = new Map<string, number>();
    for (const r of rows) {
      const start = Math.max(Date.parse(r.started_at), fromMs);
      let endMs: number;
      if (r.ended_at) endMs = Date.parse(r.ended_at);
      else if (nowMs - Date.parse(r.last_ping_at) <= ONLINE_FRESH_MS) endMs = nowMs;
      else endMs = Date.parse(r.last_ping_at);
      const end = Math.min(endMs, toMs);
      if (end > start) out.set(r.rider_id, (out.get(r.rider_id) || 0) + (end - start));
    }
    return out;
  }
  const minutes = (ms: number) => Math.round(ms / MIN);

  function balances(riderId: string) {
    const e = db
      .prepare("SELECT COALESCE(SUM(amount_paise),0) AS earned, COALESCE(SUM(cod_collected_paise),0) AS cod FROM rider_earnings WHERE rider_id = ?")
      .get(riderId) as { earned: number; cod: number };
    const p = db.prepare("SELECT COALESCE(SUM(amount_paise),0) AS s FROM rider_payouts WHERE rider_id = ?").get(riderId) as { s: number };
    const c = db.prepare("SELECT COALESCE(SUM(amount_paise),0) AS s FROM rider_cash_deposits WHERE rider_id = ?").get(riderId) as { s: number };
    return {
      earnedPaise: e.earned,
      paidPaise: p.s,
      balanceDuePaise: e.earned - p.s,
      codCollectedPaise: e.cod,
      depositedPaise: c.s,
      cashInHandPaise: e.cod - c.s,
    };
  }

  function ratingFor(riderId: string) {
    const r = db
      .prepare(
        `SELECT ROUND(AVG(r.rating), 2) AS avg, COUNT(*) AS n FROM reviews r
         JOIN orders o ON o.id = r.order_id WHERE o.rider_id = ? AND r.hidden = 0`
      )
      .get(riderId) as { avg: number | null; n: number };
    return { rating: r.n ? Number(r.avg) : null, ratingCount: r.n };
  }

  // Release an order from a rider (only while the order is still before pickup).
  function releaseOrder(orderId: string, riderId: string) {
    db.prepare("UPDATE orders SET rider_id = NULL WHERE id = ? AND rider_id = ? AND status IN ('accepted','preparing')").run(orderId, riderId);
  }
  function emitOrder(orderId: string) {
    const o = db.prepare("SELECT status FROM orders WHERE id = ?").get(orderId) as { status: string } | undefined;
    if (o) bus.emit("order_status", { id: orderId, to: o.status });
  }

  // Offers nobody answered in time go back to the pool.
  function sweepExpired() {
    const now = iso();
    const rows = db.prepare("SELECT id, order_id, rider_id FROM order_assignments WHERE status = 'offered' AND expires_at < ?").all(now) as {
      id: number;
      order_id: string;
      rider_id: string;
    }[];
    if (!rows.length) return;
    db.transaction(() => {
      for (const r of rows) {
        const ch = db.prepare("UPDATE order_assignments SET status = 'expired', responded_at = ? WHERE id = ? AND status = 'offered'").run(now, r.id);
        if (ch.changes) releaseOrder(r.order_id, r.rider_id);
      }
    })();
    for (const r of rows) emitOrder(r.order_id);
  }
  const sweepTimer = setInterval(() => {
    try {
      sweepExpired();
    } catch {
      /* never crash the server from a background sweep */
    }
  }, 15_000);
  sweepTimer.unref?.();

  function riderCard(orderId: string, riderId: string, reveal: boolean) {
    const o = db
      .prepare(
        `SELECT o.id, o.status, o.payment_method, o.total_paise, o.address_enc, o.user_id, u.name AS customer_name, u.phone AS customer_phone, u.phone_enc AS customer_phone_enc
         FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?`
      )
      .get(orderId) as Record<string, any> | undefined;
    if (!o) return null;
    const a = db
      .prepare(
        `SELECT status, rider_amount_paise, offered_at, expires_at FROM order_assignments
         WHERE order_id = ? AND rider_id = ? AND status IN ('offered','accepted') ORDER BY id DESC LIMIT 1`
      )
      .get(orderId, riderId) as Record<string, any> | undefined;
    const items = db.prepare("SELECT name, qty FROM order_items WHERE order_id = ?").all(orderId) as { name: string; qty: number }[];
    const cod = o.payment_method === "cod";
    const card: Record<string, any> = {
      orderId: o.id,
      shortId: shortId(o.id),
      orderStatus: o.status,
      stage: o.status === "out_for_delivery" ? "delivering" : "picking_up",
      readyForPickup: o.status === "preparing" || o.status === "out_for_delivery",
      restaurant: {
        name: getSetting("restaurantName") || "Restaurant",
        address: getSetting("restaurantAddress") || "",
        phone: getSetting("restaurantPhone") || "",
      },
      items,
      paymentType: cod ? "Cash" : "Prepaid",
      totalPaise: o.total_paise,
      collectCashPaise: cod ? o.total_paise : 0,
      riderAmountPaise: a ? a.rider_amount_paise : 0,
      assignmentStatus: a ? a.status : null,
      offeredAt: a ? a.offered_at : null,
      expiresAt: a ? a.expires_at : null,
      secondsLeft: a && a.status === "offered" ? Math.max(0, Math.ceil((Date.parse(a.expires_at) - Date.now()) / 1000)) : 0,
    };
    if (reveal) {
      card.customer = {
        name: o.customer_name,
        phone: d.readUserPhone({ phone: o.customer_phone, phone_enc: o.customer_phone_enc }),
        address: d.decrypt(o.address_enc),
      };
    }
    return card;
  }

  // ---------------------------------------------------------------- CORS (rider/customer API only)
  const allowedOrigins = (process.env.RIDER_APP_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  app.use(["/rider", "/auth", "/orders", "/devices", "/menu"], (req: Request, res: Response, next: NextFunction) => {
    const origin = req.get("origin");
    if (origin) {
      let sameHost = false;
      try {
        const reqHost = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim().toLowerCase();
        sameHost = Boolean(reqHost) && new URL(origin).host.toLowerCase() === reqHost;
      } catch {
        sameHost = false;
      }
      if (sameHost || allowedOrigins.includes(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
      }
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Authorization,Content-Type,Idempotency-Key");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  const router = Router();
  const riderLimiter = d.createRateLimiter(60_000, 240);
  const applyLimiter = d.createRateLimiter(60 * MIN, 10);
  router.use("/rider", riderLimiter);

  // ================================================================
  // RIDER APP: application, profile
  // ================================================================
  const ApplySchema = z.object({
      name: z.string().trim().min(2).max(60),
      phone: z.string().trim().min(10).max(20),
      password: z.string().min(10).max(72),
      email: z.string().trim().max(120).optional(),
      city: z.string().trim().max(60).default(""),
      zones: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
      vehicleType: z.string().trim().max(40).default(""),
      vehicleModel: z.string().trim().max(60).default(""),
      vehicleNumber: z.string().trim().max(20).default(""),
      licenseNumber: z.string().trim().max(30).default(""),
    });

  router.post(
    "/rider/apply",
    applyLimiter,
    wrap(async (req, res) => {
      const b = ApplySchema.parse(req.body);
      if (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) throw new HttpError(400, "Enter a valid email address");
      const phone = normalizePhone(b.phone);
      const exists = db
        .prepare("SELECT 1 AS x FROM users WHERE phone = ? OR phone_hash = ? OR phone_hash = ?")
        .get(phone, phone, d.blindIndex(phone));
      if (exists) throw new HttpError(409, "That mobile number is already registered");
      const id = crypto.randomUUID();
      const pwHash = await d.hashPassword(b.password);
      try {
        db.transaction(() => {
          // role stays 'customer' until an admin approves: no rider powers while pending.
          db.prepare("INSERT INTO users (id, name, phone, phone_enc, phone_hash, password_hash, role) VALUES (?, ?, ?, ?, ?, ?, 'customer')").run(
            id,
            b.name,
            phone,
            phone,
            phone,
            pwHash
          );
          db.prepare(
            `INSERT INTO rider_profiles (user_id, status, email, city, vehicle_type, vehicle_model, vehicle_number, license_number, zones)
             VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?)`
          ).run(id, b.email || null, b.city, b.vehicleType, b.vehicleModel, b.vehicleNumber, b.licenseNumber, JSON.stringify(b.zones));
        })();
      } catch {
        throw new HttpError(409, "That mobile number is already registered");
      }
      audit(req, id, "rider_applied", { userId: id });
      res.status(201).json({ status: "pending" });
    })
  );

  function meView(userId: string) {
    const u = db.prepare("SELECT id, name, role, phone, phone_enc, is_online, last_seen_at FROM users WHERE id = ?").get(userId) as Record<string, any>;
    const p = db.prepare("SELECT * FROM rider_profiles WHERE user_id = ?").get(userId) as Record<string, any> | undefined;
    if (!p) return null;
    const status = u.role === "rider" ? "approved" : p.status;
    return {
      id: u.id,
      name: u.name,
      phone: d.readUserPhone(u),
      email: p.email || "",
      status,
      rejectReason: status === "rejected" ? p.reject_reason || "" : "",
      city: p.city,
      vehicle: { type: p.vehicle_type, model: p.vehicle_model, number: p.vehicle_number, license: p.license_number },
      zones: parseZones(p.zones),
      perDeliveryPaise: p.per_delivery_paise > 0 ? p.per_delivery_paise : defaultRatePaise(),
      isOnline: Boolean(u.is_online) && isFresh(u.last_seen_at),
    };
  }

  router.get(
    "/rider/me",
    requireAuth("customer", "rider"),
    wrap(async (req, res) => {
      const v = meView(req.user.id);
      if (!v) throw new HttpError(404, "This account is not a rider account");
      res.json(v);
    })
  );

  const ProfileUpdate = z.object({
    name: z.string().trim().min(2).max(60).optional(),
    email: z.string().trim().max(120).optional(),
    city: z.string().trim().max(60).optional(),
    zones: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    vehicleType: z.string().trim().max(40).optional(),
    vehicleModel: z.string().trim().max(60).optional(),
    vehicleNumber: z.string().trim().max(20).optional(),
    licenseNumber: z.string().trim().max(30).optional(),
  });
  function applyProfileUpdate(userId: string, b: z.infer<typeof ProfileUpdate>) {
    if (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) throw new HttpError(400, "Enter a valid email address");
    const cur = db.prepare("SELECT * FROM rider_profiles WHERE user_id = ?").get(userId) as Record<string, any>;
    db.transaction(() => {
      if (b.name) db.prepare("UPDATE users SET name = ? WHERE id = ?").run(b.name, userId);
      db.prepare(
        `UPDATE rider_profiles SET email = ?, city = ?, zones = ?, vehicle_type = ?, vehicle_model = ?, vehicle_number = ?, license_number = ? WHERE user_id = ?`
      ).run(
        b.email !== undefined ? b.email || null : cur.email,
        b.city ?? cur.city,
        b.zones ? JSON.stringify(b.zones) : cur.zones,
        b.vehicleType ?? cur.vehicle_type,
        b.vehicleModel ?? cur.vehicle_model,
        b.vehicleNumber ?? cur.vehicle_number,
        b.licenseNumber ?? cur.license_number,
        userId
      );
    })();
  }

  router.patch(
    "/rider/me",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const b = ProfileUpdate.parse(req.body);
      if (!db.prepare("SELECT 1 AS x FROM rider_profiles WHERE user_id = ?").get(req.user.id)) throw new HttpError(404, "Rider profile not found");
      applyProfileUpdate(req.user.id, b);
      res.json(meView(req.user.id));
    })
  );

  // A rejected applicant can fix their details and apply again.
  router.put(
    "/rider/application",
    requireAuth("customer"),
    wrap(async (req, res) => {
      const b = ProfileUpdate.parse(req.body);
      const p = db.prepare("SELECT status FROM rider_profiles WHERE user_id = ?").get(req.user.id) as { status: string } | undefined;
      if (!p) throw new HttpError(404, "No rider application found");
      if (p.status !== "rejected") throw new HttpError(409, "Your application is not rejected");
      applyProfileUpdate(req.user.id, b);
      db.prepare("UPDATE rider_profiles SET status = 'pending', reject_reason = NULL, reviewed_by = NULL, reviewed_at = NULL WHERE user_id = ?").run(req.user.id);
      audit(req, req.user.id, "rider_reapplied", { userId: req.user.id });
      res.json(meView(req.user.id));
    })
  );

  // ================================================================
  // RIDER APP: today's numbers, history, earnings
  // ================================================================
  router.get(
    "/rider/summary",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const tz = tzOf(req.query.tz);
      const today = rangeFor("today", tz);
      const week = rangeFor("week", tz);
      const t = db
        .prepare(
          `SELECT COUNT(*) AS n, COALESCE(SUM(e.amount_paise),0) AS earned, COALESCE(SUM(o.total_paise),0) AS collection
           FROM rider_earnings e JOIN orders o ON o.id = e.order_id
           WHERE e.rider_id = ? AND e.delivered_at >= ? AND e.delivered_at < ?`
        )
        .get(req.user.id, today.from, today.to) as { n: number; earned: number; collection: number };
      const w = db
        .prepare("SELECT COALESCE(SUM(amount_paise),0) AS earned, COUNT(*) AS n FROM rider_earnings WHERE rider_id = ? AND delivered_at >= ? AND delivered_at < ?")
        .get(req.user.id, week.from, week.to) as { earned: number; n: number };
      const online = onlineMsByRider(today.from, today.to, req.user.id).get(req.user.id) || 0;
      const bal = balances(req.user.id);
      const r = ratingFor(req.user.id);
      res.json({
        earningsPaise: t.earned,
        deliveries: t.n,
        totalCollectionPaise: t.collection,
        onlineMinutes: minutes(online),
        rating: r.rating,
        ratingCount: r.ratingCount,
        weekEarningsPaise: w.earned,
        weekDeliveries: w.n,
        cashInHandPaise: bal.cashInHandPaise,
        balanceDuePaise: bal.balanceDuePaise,
      });
    })
  );

  router.get(
    "/rider/history",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const q = z.object({ range: z.enum(["today", "week", "month"]).default("today"), tz: z.any().optional() }).parse(req.query);
      const r = rangeFor(q.range, tzOf(q.tz));
      const rows = db
        .prepare(
          `SELECT e.order_id, e.amount_paise, e.cod_collected_paise, e.delivered_at, o.total_paise, o.payment_method
           FROM rider_earnings e JOIN orders o ON o.id = e.order_id
           WHERE e.rider_id = ? AND e.delivered_at >= ? AND e.delivered_at < ?
           ORDER BY e.delivered_at DESC LIMIT 200`
        )
        .all(req.user.id, r.from, r.to) as Record<string, any>[];
      res.json({
        restaurant: getSetting("restaurantName") || "Restaurant",
        items: rows.map((x) => ({
          orderId: x.order_id,
          shortId: shortId(x.order_id),
          deliveredAt: x.delivered_at,
          totalPaise: x.total_paise,
          earningPaise: x.amount_paise,
          paymentType: x.payment_method === "cod" ? "Cash" : "Prepaid",
          cashCollected: x.payment_method === "cod" && x.cod_collected_paise > 0,
        })),
      });
    })
  );

  router.get(
    "/rider/earnings",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const tz = tzOf(req.query.tz);
      const week = rangeFor("week", tz);
      const bal = balances(req.user.id);
      const w = db
        .prepare("SELECT COALESCE(SUM(amount_paise),0) AS earned, COUNT(*) AS n FROM rider_earnings WHERE rider_id = ? AND delivered_at >= ? AND delivered_at < ?")
        .get(req.user.id, week.from, week.to) as { earned: number; n: number };
      const earned = db
        .prepare("SELECT order_id, amount_paise, delivered_at FROM rider_earnings WHERE rider_id = ? ORDER BY delivered_at DESC LIMIT 50")
        .all(req.user.id) as Record<string, any>[];
      const paid = db
        .prepare("SELECT amount_paise, note, paid_at FROM rider_payouts WHERE rider_id = ? ORDER BY paid_at DESC LIMIT 50")
        .all(req.user.id) as Record<string, any>[];
      const transactions = [
        ...earned.map((e) => ({ type: "earning", at: e.delivered_at, amountPaise: e.amount_paise, ref: shortId(e.order_id), note: "" })),
        ...paid.map((p) => ({ type: "payout", at: p.paid_at, amountPaise: p.amount_paise, ref: "", note: p.note })),
      ]
        .sort((a, b) => (a.at < b.at ? 1 : -1))
        .slice(0, 60);
      res.json({ ...bal, weekEarningsPaise: w.earned, weekDeliveries: w.n, transactions });
    })
  );

  // ================================================================
  // RIDER APP: assigned orders (offers + the active delivery)
  // ================================================================
  router.get(
    "/rider/assignments",
    requireAuth("rider"),
    wrap(async (req, res) => {
      sweepExpired();
      const rows = db
        .prepare(
          `SELECT a.order_id, a.status FROM order_assignments a JOIN orders o ON o.id = a.order_id
           WHERE a.rider_id = ? AND a.status IN ('offered','accepted') AND o.status IN ('accepted','preparing','out_for_delivery')
           ORDER BY a.id`
        )
        .all(req.user.id) as { order_id: string; status: string }[];
      const offers = rows.filter((r) => r.status === "offered").map((r) => riderCard(r.order_id, req.user.id, false));
      const activeRow = rows.find((r) => r.status === "accepted");
      res.json({ offers, active: activeRow ? riderCard(activeRow.order_id, req.user.id, true) : null });
    })
  );

  router.post(
    "/rider/assignments/:orderId/accept",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const orderId = UUID.parse(req.params.orderId);
      sweepExpired();
      const now = iso();
      db.transaction(() => {
        const a = db
          .prepare("SELECT id, expires_at FROM order_assignments WHERE order_id = ? AND rider_id = ? AND status = 'offered'")
          .get(orderId, req.user.id) as { id: number; expires_at: string } | undefined;
        if (!a) throw new HttpError(409, "This offer is no longer available");
        if (a.expires_at < now) throw new HttpError(409, "This offer has expired");
        const other = db
          .prepare(
            `SELECT 1 AS x FROM order_assignments a JOIN orders o ON o.id = a.order_id
             WHERE a.rider_id = ? AND a.status = 'accepted' AND o.status IN ('accepted','preparing','out_for_delivery') LIMIT 1`
          )
          .get(req.user.id);
        if (other) throw new HttpError(409, "Finish your current delivery first");
        db.prepare("UPDATE order_assignments SET status = 'accepted', responded_at = ? WHERE id = ?").run(now, a.id);
      })();
      emitOrder(orderId);
      res.json(riderCard(orderId, req.user.id, true));
    })
  );

  router.post(
    "/rider/assignments/:orderId/decline",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const orderId = UUID.parse(req.params.orderId);
      const { reason } = z.object({ reason: z.string().trim().max(200).optional() }).parse(req.body || {});
      const now = iso();
      db.transaction(() => {
        const a = db
          .prepare(
            `SELECT a.id FROM order_assignments a JOIN orders o ON o.id = a.order_id
             WHERE a.order_id = ? AND a.rider_id = ? AND a.status IN ('offered','accepted') AND o.status IN ('accepted','preparing')`
          )
          .get(orderId, req.user.id) as { id: number } | undefined;
        if (!a) throw new HttpError(409, "You can no longer decline this order");
        db.prepare("UPDATE order_assignments SET status = 'declined', responded_at = ?, decline_reason = ? WHERE id = ?").run(now, reason || null, a.id);
        releaseOrder(orderId, req.user.id);
      })();
      audit(req, req.user.id, "rider_declined", { orderId });
      emitOrder(orderId);
      res.sendStatus(204);
    })
  );

  // ================================================================
  // RIDER APP: payment methods + issue reports
  // ================================================================
  const maskValue = (type: string, plain: string) =>
    type === "upi" ? plain : "XXXXXX" + plain.slice(-4);
  const safeDecrypt = (enc: string): string => {
    try {
      return d.decrypt(enc);
    } catch {
      return "";
    }
  };

  router.get(
    "/rider/payment-methods",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const rows = db.prepare("SELECT * FROM rider_payment_methods WHERE rider_id = ? ORDER BY created_at").all(req.user.id) as Record<string, any>[];
      res.json(
        rows.map((m) => ({
          id: m.id,
          type: m.type === "upi" ? "UPI" : "Bank",
          value: maskValue(m.type, safeDecrypt(m.value_enc)),
          ifsc: m.ifsc || "",
          name: m.holder_name || "",
          label: m.label,
        }))
      );
    })
  );

  router.post(
    "/rider/payment-methods",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const b = z
        .object({
          type: z.enum(["UPI", "Bank"]),
          value: z.string().trim().min(3).max(60),
          ifsc: z.string().trim().max(15).optional(),
          name: z.string().trim().max(80).optional(),
          label: z.string().trim().max(40).default(""),
        })
        .parse(req.body);
      if (b.type === "UPI" && !/^[\w.\-]{2,}@[\w.\-]{2,}$/.test(b.value)) throw new HttpError(400, "Enter a valid UPI ID");
      if (b.type === "Bank") {
        if (!/^\d{6,20}$/.test(b.value)) throw new HttpError(400, "Enter a valid account number");
        if (!b.ifsc || !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(b.ifsc)) throw new HttpError(400, "Enter a valid IFSC code");
        if (!b.name) throw new HttpError(400, "Enter the account holder name");
      }
      const count = (db.prepare("SELECT COUNT(*) AS c FROM rider_payment_methods WHERE rider_id = ?").get(req.user.id) as { c: number }).c;
      if (count >= 5) throw new HttpError(409, "You can save up to 5 payment methods");
      const id = crypto.randomUUID();
      db.prepare("INSERT INTO rider_payment_methods (id, rider_id, type, value_enc, ifsc, holder_name, label) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        id,
        req.user.id,
        b.type === "UPI" ? "upi" : "bank",
        d.encrypt(b.value),
        b.type === "Bank" ? b.ifsc!.toUpperCase() : null,
        b.type === "Bank" ? b.name : null,
        b.label
      );
      audit(req, req.user.id, "rider_payment_method_added", { type: b.type });
      res.status(201).json({ id });
    })
  );

  router.delete(
    "/rider/payment-methods/:id",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      db.prepare("DELETE FROM rider_payment_methods WHERE id = ? AND rider_id = ?").run(id, req.user.id);
      res.sendStatus(204);
    })
  );

  router.post(
    "/rider/issues",
    requireAuth("rider"),
    wrap(async (req, res) => {
      const b = z
        .object({
          category: z.enum(["Payment Issue", "Order Problem", "App Technical Bug", "Safety Concern", "Other"]),
          description: z.string().trim().min(5).max(1000),
        })
        .parse(req.body);
      const open = (db.prepare("SELECT COUNT(*) AS c FROM rider_issues WHERE rider_id = ? AND status = 'open'").get(req.user.id) as { c: number }).c;
      if (open >= 10) throw new HttpError(429, "You already have several open reports. Please wait for a reply.");
      const id = crypto.randomUUID();
      db.prepare("INSERT INTO rider_issues (id, rider_id, category, description) VALUES (?, ?, ?, ?)").run(id, req.user.id, b.category, b.description);
      res.status(201).json({ id });
    })
  );

  // ================================================================
  // ADMIN: applications, approval, suspend, rate, settings
  // ================================================================
  const appRow = (r: Record<string, any>) => ({
    id: r.id,
    name: r.name,
    phone: d.readUserPhone(r),
    email: r.email || "",
    city: r.city,
    vehicle: { type: r.vehicle_type, model: r.vehicle_model, number: r.vehicle_number, license: r.license_number },
    zones: parseZones(r.zones),
    status: r.role === "rider" ? "approved" : r.p_status,
    rejectReason: r.reject_reason || "",
    appliedAt: r.applied_at,
    reviewedAt: r.reviewed_at || null,
    blocked: Boolean(r.is_blocked),
  });

  router.get(
    "/admin/rider-applications",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const { status } = z.object({ status: z.enum(["pending", "approved", "rejected", "all"]).default("pending") }).parse(req.query);
      const rows = db
        .prepare(
          `SELECT u.id, u.name, u.role, u.phone, u.phone_enc, u.is_blocked, p.status AS p_status, p.email, p.city, p.vehicle_type, p.vehicle_model,
                  p.vehicle_number, p.license_number, p.zones, p.reject_reason, p.applied_at, p.reviewed_at
           FROM rider_profiles p JOIN users u ON u.id = p.user_id
           ${status === "all" ? "" : "WHERE p.status = ?"}
           ORDER BY p.applied_at DESC LIMIT 200`
        )
        .all(...(status === "all" ? [] : [status])) as Record<string, any>[];
      res.json(rows.map(appRow));
    })
  );

  router.post(
    "/admin/rider-applications/:id/approve",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      const b = z.object({ perDeliveryPaise: Paise.optional() }).parse(req.body || {});
      db.transaction(() => {
        const p = db.prepare("SELECT status FROM rider_profiles WHERE user_id = ?").get(id) as { status: string } | undefined;
        if (!p) throw new HttpError(404, "Application not found");
        if (p.status === "approved") throw new HttpError(409, "Already approved");
        db.prepare(
          `UPDATE rider_profiles SET status = 'approved', reject_reason = NULL, reviewed_by = ?, reviewed_at = ?,
             per_delivery_paise = COALESCE(?, per_delivery_paise) WHERE user_id = ?`
        ).run(req.user.id, iso(), b.perDeliveryPaise ?? null, id);
        db.prepare("UPDATE users SET role = 'rider' WHERE id = ? AND role = 'customer'").run(id);
      })();
      audit(req, req.user.id, "rider_approved", { riderId: id });
      res.sendStatus(204);
    })
  );

  router.post(
    "/admin/rider-applications/:id/reject",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      const b = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
      const u = db.prepare("SELECT role FROM users WHERE id = ?").get(id) as { role: string } | undefined;
      if (!u) throw new HttpError(404, "Application not found");
      if (u.role === "rider") throw new HttpError(409, "This rider is already approved. Suspend the rider instead.");
      const ch = db
        .prepare("UPDATE rider_profiles SET status = 'rejected', reject_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE user_id = ?")
        .run(b.reason, req.user.id, iso(), id);
      if (!ch.changes) throw new HttpError(404, "Application not found");
      audit(req, req.user.id, "rider_rejected", { riderId: id });
      res.sendStatus(204);
    })
  );

  function ensureRider(id: string) {
    const u = db.prepare("SELECT id, role FROM users WHERE id = ?").get(id) as { id: string; role: string } | undefined;
    if (!u || u.role !== "rider") throw new HttpError(404, "Rider not found");
    return u;
  }

  router.post(
    "/admin/riders/:id/suspend",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      ensureRider(id);
      const offered = db
        .prepare("SELECT order_id FROM order_assignments WHERE rider_id = ? AND status IN ('offered','accepted')")
        .all(id) as { order_id: string }[];
      db.transaction(() => {
        db.prepare("UPDATE users SET is_blocked = 1, is_online = 0, last_seen_at = ? WHERE id = ?").run(iso(), id);
        db.prepare("UPDATE order_assignments SET status = 'cancelled', responded_at = ? WHERE rider_id = ? AND status IN ('offered','accepted')").run(iso(), id);
        for (const o of offered) releaseOrder(o.order_id, id);
        db.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?").run(id);
      })();
      audit(req, req.user.id, "rider_suspended", { riderId: id });
      offered.forEach((o) => emitOrder(o.order_id));
      res.sendStatus(204);
    })
  );

  router.post(
    "/admin/riders/:id/reinstate",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      ensureRider(id);
      db.prepare("UPDATE users SET is_blocked = 0, failed_logins = 0, locked_until = NULL WHERE id = ?").run(id);
      audit(req, req.user.id, "rider_reinstated", { riderId: id });
      res.sendStatus(204);
    })
  );

  router.patch(
    "/admin/riders/:id/rate",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      const b = z.object({ perDeliveryPaise: Paise }).parse(req.body);
      ensureRider(id);
      db.prepare("UPDATE rider_profiles SET per_delivery_paise = ? WHERE user_id = ?").run(b.perDeliveryPaise, id);
      audit(req, req.user.id, "rider_rate_changed", { riderId: id, perDeliveryPaise: b.perDeliveryPaise });
      res.sendStatus(204);
    })
  );

  router.get(
    "/admin/rider-settings",
    requireAuth(...ORDER_STAFF),
    wrap(async (_req, res) => {
      res.json({ defaultPaise: defaultRatePaise(), offerSeconds: offerSeconds() });
    })
  );
  router.put(
    "/admin/rider-settings",
    requireAuth(...OWNER),
    wrap(async (req, res) => {
      const b = z.object({ defaultPaise: Paise, offerSeconds: z.number().int().min(15).max(900) }).parse(req.body);
      const up = db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)");
      db.transaction(() => {
        up.run("riderDefaultPaise", String(b.defaultPaise));
        up.run("riderOfferSeconds", String(b.offerSeconds));
      })();
      audit(req, req.user.id, "rider_settings_updated", b);
      res.json(b);
    })
  );

  // ================================================================
  // ADMIN: assign an order to a rider
  // ================================================================
  router.get(
    "/admin/orders/:id/assignment",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      sweepExpired();
      const o = db.prepare("SELECT id, status FROM orders WHERE id = ?").get(id) as { id: string; status: string } | undefined;
      if (!o) throw new HttpError(404, "Not found");
      const hist = db
        .prepare(
          `SELECT a.id, a.status, a.rider_amount_paise, a.decline_reason, a.offered_at, a.expires_at, a.responded_at, u.id AS rider_id, u.name AS rider_name
           FROM order_assignments a JOIN users u ON u.id = a.rider_id WHERE a.order_id = ? ORDER BY a.id DESC LIMIT 20`
        )
        .all(id) as Record<string, any>[];
      const map = (a: Record<string, any>) => ({
        id: a.id,
        status: a.status,
        riderId: a.rider_id,
        riderName: a.rider_name,
        riderAmountPaise: a.rider_amount_paise,
        declineReason: a.decline_reason || "",
        offeredAt: a.offered_at,
        expiresAt: a.expires_at,
        respondedAt: a.responded_at,
      });
      const current = hist.find((a) => a.status === "offered" || a.status === "accepted");
      const riders = db
        .prepare(
          `SELECT u.id, u.name, u.is_online, u.last_seen_at,
                  COALESCE(NULLIF(p.per_delivery_paise, 0), ?) AS rate,
                  (SELECT COUNT(*) FROM orders x WHERE x.rider_id = u.id AND x.status IN ('accepted','preparing','out_for_delivery')) AS active
           FROM users u LEFT JOIN rider_profiles p ON p.user_id = u.id
           WHERE u.role = 'rider' AND u.is_blocked = 0 ORDER BY u.is_online DESC, u.name`
        )
        .all(defaultRatePaise()) as Record<string, any>[];
      res.json({
        orderStatus: o.status,
        canAssign: o.status === "accepted" || o.status === "preparing",
        current: current ? map(current) : null,
        history: hist.map(map),
        riders: riders.map((r) => ({
          id: r.id,
          name: r.name,
          online: Boolean(r.is_online) && isFresh(r.last_seen_at),
          active: Number(r.active || 0),
          ratePaise: Number(r.rate || 0),
        })),
      });
    })
  );

  router.post(
    "/admin/orders/:id/assign",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      const b = z.object({ riderId: UUID, amountPaise: Paise.optional() }).parse(req.body);
      let assignmentId = 0;
      const expiresAt = new Date(Date.now() + offerSeconds() * 1000).toISOString();
      db.transaction(() => {
        const o = db.prepare("SELECT id, status FROM orders WHERE id = ?").get(id) as { id: string; status: string } | undefined;
        if (!o) throw new HttpError(404, "Order not found");
        if (o.status !== "accepted" && o.status !== "preparing") {
          throw new HttpError(409, "Accept the order first. A rider can only be assigned while it is accepted or preparing.");
        }
        const rider = db.prepare("SELECT id, role, is_blocked FROM users WHERE id = ?").get(b.riderId) as Record<string, any> | undefined;
        if (!rider || rider.role !== "rider") throw new HttpError(404, "Rider not found");
        if (rider.is_blocked) throw new HttpError(409, "This rider is suspended");
        // replace any live offer for this order
        db.prepare("UPDATE order_assignments SET status = 'cancelled', responded_at = ? WHERE order_id = ? AND status IN ('offered','accepted')").run(iso(), id);
        const amount = b.amountPaise ?? rateFor(b.riderId);
        const r = db
          .prepare("INSERT INTO order_assignments (order_id, rider_id, assigned_by, rider_amount_paise, expires_at) VALUES (?, ?, ?, ?, ?)")
          .run(id, b.riderId, req.user.id, amount, expiresAt);
        assignmentId = Number(r.lastInsertRowid);
        // holding orders.rider_id keeps other riders from claiming it (existing endpoints check it)
        db.prepare("UPDATE orders SET rider_id = ? WHERE id = ?").run(b.riderId, id);
      })();
      audit(req, req.user.id, "order_assigned", { orderId: id, riderId: b.riderId });
      emitOrder(id);
      res.status(201).json({ assignmentId, expiresAt });
    })
  );

  router.post(
    "/admin/orders/:id/unassign",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      db.transaction(() => {
        const a = db
          .prepare("SELECT id, rider_id FROM order_assignments WHERE order_id = ? AND status IN ('offered','accepted')")
          .get(id) as { id: number; rider_id: string } | undefined;
        const o = db.prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string } | undefined;
        if (!a || !o) throw new HttpError(404, "No active assignment");
        if (o.status !== "accepted" && o.status !== "preparing") throw new HttpError(409, "The rider has already picked this order up");
        db.prepare("UPDATE order_assignments SET status = 'cancelled', responded_at = ? WHERE id = ?").run(iso(), a.id);
        releaseOrder(id, a.rider_id);
      })();
      audit(req, req.user.id, "order_unassigned", { orderId: id });
      emitOrder(id);
      res.sendStatus(204);
    })
  );

  // ================================================================
  // ADMIN: analytics
  // ================================================================
  router.get(
    "/admin/rider-analytics",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const q = z.object({ from: z.string().optional(), to: z.string().optional() }).parse(req.query);
      const r = dateRange(q);
      sweepExpired();
      const rows = db
        .prepare(
          `SELECT u.id, u.name, u.phone, u.phone_enc, u.is_blocked, u.is_online, u.last_seen_at,
                  COALESCE(NULLIF(p.per_delivery_paise,0), @def) AS rate, p.city, p.vehicle_type, p.vehicle_number,
             (SELECT COUNT(*) FROM orders o WHERE o.rider_id = u.id AND o.status = 'out_for_delivery') AS active,
             (SELECT COUNT(*) FROM rider_earnings e WHERE e.rider_id = u.id AND e.delivered_at >= @f AND e.delivered_at < @t) AS delivered,
             (SELECT COALESCE(SUM(e.amount_paise),0) FROM rider_earnings e WHERE e.rider_id = u.id AND e.delivered_at >= @f AND e.delivered_at < @t) AS earned,
             (SELECT COALESCE(SUM(e.cod_collected_paise),0) FROM rider_earnings e WHERE e.rider_id = u.id AND e.delivered_at >= @f AND e.delivered_at < @t) AS cod,
             (SELECT COALESCE(SUM(o.total_paise),0) FROM rider_earnings e JOIN orders o ON o.id = e.order_id WHERE e.rider_id = u.id AND e.delivered_at >= @f AND e.delivered_at < @t) AS collection,
             (SELECT COUNT(*) FROM order_assignments a WHERE a.rider_id = u.id AND a.offered_at >= @f AND a.offered_at < @t) AS offered,
             (SELECT COUNT(*) FROM order_assignments a WHERE a.rider_id = u.id AND a.offered_at >= @f AND a.offered_at < @t AND a.status IN ('accepted','completed')) AS accepted,
             (SELECT COUNT(*) FROM order_assignments a WHERE a.rider_id = u.id AND a.offered_at >= @f AND a.offered_at < @t AND a.status = 'declined') AS declined,
             (SELECT COUNT(*) FROM order_assignments a WHERE a.rider_id = u.id AND a.offered_at >= @f AND a.offered_at < @t AND a.status = 'expired') AS expired,
             (SELECT COUNT(*) FROM orders o WHERE o.rider_id = u.id AND o.status = 'failed' AND o.created_at >= @f AND o.created_at < @t) AS failed
           FROM users u LEFT JOIN rider_profiles p ON p.user_id = u.id
           WHERE u.role = 'rider' ORDER BY u.is_online DESC, u.name`
        )
        .all({ def: defaultRatePaise(), f: r.from, t: r.to }) as Record<string, any>[];
      const online = onlineMsByRider(r.from, r.to);
      const riders = rows.map((x) => {
        const bal = balances(x.id);
        const rt = ratingFor(x.id);
        return {
          id: x.id,
          name: x.name,
          phone: d.readUserPhone(x),
          city: x.city || "",
          vehicle: [x.vehicle_type, x.vehicle_number].filter(Boolean).join(" · "),
          blocked: Boolean(x.is_blocked),
          online: !x.is_blocked && Boolean(x.is_online) && isFresh(x.last_seen_at),
          lastSeenAt: x.last_seen_at || null,
          ratePaise: x.rate,
          active: x.active,
          delivered: x.delivered,
          failed: x.failed,
          earnedPaise: x.earned,
          codCollectedPaise: x.cod,
          collectionPaise: x.collection,
          onlineMinutes: minutes(online.get(x.id) || 0),
          offered: x.offered,
          accepted: x.accepted,
          declined: x.declined,
          expired: x.expired,
          rating: rt.rating,
          ratingCount: rt.ratingCount,
          balanceDuePaise: bal.balanceDuePaise,
          cashInHandPaise: bal.cashInHandPaise,
        };
      });
      const sum = <K extends keyof (typeof riders)[number]>(k: K) => riders.reduce((s, x) => s + (Number(x[k]) || 0), 0);
      const pending = (db.prepare("SELECT COUNT(*) AS c FROM rider_profiles p JOIN users u ON u.id = p.user_id WHERE p.status = 'pending'").get() as { c: number }).c;
      const issues = (db.prepare("SELECT COUNT(*) AS c FROM rider_issues WHERE status = 'open'").get() as { c: number }).c;
      res.json({
        from: r.from,
        to: r.to,
        totals: {
          riders: riders.length,
          online: riders.filter((x) => x.online).length,
          delivered: sum("delivered"),
          earnedPaise: sum("earnedPaise"),
          collectionPaise: sum("collectionPaise"),
          cashInHandPaise: sum("cashInHandPaise"),
          balanceDuePaise: sum("balanceDuePaise"),
          onlineMinutes: sum("onlineMinutes"),
          pendingApplications: pending,
          openIssues: issues,
        },
        riders,
      });
    })
  );

  router.get(
    "/admin/riders/:id/analytics",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      const q = z.object({ from: z.string().optional(), to: z.string().optional(), tz: z.any().optional() }).parse(req.query);
      const r = dateRange(q, 14);
      const tz = tzOf(q.tz);
      const u = db.prepare("SELECT id, name, role, phone, phone_enc, is_blocked, is_online, last_seen_at, created_at FROM users WHERE id = ?").get(id) as
        | Record<string, any>
        | undefined;
      const p = db.prepare("SELECT * FROM rider_profiles WHERE user_id = ?").get(id) as Record<string, any> | undefined;
      if (!u || !p) throw new HttpError(404, "Rider not found");

      const dayExpr = `substr(datetime(e.delivered_at, '${tz >= 0 ? "+" : "-"}${Math.abs(tz)} minutes'), 1, 10)`;
      const daily = db
        .prepare(
          `SELECT ${dayExpr} AS day, COUNT(*) AS delivered, COALESCE(SUM(e.amount_paise),0) AS earned, COALESCE(SUM(e.cod_collected_paise),0) AS cod
           FROM rider_earnings e WHERE e.rider_id = ? AND e.delivered_at >= ? AND e.delivered_at < ? GROUP BY day ORDER BY day`
        )
        .all(id, r.from, r.to) as Record<string, any>[];

      // online minutes per local day
      const sessions = db
        .prepare(
          `SELECT started_at, last_ping_at, ended_at FROM rider_sessions
           WHERE rider_id = ? AND started_at < ? AND COALESCE(ended_at, last_ping_at) >= ? ORDER BY started_at`
        )
        .all(id, r.to, r.from) as Record<string, string>[];
      const onlineByDay = new Map<string, number>();
      const nowMs = Date.now();
      for (const s of sessions) {
        const st = Date.parse(s.started_at);
        const en = s.ended_at ? Date.parse(s.ended_at) : nowMs - Date.parse(s.last_ping_at) <= ONLINE_FRESH_MS ? nowMs : Date.parse(s.last_ping_at);
        let cur = Math.max(st, Date.parse(r.from));
        const stop = Math.min(en, Date.parse(r.to));
        while (cur < stop) {
          const dayEnd = (Math.floor((cur + tz * MIN) / DAY) + 1) * DAY - tz * MIN;
          const seg = Math.min(dayEnd, stop) - cur;
          const key = new Date(cur + tz * MIN).toISOString().slice(0, 10);
          onlineByDay.set(key, (onlineByDay.get(key) || 0) + seg);
          cur = Math.min(dayEnd, stop);
        }
      }
      const dayMap = new Map<string, any>();
      for (const x of daily) dayMap.set(x.day, { day: x.day, delivered: x.delivered, earnedPaise: x.earned, codPaise: x.cod, onlineMinutes: 0 });
      for (const [k, ms] of onlineByDay) {
        const row = dayMap.get(k) || { day: k, delivered: 0, earnedPaise: 0, codPaise: 0, onlineMinutes: 0 };
        row.onlineMinutes = minutes(ms);
        dayMap.set(k, row);
      }
      const series = [...dayMap.values()].sort((a, b) => (a.day < b.day ? -1 : 1));

      const recent = db
        .prepare(
          `SELECT e.order_id, e.amount_paise, e.cod_collected_paise, e.delivered_at, o.total_paise, o.payment_method
           FROM rider_earnings e JOIN orders o ON o.id = e.order_id WHERE e.rider_id = ? ORDER BY e.delivered_at DESC LIMIT 20`
        )
        .all(id) as Record<string, any>[];
      const payouts = db.prepare("SELECT id, amount_paise, note, paid_at FROM rider_payouts WHERE rider_id = ? ORDER BY paid_at DESC LIMIT 20").all(id) as Record<string, any>[];
      const deposits = db
        .prepare("SELECT id, amount_paise, note, received_at FROM rider_cash_deposits WHERE rider_id = ? ORDER BY received_at DESC LIMIT 20")
        .all(id) as Record<string, any>[];
      const issues = db
        .prepare("SELECT id, category, description, status, resolution_note, created_at, resolved_at FROM rider_issues WHERE rider_id = ? ORDER BY created_at DESC LIMIT 20")
        .all(id) as Record<string, any>[];
      const recentSessions = db
        .prepare("SELECT started_at, last_ping_at, ended_at FROM rider_sessions WHERE rider_id = ? ORDER BY started_at DESC LIMIT 10")
        .all(id) as Record<string, string>[];
      const assignments = db
        .prepare("SELECT order_id, status, rider_amount_paise, decline_reason, offered_at FROM order_assignments WHERE rider_id = ? ORDER BY id DESC LIMIT 20")
        .all(id) as Record<string, any>[];

      // payment methods: full value only for the owner (and that view is audited), masked otherwise
      const isOwner = (OWNER as readonly string[]).includes(req.user.role);
      const pm = db.prepare("SELECT * FROM rider_payment_methods WHERE rider_id = ? ORDER BY created_at").all(id) as Record<string, any>[];
      if (isOwner && pm.length) audit(req, req.user.id, "rider_payment_methods_viewed", { riderId: id });
      const methods = pm.map((m) => {
        const plain = safeDecrypt(m.value_enc);
        return {
          id: m.id,
          type: m.type === "upi" ? "UPI" : "Bank",
          value: isOwner ? plain : maskValue(m.type, plain),
          ifsc: isOwner ? m.ifsc || "" : "",
          holder: m.holder_name || "",
          label: m.label,
        };
      });

      const rt = ratingFor(id);
      const totals = db
        .prepare(
          `SELECT COUNT(*) AS n, COALESCE(SUM(amount_paise),0) AS earned, COALESCE(SUM(cod_collected_paise),0) AS cod
           FROM rider_earnings WHERE rider_id = ? AND delivered_at >= ? AND delivered_at < ?`
        )
        .get(id, r.from, r.to) as { n: number; earned: number; cod: number };
      const onl = onlineMsByRider(r.from, r.to, id).get(id) || 0;

      res.json({
        from: r.from,
        to: r.to,
        rider: {
          id: u.id,
          name: u.name,
          phone: d.readUserPhone(u),
          email: p.email || "",
          city: p.city,
          vehicle: { type: p.vehicle_type, model: p.vehicle_model, number: p.vehicle_number, license: p.license_number },
          zones: parseZones(p.zones),
          status: u.role === "rider" ? "approved" : p.status,
          blocked: Boolean(u.is_blocked),
          online: !u.is_blocked && Boolean(u.is_online) && isFresh(u.last_seen_at),
          lastSeenAt: u.last_seen_at || null,
          joinedAt: u.created_at,
          ratePaise: p.per_delivery_paise > 0 ? p.per_delivery_paise : defaultRatePaise(),
          rating: rt.rating,
          ratingCount: rt.ratingCount,
        },
        range: { delivered: totals.n, earnedPaise: totals.earned, codCollectedPaise: totals.cod, onlineMinutes: minutes(onl) },
        balances: balances(id),
        series,
        recentDeliveries: recent.map((x) => ({
          orderId: x.order_id,
          shortId: shortId(x.order_id),
          deliveredAt: x.delivered_at,
          totalPaise: x.total_paise,
          earningPaise: x.amount_paise,
          codCollectedPaise: x.cod_collected_paise,
          paymentType: x.payment_method === "cod" ? "Cash" : "Prepaid",
        })),
        assignments: assignments.map((a) => ({
          orderId: a.order_id,
          shortId: shortId(a.order_id),
          status: a.status,
          riderAmountPaise: a.rider_amount_paise,
          declineReason: a.decline_reason || "",
          offeredAt: a.offered_at,
        })),
        sessions: recentSessions.map((s) => ({ startedAt: s.started_at, endedAt: s.ended_at, lastPingAt: s.last_ping_at })),
        payouts: payouts.map((x) => ({ id: x.id, amountPaise: x.amount_paise, note: x.note, at: x.paid_at })),
        deposits: deposits.map((x) => ({ id: x.id, amountPaise: x.amount_paise, note: x.note, at: x.received_at })),
        paymentMethods: methods,
        issues: issues.map((x) => ({
          id: x.id,
          category: x.category,
          description: x.description,
          status: x.status,
          resolutionNote: x.resolution_note || "",
          createdAt: x.created_at,
          resolvedAt: x.resolved_at || null,
        })),
      });
    })
  );

  // ================================================================
  // ADMIN: money (payout to rider, cash handed back by rider)
  // ================================================================
  router.post(
    "/admin/riders/:id/payouts",
    requireAuth(...OWNER),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      const b = z.object({ amountPaise: z.number().int().min(100).max(5_000_000), note: z.string().trim().max(200).default("") }).parse(req.body);
      ensureRider(id);
      db.transaction(() => {
        const bal = balances(id);
        if (b.amountPaise > bal.balanceDuePaise) throw new HttpError(409, "Amount is more than the balance due to this rider");
        db.prepare("INSERT INTO rider_payouts (rider_id, amount_paise, note, paid_by) VALUES (?, ?, ?, ?)").run(id, b.amountPaise, b.note, req.user.id);
      })();
      audit(req, req.user.id, "rider_payout", { riderId: id, amountPaise: b.amountPaise });
      res.status(201).json(balances(id));
    })
  );

  router.post(
    "/admin/riders/:id/cash-deposits",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      const b = z.object({ amountPaise: z.number().int().min(100).max(5_000_000), note: z.string().trim().max(200).default("") }).parse(req.body);
      ensureRider(id);
      db.transaction(() => {
        const bal = balances(id);
        if (b.amountPaise > bal.cashInHandPaise) throw new HttpError(409, "Amount is more than the cash this rider is holding");
        db.prepare("INSERT INTO rider_cash_deposits (rider_id, amount_paise, note, received_by) VALUES (?, ?, ?, ?)").run(id, b.amountPaise, b.note, req.user.id);
      })();
      audit(req, req.user.id, "rider_cash_deposit", { riderId: id, amountPaise: b.amountPaise });
      res.status(201).json(balances(id));
    })
  );

  // ================================================================
  // ADMIN: rider issue reports
  // ================================================================
  router.get(
    "/admin/rider-issues",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const { status } = z.object({ status: z.enum(["open", "resolved", "all"]).default("open") }).parse(req.query);
      const rows = db
        .prepare(
          `SELECT i.*, u.name AS rider_name FROM rider_issues i JOIN users u ON u.id = i.rider_id
           ${status === "all" ? "" : "WHERE i.status = ?"} ORDER BY i.created_at DESC LIMIT 200`
        )
        .all(...(status === "all" ? [] : [status])) as Record<string, any>[];
      res.json(
        rows.map((x) => ({
          id: x.id,
          riderId: x.rider_id,
          riderName: x.rider_name,
          category: x.category,
          description: x.description,
          status: x.status,
          resolutionNote: x.resolution_note || "",
          createdAt: x.created_at,
          resolvedAt: x.resolved_at || null,
        }))
      );
    })
  );

  router.post(
    "/admin/rider-issues/:id/resolve",
    requireAuth(...ORDER_STAFF),
    wrap(async (req, res) => {
      const id = UUID.parse(req.params.id);
      const b = z.object({ note: z.string().trim().max(300).default("") }).parse(req.body || {});
      const ch = db
        .prepare("UPDATE rider_issues SET status = 'resolved', resolution_note = ?, resolved_by = ?, resolved_at = ? WHERE id = ? AND status = 'open'")
        .run(b.note || null, req.user.id, iso(), id);
      if (!ch.changes) throw new HttpError(404, "Issue not found or already resolved");
      res.sendStatus(204);
    })
  );

  app.use(router);
}
