import React, { useEffect, useMemo, useState } from "react";
import { Bike } from "lucide-react";
import {
  assignOrderToRider,
  buildOrderAssignmentInfo,
  subscribeOrderAssignments,
  subscribeOrders,
  subscribeRiders,
  subscribeRiderSettings,
  unassignOrderRider,
  type RawRiderDoc,
} from "../../lib/firestoreStore";
import type { AssignmentRow } from "../../riderTypes";
import type { OrderDetail } from "../../types";
import { money, when } from "../../utils";
import { ErrorBox, Pill, btnDanger, btnPrimary, inputCls, toPaise, toRupees } from "./shared";

export default function AssignRiderPanel({ order }: { order: OrderDetail }) {
  const [riders, setRiders] = useState<RawRiderDoc[]>([]);
  const [allOrders, setAllOrders] = useState<OrderDetail[]>([]);
  const [assignments, setAssignments] = useState<(AssignmentRow & { orderId: string })[]>([]);
  const [defaultRate, setDefaultRate] = useState(4000);
  const [offerSeconds, setOfferSeconds] = useState(60);

  const [riderId, setRiderId] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const u1 = subscribeRiders(setRiders, setErr);
    const u2 = subscribeOrders(setAllOrders);
    const u3 = subscribeOrderAssignments(setAssignments);
    const u4 = subscribeRiderSettings((cfg) => {
      setDefaultRate(cfg.defaultPaise);
      setOfferSeconds(cfg.offerSeconds);
    });
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const info = useMemo(
    () => buildOrderAssignmentInfo(order, riders, allOrders, assignments, defaultRate),
    [order, riders, allOrders, assignments, defaultRate]
  );

  if (!info.canAssign && !info.current && info.history.length === 0) return null;

  const pick = (id: string) => {
    setRiderId(id);
    const r = info.riders.find((x) => x.id === id);
    setAmount(r ? toRupees(r.ratePaise) : "");
  };

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
    } catch (e: any) {
      setErr(e?.message || "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const cur = info.current;
  const secondsLeft =
    cur && cur.status === "offered" ? Math.max(0, Math.ceil((Date.parse(cur.expiresAt) - now) / 1000)) : 0;

  return (
    <div className="space-y-3 pt-2 border-t border-black/5">
      <p className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
        <Bike size={13} /> Delivery rider
      </p>
      <ErrorBox msg={err} />

      {cur ? (
        <div className="bg-zinc-50 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="font-bold text-sm text-zinc-900">{cur.riderName}</p>
            {cur.status === "offered" ? (
              <Pill tone="amber">Waiting for rider · {secondsLeft}s</Pill>
            ) : (
              <Pill tone="green">Rider assigned</Pill>
            )}
          </div>
          <p className="text-xs text-zinc-500">
            Rider amount {money(cur.riderAmountPaise)} · assigned {when(cur.offeredAt)}
          </p>
          {order.status !== "out_for_delivery" && order.status !== "delivered" && (
            <button
              disabled={busy}
              onClick={() => act(() => unassignOrderRider(order.id, cur.id))}
              className={btnDanger}
            >
              Remove rider
            </button>
          )}
        </div>
      ) : info.canAssign ? (
        <div className="bg-zinc-50 rounded-2xl p-4 space-y-3">
          {info.riders.length === 0 ? (
            <p className="text-xs text-zinc-500">No approved riders yet. Approve applications in the Riders page.</p>
          ) : (
            <>
              <select value={riderId} onChange={(e) => pick(e.target.value)} className={inputCls}>
                <option value="">Choose a rider…</option>
                {info.riders.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.online ? "Online" : "Offline"} · {r.active} active
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-zinc-500 whitespace-nowrap">Rider amount ₹</span>
                <input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  inputMode="decimal"
                  className={inputCls}
                  placeholder="e.g. 40"
                />
              </div>
              <button
                disabled={busy || !riderId}
                onClick={() => {
                  const chosen = info.riders.find((r) => r.id === riderId);
                  if (!chosen) return;
                  act(() =>
                    assignOrderToRider({
                      orderId: order.id,
                      rider: { id: chosen.id, name: chosen.name, phone: chosen.phone },
                      amountPaise: toPaise(amount) || chosen.ratePaise,
                      offerSeconds,
                    })
                  );
                }}
                className={btnPrimary}
              >
                Assign order
              </button>
            </>
          )}
        </div>
      ) : (
        <p className="text-xs text-zinc-500">Accept the order first, then you can assign a rider.</p>
      )}

      {info.history.filter((h) => h.status === "declined" || h.status === "expired").length > 0 && (
        <div className="text-[11px] text-zinc-500 space-y-0.5">
          {info.history
            .filter((h) => h.status === "declined" || h.status === "expired")
            .slice(0, 3)
            .map((h) => (
              <p key={h.id}>
                {h.riderName}{" "}
                {h.status === "declined"
                  ? `declined${h.declineReason ? ` ("${h.declineReason}")` : ""}`
                  : "did not respond"}{" "}
                · {when(h.offeredAt)}
              </p>
            ))}
        </div>
      )}
    </div>
  );
}
