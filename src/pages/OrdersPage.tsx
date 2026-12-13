import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronRight,
  Download,
  MapPin,
  Navigation,
  Phone,
  PhoneCall,
  Plus,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  approveReviewOrder,
  createManualCodOrder,
  rejectOrder,
  subscribeOrderById,
  subscribeOrders,
  subscribeProducts,
  subscribeUsers,
  updateOrderStatus,
  type DirectoryUser,
} from "../lib/firestoreStore";
import type { CatalogueItem, OrderDetail, OrderStatus } from "../types";
import { STATUS_BADGE, cn, money, statusLabel, when } from "../utils";
import AssignRiderPanel from "./riders/AssignRiderPanel";

type DateRangePreset = "all" | "today" | "last_7_days" | "this_month" | "last_month" | "custom";

const STATUS_TABS: [string, string][] = [
  ["", "All"],
  ["pending_payment", "Pending Payment"],
  ["placed", "New"],
  ["under_review", "Review"],
  ["accepted", "Accepted"],
  ["preparing", "Preparing"],
  ["out_for_delivery", "On the way"],
  ["delivered", "Delivered"],
  ["cancelled", "Cancelled"],
  ["failed", "Failed"],
];

const PRESETS: { id: DateRangePreset; label: string }[] = [
  { id: "all", label: "All Time" },
  { id: "today", label: "Today" },
  { id: "last_7_days", label: "Last 7 Days" },
  { id: "this_month", label: "This Month" },
  { id: "last_month", label: "Last Month" },
  { id: "custom", label: "Custom Range" },
];

function toLocalDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function getDateRangeBounds(preset: DateRangePreset, customStart: string, customEnd: string) {
  const now = new Date();
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (preset === "all") return { startMs: null as number | null, endMs: null as number | null, label: "All Time" };
  if (preset === "today") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return { startMs: start.getTime(), endMs: endOfToday.getTime(), label: "Today" };
  }
  if (preset === "last_7_days") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
    return { startMs: start.getTime(), endMs: endOfToday.getTime(), label: "Last 7 Days" };
  }
  if (preset === "this_month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return { startMs: start.getTime(), endMs: endOfToday.getTime(), label: "This Month" };
  }
  if (preset === "last_month") {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
    return { startMs: start.getTime(), endMs: end.getTime(), label: "Last Month" };
  }

  let s = customStart;
  let e = customEnd;
  if (s && e && s > e) [s, e] = [e, s];

  let startMs: number | null = null;
  let endMs: number | null = null;
  if (s) {
    const [sy, sm, sd] = s.split("-").map(Number);
    startMs = new Date(sy, sm - 1, sd, 0, 0, 0, 0).getTime();
  }
  if (e) {
    const [ey, em, ed] = e.split("-").map(Number);
    endMs = new Date(ey, em - 1, ed, 23, 59, 59, 999).getTime();
  }
  const label =
    s && e ? `${formatShortDate(s)} – ${formatShortDate(e)}` : s ? `From ${formatShortDate(s)}` : e ? `Until ${formatShortDate(e)}` : "Custom Range";
  return { startMs, endMs, label };
}

function OrderDetailModal({
  id,
  canAct,
  onClose,
  onOpenUpiReview,
}: {
  id: string;
  canAct: boolean;
  onClose: () => void;
  onOpenUpiReview?: () => void;
}) {
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");

  useEffect(() => {
    const unsub = subscribeOrderById(
      id,
      (docData) => setOrder(docData),
      (msg) => setErr(msg)
    );
    return () => unsub();
  }, [id]);

  const run = async (fn: () => Promise<unknown>) => {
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

  const canReject = order && ["placed", "under_review", "accepted"].includes(order.status);
  const paymentBlockedForKitchen =
    order !== null &&
    (order.status === "pending_payment" ||
      order.status === "failed" ||
      (!order.paid && order.paymentMethod !== "cod"));
  const hasDeliveryGps = order && order.deliveryLat != null && order.deliveryLng != null;
  const hasRiderGps = order && order.riderLat != null && order.riderLng != null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-white rounded-3xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-zinc-900">
            {order?.orderNumber || `Order #${id.slice(0, 8)}`}
          </h3>
          <button onClick={onClose} className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900">
            <X size={18} />
          </button>
        </div>

        {err && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs font-semibold">{err}</div>}

        {!order ? (
          <div className="py-10 text-center text-sm text-zinc-400">Loading order details...</div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("px-3 py-1 rounded-full text-xs font-bold capitalize", STATUS_BADGE[order.status])}>
                {statusLabel(order.status)}
              </span>
              <span className="text-xs font-medium text-zinc-500">
                {order.paymentMethod === "cod"
                  ? "Cash on delivery"
                  : order.paid
                    ? `Paid (${order.uiPaymentMethod || "Online"})`
                    : order.manualVerificationStatus === "PENDING_VERIFICATION"
                      ? "UPI Pending Verification"
                      : order.manualVerificationStatus === "FAILED"
                        ? "UPI Payment Failed"
                        : "Awaiting payment"}
              </span>
              {order.utrNumber && (
                <span className="px-2.5 py-0.5 rounded-full bg-zinc-100 text-zinc-700 font-mono text-[11px] font-semibold">
                  UTR {order.utrNumber}
                </span>
              )}
              <span className="text-xs text-zinc-400">· {when(order.createdAt)}</span>
            </div>

            <div className="bg-zinc-50 rounded-2xl p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-sm text-zinc-900">{order.customerName}</p>
                  <p className="text-xs text-zinc-600 mt-0.5">{order.address}</p>
                </div>
                {order.customerPhone && (
                  <a
                    href={`tel:${order.customerPhone}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-black/10 text-xs font-bold text-zinc-800 hover:text-red-600 flex-shrink-0"
                  >
                    <Phone size={12} />
                    {order.customerPhone}
                  </a>
                )}
              </div>

              {(hasDeliveryGps || hasRiderGps) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {hasDeliveryGps && (
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${order.deliveryLat},${order.deliveryLng}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-semibold"
                    >
                      <MapPin size={12} />
                      Delivery Pin ({order.deliveryLat?.toFixed(4)}, {order.deliveryLng?.toFixed(4)})
                    </a>
                  )}
                  {hasRiderGps && (
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${order.riderLat},${order.riderLng}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-xs font-semibold"
                    >
                      <Navigation size={12} />
                      Live Rider GPS
                    </a>
                  )}
                </div>
              )}

              {order.riderName && (
                <div className="flex items-center justify-between pt-2 border-t border-black/5">
                  <p className="text-xs text-zinc-500">
                    Rider: <span className="font-semibold text-zinc-800">{order.riderName}</span>
                  </p>
                  {order.riderPhone && (
                    <a
                      href={`tel:${order.riderPhone}`}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-700 hover:text-red-600"
                    >
                      <Phone size={11} /> {order.riderPhone}
                    </a>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Items</p>
              <div className="divide-y divide-black/5 border border-black/5 rounded-2xl overflow-hidden">
                {order.items.map((item, idx) => (
                  <div key={`${item.name}-${idx}`} className="flex items-center justify-between px-4 py-3 text-sm bg-white">
                    <span className="font-medium text-zinc-800">
                      {item.qty} × {item.name}
                    </span>
                    <span className="font-semibold text-zinc-900">{money(item.unitPricePaise * item.qty)}</span>
                  </div>
                ))}
              </div>
              <div className="text-xs text-zinc-500 flex flex-wrap gap-x-4 gap-y-1 pt-1">
                <span>Subtotal {money(order.subtotalPaise)}</span>
                <span>Discount -{money(order.discountPaise)}</span>
                <span>Delivery {money(order.deliveryPaise)}</span>
              </div>
              <p className="text-2xl font-black text-zinc-900">{money(order.totalPaise)}</p>
            </div>

            {order.riskFlags.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle size={16} className="flex-shrink-0 mt-0.5" />
                <div>
                  Risk flags: {order.riskFlags.join(", ")} (score {order.riskScore})
                </div>
              </div>
            )}

            {order.rejectReason && (
              <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-xl font-medium">
                Rejection reason: {order.rejectReason}
              </p>
            )}

            {canAct && <AssignRiderPanel order={order} />}

            {canAct && (
              <div className="space-y-3 pt-2 border-t border-black/5">
                {paymentBlockedForKitchen && !["cancelled", "delivered"].includes(order.status) && (
                  <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-2">
                    <p className="font-bold">Payment Verification Required</p>
                    <p>
                      Orders in pending payment or failed state cannot enter kitchen preparation until UPI payment is verified.
                    </p>
                    {onOpenUpiReview && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenUpiReview();
                        }}
                        className="px-3.5 py-2 rounded-xl bg-amber-900 text-white font-bold text-xs hover:bg-black transition-all"
                      >
                        Go to UPI Review Queue
                      </button>
                    )}
                  </div>
                )}
                {!paymentBlockedForKitchen && order.status === "placed" && (
                  <button
                    disabled={busy}
                    onClick={() => run(() => updateOrderStatus(id, "accepted"))}
                    className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 transition-all"
                  >
                    Accept Order (CONFIRMED)
                  </button>
                )}
                {order.status === "under_review" && (
                  <button
                    disabled={busy}
                    onClick={() => run(() => approveReviewOrder(order))}
                    className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 transition-all"
                  >
                    Approve Risky Order
                  </button>
                )}
                {!paymentBlockedForKitchen && order.status === "accepted" && (
                  <button
                    disabled={busy}
                    onClick={() => run(() => updateOrderStatus(id, "preparing"))}
                    className="w-full py-3 rounded-xl bg-blue-600 text-white font-bold text-sm hover:bg-blue-700 transition-all"
                  >
                    Start Preparing (PREPARING)
                  </button>
                )}
                {!paymentBlockedForKitchen && order.status === "preparing" && (
                  <button
                    disabled={busy}
                    onClick={() => run(() => updateOrderStatus(id, "out_for_delivery"))}
                    className="w-full py-3 rounded-xl bg-purple-600 text-white font-bold text-sm hover:bg-purple-700 transition-all"
                  >
                    Dispatch Out for Delivery (OUT_FOR_DELIVERY)
                  </button>
                )}
                {!paymentBlockedForKitchen && order.status === "out_for_delivery" && (
                  <button
                    disabled={busy}
                    onClick={() => run(() => updateOrderStatus(id, "delivered"))}
                    className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-700 transition-all"
                  >
                    Mark as Delivered (DELIVERED)
                  </button>
                )}
                {canReject && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Reason for rejecting (min 3 chars)"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="flex-1 bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
                    />
                    <button
                      disabled={busy || reason.trim().length < 3}
                      onClick={() => run(() => rejectOrder(id, reason))}
                      className="px-4 py-2.5 rounded-xl bg-rose-600 text-white font-bold text-sm hover:bg-rose-700 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function PhoneOrderModal({ onClose }: { onClose: () => void }) {
  const [customers, setCustomers] = useState<DirectoryUser[]>([]);
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [menuItemId, setMenuItemId] = useState("");
  const [qty, setQty] = useState(1);
  const [address, setAddress] = useState("");
  const [loadingData, setLoadingData] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let uLoaded = false;
    let pLoaded = false;
    const checkDone = () => {
      if (uLoaded && pLoaded) setLoadingData(false);
    };
    const u1 = subscribeUsers(
      (list) => {
        const custs = list.filter((u) => u.role === "customer" && !u.blocked);
        setCustomers(custs);
        setCustomerId((prev) => prev || custs[0]?.id || "");
        uLoaded = true;
        checkDone();
      },
      (msg) => {
        setErr(msg);
        uLoaded = true;
        checkDone();
      }
    );
    const u2 = subscribeProducts(
      (list) => {
        const avail = list.filter((i) => i.isAvailable);
        setItems(avail);
        setMenuItemId((prev) => prev || avail[0]?.id || "");
        pLoaded = true;
        checkDone();
      },
      (msg) => {
        setErr(msg);
        pLoaded = true;
        checkDone();
      }
    );
    return () => {
      u1();
      u2();
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cust = customers.find((c) => c.id === customerId);
    const item = items.find((i) => i.id === menuItemId);
    if (!cust || !item) return;
    setBusy(true);
    setErr("");
    try {
      await createManualCodOrder({
        customer: { id: cust.id, name: cust.name, phone: cust.phone },
        item,
        qty,
        address,
      });
      onClose();
    } catch (x: any) {
      setErr(x?.message || "Could not place order");
    } finally {
      setBusy(false);
    }
  };

  const missingPrereqs = !loadingData && (customers.length === 0 || items.length === 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl w-full max-w-md shadow-2xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <PhoneCall size={18} className="text-red-600" />
            <h3 className="text-lg font-bold">New Phone Order (COD)</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-xl text-zinc-400 hover:bg-zinc-100">
            <X size={18} />
          </button>
        </div>
        <p className="text-xs text-zinc-500">
          Places a live Cash on Delivery order directly into the shared orders collection.
        </p>

        {loadingData ? (
          <div className="py-8 text-center text-xs text-zinc-400">Loading customers and menu items...</div>
        ) : missingPrereqs ? (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1.5">
            <p className="font-bold">Required data missing</p>
            {customers.length === 0 && <p>No registered customers exist yet. Customers appear once they sign up in the Customer app.</p>}
            {items.length === 0 && <p>No available menu items exist yet. Add items in the Catalogue section first.</p>}
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Customer</label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
                required
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Menu Item</label>
                <select
                  value={menuItemId}
                  onChange={(e) => setMenuItemId(e.target.value)}
                  className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
                  required
                >
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({money(item.sellingPricePaise)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Quantity</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={qty}
                  onChange={(e) => setQty(Number(e.target.value))}
                  className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500 tabular-nums"
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Delivery Address</label>
              <textarea
                rows={2}
                placeholder="Enter full delivery address (min 10 characters)"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                minLength={10}
                required
                className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500 resize-none"
              />
            </div>
          </div>
        )}

        {err && <p className="text-xs font-semibold text-rose-600">{err}</p>}
        <button
          type="submit"
          disabled={busy || loadingData || missingPrereqs || !customerId || !menuItemId}
          className="w-full py-3 rounded-xl bg-red-600 text-white font-bold text-sm hover:bg-red-700 disabled:opacity-50"
        >
          {busy ? "Placing Order..." : "Place COD Order"}
        </button>
      </form>
    </div>
  );
}

export default function OrdersPage({
  tick: _tick,
  canAct,
  onOpenUpiReview,
}: {
  tick: number;
  canAct: boolean;
  onOpenUpiReview?: () => void;
}) {
  const [allOrders, setAllOrders] = useState<OrderDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<string>("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [datePreset, setDatePreset] = useState<DateRangePreset>("all");
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return toLocalDateInput(d);
  });
  const [customEnd, setCustomEnd] = useState(() => toLocalDateInput(new Date()));
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [showPhoneModal, setShowPhoneModal] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError("");
    const unsub = subscribeOrders(
      (list) => {
        setAllOrders(list);
        setLoading(false);
      },
      (msg) => {
        setError(msg);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const rangeBounds = getDateRangeBounds(datePreset, customStart, customEnd);

  const orders = useMemo(() => {
    const qLower = search.trim().toLowerCase();
    return allOrders.filter((o) => {
      if (status && o.status !== status) return false;
      const ts = Date.parse(o.createdAt);
      if (rangeBounds.startMs !== null && ts < rangeBounds.startMs) return false;
      if (rangeBounds.endMs !== null && ts > rangeBounds.endMs) return false;
      if (qLower) {
        const hay = `${o.id} ${o.orderNumber || ""} ${o.utrNumber || ""} ${o.customerName} ${o.customerPhone || ""} ${o.riderName || ""}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [allOrders, status, search, rangeBounds.startMs, rangeBounds.endMs]);

  const deliveredOrders = orders.filter((o) => o.status === "delivered");
  const activeOrders = orders.filter((o) => o.status !== "cancelled" && o.status !== "failed");
  const periodRevenuePaise = deliveredOrders.reduce((s, o) => s + o.totalPaise, 0);
  const avgOrderPaise = activeOrders.length
    ? Math.round(activeOrders.reduce((s, o) => s + o.totalPaise, 0) / activeOrders.length)
    : 0;
  const completionRate = orders.length ? Math.round((deliveredOrders.length / orders.length) * 100) : 0;

  const handleExportCsv = () => {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = [
      ["Order ID", "Customer", "Phone", "Rider", "Payment", "Total (INR)", "Status", "Date & Time"],
      ...orders.map((o) => [
        o.id.slice(0, 8),
        o.customerName,
        o.customerPhone || "",
        o.riderName || "Unassigned",
        o.paymentMethod.toUpperCase(),
        (o.totalPaise / 100).toFixed(2),
        statusLabel(o.status),
        when(o.createdAt),
      ]),
    ]
      .map((r) => r.map(esc).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const slug = datePreset === "custom" ? `${customStart}-to-${customEnd}` : datePreset;
    a.download = `orders-${slug}-${toLocalDateInput(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Period Report Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-semibold text-zinc-500">Orders ({rangeBounds.label})</p>
          <p className="text-2xl font-black mt-1 text-zinc-900 tabular-nums">{orders.length}</p>
          <p className="text-xs text-zinc-400 mt-1 tabular-nums">{activeOrders.length} active · {orders.length - activeOrders.length} cancelled</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-semibold text-zinc-500">Delivered Revenue</p>
          <p className="text-2xl font-black mt-1 text-red-600 tabular-nums">{money(periodRevenuePaise)}</p>
          <p className="text-xs text-zinc-400 mt-1 tabular-nums">{deliveredOrders.length} delivered orders</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-semibold text-zinc-500">Avg. Order Value</p>
          <p className="text-2xl font-black mt-1 text-zinc-900 tabular-nums">{money(avgOrderPaise)}</p>
          <p className="text-xs text-zinc-400 mt-1">Excludes cancelled</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-semibold text-zinc-500">Completion Rate</p>
          <p className="text-2xl font-black mt-1 text-zinc-900 tabular-nums">{completionRate}%</p>
          <p className="text-xs text-zinc-400 mt-1 tabular-nums">{deliveredOrders.length} of {orders.length} fulfilled</p>
        </div>
      </div>

      {/* Main Orders Card */}
      <div className="bg-white rounded-3xl border border-black/5 shadow-sm">
        <div className="p-4 md:p-6 border-b border-black/5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="text-lg font-bold text-zinc-900">Orders &amp; Live Queue</h3>
              <p className="text-xs text-zinc-500 mt-0.5">
                Showing {orders.length} live orders for <span className="font-semibold text-zinc-700">{rangeBounds.label}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canAct && (
                <button
                  type="button"
                  onClick={() => setShowPhoneModal(true)}
                  className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-red-600 text-white rounded-full hover:bg-red-700 transition-all shadow-sm"
                >
                  <Plus size={14} />
                  Phone Order
                </button>
              )}

              {/* Date Range Dropdown */}
              <div className="relative">
                {showDatePicker && <div className="fixed inset-0 z-20" onClick={() => setShowDatePicker(false)} />}
                <button
                  type="button"
                  onClick={() => setShowDatePicker(!showDatePicker)}
                  className={cn(
                    "relative z-20 flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-full transition-all border",
                    datePreset !== "all"
                      ? "bg-red-50 text-red-600 border-red-200 hover:bg-red-100"
                      : "bg-zinc-100 text-zinc-700 border-transparent hover:bg-zinc-200"
                  )}
                >
                  <Calendar size={14} />
                  <span>{rangeBounds.label}</span>
                  <ChevronDown size={13} className={cn("transition-transform", showDatePicker && "rotate-180")} />
                </button>

                <AnimatePresence>
                  {showDatePicker && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 8 }}
                      className="absolute left-0 sm:left-auto sm:right-0 top-full mt-2 w-72 sm:w-80 bg-white rounded-2xl shadow-xl border border-black/10 p-4 z-30 space-y-4"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">Select Period</span>
                        {datePreset !== "all" && (
                          <button
                            type="button"
                            onClick={() => {
                              setDatePreset("all");
                              setShowDatePicker(false);
                            }}
                            className="text-xs font-semibold text-red-600 hover:text-red-700"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {PRESETS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setDatePreset(p.id);
                              if (p.id !== "custom") setShowDatePicker(false);
                            }}
                            className={cn(
                              "px-3 py-2 rounded-xl text-xs font-semibold text-left transition-all",
                              datePreset === p.id ? "bg-red-600 text-white" : "bg-zinc-50 text-zinc-700 hover:bg-zinc-100"
                            )}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <div className="pt-3 border-t border-black/5 space-y-3">
                        <span className="text-xs font-bold uppercase tracking-wider text-zinc-400 block">Custom Range</span>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[11px] font-medium text-zinc-500">From</label>
                            <input
                              type="date"
                              value={customStart}
                              max={customEnd || undefined}
                              onChange={(e) => {
                                setCustomStart(e.target.value);
                                setDatePreset("custom");
                              }}
                              className="w-full bg-zinc-50 border border-black/5 rounded-xl px-2.5 py-2 text-xs outline-none focus:ring-2 focus:ring-red-500"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-medium text-zinc-500">To</label>
                            <input
                              type="date"
                              value={customEnd}
                              min={customStart || undefined}
                              onChange={(e) => {
                                setCustomEnd(e.target.value);
                                setDatePreset("custom");
                              }}
                              className="w-full bg-zinc-50 border border-black/5 rounded-xl px-2.5 py-2 text-xs outline-none focus:ring-2 focus:ring-red-500"
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setDatePreset("custom");
                            setShowDatePicker(false);
                          }}
                          className="w-full bg-zinc-900 text-white py-2 rounded-xl text-xs font-bold hover:bg-black"
                        >
                          Apply Range
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <button
                type="button"
                onClick={handleExportCsv}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-zinc-100 text-zinc-700 rounded-full hover:bg-zinc-200 transition-all"
              >
                <Download size={14} />
                Export CSV
              </button>
            </div>
          </div>

          {/* Quick-Access Date Presets + Search */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setDatePreset(p.id)}
                  className={cn(
                    "px-3 py-1.5 rounded-xl text-xs font-semibold transition-all",
                    datePreset === p.id ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                  )}
                >
                  {p.label}
                </button>
              ))}
              {datePreset === "custom" && (
                <div className="flex items-center gap-1.5 ml-1">
                  <input
                    type="date"
                    value={customStart}
                    max={customEnd || undefined}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="bg-zinc-50 border border-black/10 rounded-xl px-2.5 py-1 text-xs outline-none focus:ring-2 focus:ring-red-500"
                  />
                  <span className="text-xs text-zinc-400">to</span>
                  <input
                    type="date"
                    value={customEnd}
                    min={customStart || undefined}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="bg-zinc-50 border border-black/10 rounded-xl px-2.5 py-1 text-xs outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSearch(searchInput.trim());
              }}
              className="flex items-center gap-2"
            >
              <div className="relative flex-1 md:w-56">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  placeholder="Customer, phone, or ID..."
                  value={searchInput}
                  onChange={(e) => {
                    setSearchInput(e.target.value);
                    setSearch(e.target.value);
                  }}
                  className="w-full pl-9 pr-3 py-1.5 bg-zinc-100 rounded-xl text-xs outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-xl bg-zinc-900 text-white text-xs font-semibold hover:bg-black"
              >
                Search
              </button>
            </form>
          </div>

          {/* Status Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
            {STATUS_TABS.map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                onClick={() => setStatus(val)}
                className={cn(
                  "px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all",
                  status === val ? "bg-red-600 text-white shadow-sm" : "bg-zinc-50 text-zinc-600 hover:bg-zinc-100"
                )}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {error && <div className="p-4 text-xs font-semibold text-rose-600 bg-rose-50">{error}</div>}

        <div className="overflow-x-auto">
          <table className="w-full text-left min-w-[760px]">
            <thead>
              <tr className="bg-zinc-50/70 text-zinc-500 text-xs uppercase tracking-wider">
                <th className="px-6 py-3.5 font-semibold">Order</th>
                <th className="px-6 py-3.5 font-semibold">Customer</th>
                <th className="px-6 py-3.5 font-semibold">Payment</th>
                <th className="px-6 py-3.5 font-semibold">Total</th>
                <th className="px-6 py-3.5 font-semibold">Status</th>
                <th className="px-6 py-3.5 font-semibold">Date &amp; Time</th>
                <th className="px-6 py-3.5 font-semibold text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {loading && (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-sm text-zinc-400">
                    Loading live orders...
                  </td>
                </tr>
              )}
              {!loading && orders.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-zinc-500">
                    <ShoppingBag size={30} className="mx-auto text-zinc-300 mb-2" />
                    <p className="text-sm font-medium text-zinc-700">No orders found for {rangeBounds.label}.</p>
                    {(datePreset !== "all" || status || search) && (
                      <button
                        type="button"
                        onClick={() => {
                          setDatePreset("all");
                          setStatus("");
                          setSearch("");
                          setSearchInput("");
                        }}
                        className="mt-2 text-xs font-semibold text-red-600 hover:text-red-700"
                      >
                        Reset all filters
                      </button>
                    )}
                  </td>
                </tr>
              )}
              {!loading &&
                orders.map((o) => (
                  <tr
                    key={o.id}
                    onClick={() => setSelectedOrderId(o.id)}
                    className="hover:bg-zinc-50/80 transition-all cursor-pointer group"
                  >
                    <td className="px-6 py-4">
                      <div className="text-sm font-bold text-zinc-900">{o.orderNumber || `#${o.id.slice(0, 8)}`}</div>
                      {o.utrNumber && (
                        <span className="inline-block text-[11px] font-mono text-zinc-500 mt-0.5">
                          UTR {o.utrNumber}
                        </span>
                      )}
                      {o.riskFlags.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 mt-0.5">
                          <AlertTriangle size={11} /> {o.riskFlags.join(", ")}
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full bg-zinc-100 text-zinc-700 text-xs font-bold flex items-center justify-center">
                          {o.customerName?.[0] || "C"}
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-zinc-900">{o.customerName}</p>
                          <p className="text-[11px] text-zinc-400">
                            {o.customerPhone ? o.customerPhone : ""}
                            {o.riderName ? `${o.customerPhone ? " · " : ""}Rider: ${o.riderName}` : ""}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-xs font-medium text-zinc-600">
                      {o.paymentMethod === "cod"
                        ? "COD"
                        : `${o.uiPaymentMethod || "Online"} · ${o.paid ? "Paid" : o.manualVerificationStatus === "PENDING_VERIFICATION" ? "Pending Review" : o.manualVerificationStatus === "FAILED" ? "Failed" : "Unpaid"}`}
                    </td>
                    <td className="px-6 py-4 text-sm font-bold text-zinc-900">{money(o.totalPaise)}</td>
                    <td className="px-6 py-4">
                      <span className={cn("inline-block px-3 py-1 rounded-full text-xs font-semibold capitalize", STATUS_BADGE[o.status as OrderStatus])}>
                        {statusLabel(o.status)}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-xs text-zinc-500">{when(o.createdAt)}</td>
                    <td className="px-6 py-4 text-right">
                      <span className="inline-flex p-1.5 rounded-lg text-zinc-400 group-hover:text-red-600 group-hover:bg-red-50 transition-all">
                        <ChevronRight size={16} />
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {selectedOrderId && (
        <OrderDetailModal
          id={selectedOrderId}
          canAct={canAct}
          onClose={() => setSelectedOrderId(null)}
          onOpenUpiReview={onOpenUpiReview}
        />
      )}

      {showPhoneModal && <PhoneOrderModal onClose={() => setShowPhoneModal(false)} />}
    </div>
  );
}
