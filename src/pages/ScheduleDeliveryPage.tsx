import React, { useEffect, useMemo, useState } from "react";
import {
  Bike,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Phone,
  Search,
  X,
} from "lucide-react";
import {
  subscribeRiders,
  subscribeScheduledDeliveries,
  updateScheduledDelivery,
  type RawRiderDoc,
} from "../lib/firestoreStore";
import type {
  ScheduledDayLabel,
  ScheduledDelivery,
  ScheduledDeliveryStatus,
  TiffinPaymentStatus,
} from "../types";
import { cn, statusLabel, when } from "../utils";

const STATUS_FILTERS: { value: "ALL" | ScheduledDeliveryStatus; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "CONFIRMED", label: "Confirmed" },
  { value: "PREPARING", label: "Preparing" },
  { value: "OUT_FOR_DELIVERY", label: "Out for delivery" },
  { value: "DELIVERED", label: "Delivered" },
  { value: "CANCELLED", label: "Cancelled" },
];

const SCHED_BADGE: Record<ScheduledDeliveryStatus, string> = {
  PENDING: "bg-amber-50 text-amber-700 border border-amber-200/70",
  CONFIRMED: "bg-sky-50 text-sky-700 border border-sky-200/70",
  PREPARING: "bg-blue-50 text-blue-700 border border-blue-200/70",
  OUT_FOR_DELIVERY: "bg-purple-50 text-purple-700 border border-purple-200/70",
  DELIVERED: "bg-emerald-50 text-emerald-700 border border-emerald-200/70",
  CANCELLED: "bg-rose-50 text-rose-700 border border-rose-200/70",
};

const PAY_BADGE: Record<TiffinPaymentStatus, string> = {
  PAID: "bg-emerald-50 text-emerald-700 border border-emerald-200/70",
  PENDING: "bg-amber-50 text-amber-700 border border-amber-200/70",
  REFUNDED: "bg-zinc-100 text-zinc-600 border border-zinc-200/70",
};

function ScheduleModal({
  item,
  riders,
  canAct,
  onClose,
}: {
  item: ScheduledDelivery;
  riders: RawRiderDoc[];
  canAct: boolean;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<ScheduledDeliveryStatus>(item.status);
  const [riderId, setRiderId] = useState(item.riderId || "");
  const [adminNote, setAdminNote] = useState(item.adminNote || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setStatus(item.status);
    setRiderId(item.riderId || "");
    setAdminNote(item.adminNote || "");
  }, [item.id, item.status, item.riderId, item.adminNote]);

  const approvedRiders = useMemo(
    () => riders.filter((r) => r.status === "approved" && !r.blocked),
    [riders]
  );

  const saveAll = async (extra?: {
    status?: ScheduledDeliveryStatus;
    paid?: boolean;
    paymentStatus?: TiffinPaymentStatus;
  }) => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const chosenRider = approvedRiders.find((r) => r.id === riderId) || null;
      const nextStatus = extra?.status ?? status;
      await updateScheduledDelivery(item.id, {
        status: nextStatus,
        paid: extra?.paid,
        paymentStatus: extra?.paymentStatus,
        adminNote,
        riderId: chosenRider ? chosenRider.id : null,
        riderName: chosenRider ? chosenRider.name : null,
        riderPhone: chosenRider ? chosenRider.phone : null,
      });
      setStatus(nextStatus);
      setMsg("Scheduled delivery updated.");
    } catch (e: any) {
      setErr(e?.message || "Failed to update scheduled delivery");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-white rounded-3xl w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-lg bg-zinc-100 text-zinc-800 text-xs font-bold uppercase">
                {item.dayLabel} · {item.scheduledDate || "—"} {item.scheduledTime ? `@ ${item.scheduledTime}` : ""}
              </span>
              <span className={cn("px-2.5 py-0.5 rounded-full text-xs font-bold capitalize", SCHED_BADGE[item.status])}>
                {statusLabel(item.status)}
              </span>
            </div>
            <h3 className="text-lg font-bold text-zinc-900 mt-1.5">{item.customerName}</h3>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900">
            <X size={18} />
          </button>
        </div>

        {err && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs font-semibold">{err}</div>}
        {msg && <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold">{msg}</div>}

        <div className="bg-zinc-50 rounded-2xl p-4 space-y-2.5 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-zinc-400 font-bold uppercase text-[10px]">Delivery Address</p>
              <p className="font-semibold text-zinc-800 mt-0.5">{item.address || "—"}</p>
            </div>
            {item.customerPhone && (
              <a
                href={`tel:${item.customerPhone}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-black/10 font-bold text-zinc-800 hover:text-red-600 flex-shrink-0"
              >
                <Phone size={12} /> {item.customerPhone}
              </a>
            )}
          </div>

          <div className="pt-2 border-t border-black/5">
            <p className="text-zinc-400 font-bold uppercase text-[10px]">Scheduled Items</p>
            <p className="font-semibold text-zinc-900 mt-0.5">{item.itemsSummary || "—"}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/5">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-zinc-600">Method: {item.paymentMethod}</span>
              <span className={cn("px-2 py-0.5 rounded-full text-[11px] font-bold", PAY_BADGE[item.paymentStatus])}>
                {item.paymentStatus}
              </span>
            </div>
            <span className="text-zinc-400">Created {when(item.createdAt)}</span>
          </div>

          {item.note && (
            <div className="pt-2 border-t border-black/5">
              <p className="text-zinc-400 font-bold uppercase text-[10px]">Customer Note</p>
              <p className="text-zinc-700 mt-0.5">{item.note}</p>
            </div>
          )}
        </div>

        {canAct && (
          <div className="space-y-4 border-t border-black/5 pt-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold uppercase text-zinc-500 block mb-1.5">Slot Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ScheduledDeliveryStatus)}
                  className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
                >
                  {STATUS_FILTERS.filter((s) => s.value !== "ALL").map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold uppercase text-zinc-500 block mb-1.5">Assign Rider</label>
                <select
                  value={riderId}
                  onChange={(e) => setRiderId(e.target.value)}
                  className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
                >
                  <option value="">Unassigned</option>
                  {approvedRiders.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · {r.online ? "Online" : "Offline"} {r.phone ? `(${r.phone})` : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1.5">Admin Note</label>
              <textarea
                rows={2}
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                placeholder="Kitchen prep window, gate instructions..."
                className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500 resize-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => saveAll()}
                className="px-4 py-2.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
              >
                {busy ? "Saving..." : "Save Changes"}
              </button>
              {!item.paid && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveAll({ paid: true, paymentStatus: "PAID" })}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 size={14} /> Confirm Payment
                </button>
              )}
              {item.status === "PENDING" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveAll({ status: "CONFIRMED" })}
                  className="px-4 py-2.5 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 disabled:opacity-50"
                >
                  Confirm Slot
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ScheduleDeliveryPage({ canAct }: { canAct: boolean }) {
  const [items, setItems] = useState<ScheduledDelivery[]>([]);
  const [riders, setRiders] = useState<RawRiderDoc[]>([]);
  const [dayFilter, setDayFilter] = useState<"all" | ScheduledDayLabel>("all");
  const [statusFilter, setStatusFilter] = useState<"ALL" | ScheduledDeliveryStatus>("ALL");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    const u1 = subscribeScheduledDeliveries(setItems, setErr);
    const u2 = subscribeRiders(setRiders);
    return () => {
      u1();
      u2();
    };
  }, []);

  const kpis = useMemo(() => {
    const todayCount = items.filter((i) => i.dayLabel === "today" && i.status !== "CANCELLED").length;
    const tomorrowCount = items.filter((i) => i.dayLabel === "tomorrow" && i.status !== "CANCELLED").length;
    const pendingCount = items.filter((i) => i.status === "PENDING").length;
    const unpaidCount = items.filter((i) => !i.paid && i.status !== "CANCELLED").length;
    return { todayCount, tomorrowCount, pendingCount, unpaidCount };
  }, [items]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return items.filter((i) => {
      if (dayFilter !== "all" && i.dayLabel !== dayFilter) return false;
      if (statusFilter !== "ALL" && i.status !== statusFilter) return false;
      if (needle) {
        const hay = `${i.customerName} ${i.customerPhone} ${i.address} ${i.itemsSummary} ${i.scheduledDate}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [items, dayFilter, statusFilter, search]);

  const selectedItem = useMemo(() => items.find((i) => i.id === selectedId) || null, [items, selectedId]);

  const quickConfirmPay = async (item: ScheduledDelivery) => {
    setErr("");
    try {
      await updateScheduledDelivery(item.id, { paid: true, paymentStatus: "PAID" });
    } catch (e: any) {
      setErr(e?.message || "Could not confirm payment");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-xl font-bold text-zinc-900">Scheduled Deliveries</h3>
        <p className="text-xs text-zinc-500">Time-slotted bookings ordered chronologically from `scheduled_deliveries`</p>
      </div>

      {err && <div className="p-4 rounded-2xl bg-rose-50 text-rose-700 text-xs font-semibold">{err}</div>}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Today&apos;s Slots</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.todayCount}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-sky-600">Tomorrow&apos;s Slots</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.tomorrowCount}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-600">Awaiting Confirmation</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.pendingCount}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-rose-600">Payment Pending</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.unpaidCount}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 rounded-3xl border border-black/5 shadow-sm space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer, phone, items, address..."
              className="w-full pl-10 pr-4 py-2.5 bg-zinc-50 border border-black/10 rounded-xl text-xs outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
          <div className="flex items-center gap-1.5 bg-zinc-100 p-1 rounded-xl">
            {(["all", "today", "tomorrow"] as const).map((day) => (
              <button
                key={day}
                type="button"
                onClick={() => setDayFilter(day)}
                className={cn(
                  "px-3.5 py-1.5 rounded-lg text-xs font-bold capitalize transition-all",
                  dayFilter === day ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500 hover:text-zinc-900"
                )}
              >
                {day}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setStatusFilter(opt.value)}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all",
                statusFilter === opt.value
                  ? "bg-red-600 text-white shadow-xs"
                  : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center text-zinc-500">
          <CalendarClock size={32} className="mx-auto text-zinc-300 mb-2" />
          <p className="text-sm font-semibold text-zinc-700">No scheduled deliveries match these filters.</p>
          <p className="text-xs text-zinc-400 mt-1">Customer pre-scheduled orders appear here in slot order.</p>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-black/5 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-black/5 text-[11px] font-bold uppercase tracking-wider text-zinc-400 bg-zinc-50/70">
                  <th className="py-3.5 px-5">Slot</th>
                  <th className="py-3.5 px-4">Customer</th>
                  <th className="py-3.5 px-4">Items</th>
                  <th className="py-3.5 px-4">Payment</th>
                  <th className="py-3.5 px-4">Rider</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 text-xs">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-zinc-50/70 transition-colors">
                    <td className="py-4 px-5">
                      <span
                        className={cn(
                          "inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase mb-1",
                          item.dayLabel === "today" ? "bg-red-50 text-red-700" : "bg-sky-50 text-sky-700"
                        )}
                      >
                        {item.dayLabel}
                      </span>
                      <p className="font-bold text-zinc-900">{item.scheduledTime || "—"}</p>
                      <p className="text-[11px] text-zinc-400">{item.scheduledDate || "—"}</p>
                    </td>
                    <td className="py-4 px-4">
                      <p className="font-bold text-zinc-900">{item.customerName}</p>
                      {item.customerPhone && (
                        <a href={`tel:${item.customerPhone}`} className="text-zinc-500 hover:text-red-600 font-medium block mt-0.5">
                          {item.customerPhone}
                        </a>
                      )}
                      <p className="text-[11px] text-zinc-400 line-clamp-1 max-w-[200px] mt-0.5">{item.address || "—"}</p>
                    </td>
                    <td className="py-4 px-4">
                      <p className="text-zinc-800 line-clamp-2 max-w-[220px]">{item.itemsSummary || "—"}</p>
                    </td>
                    <td className="py-4 px-4">
                      <p className="font-semibold text-zinc-700 flex items-center gap-1">
                        <CreditCard size={12} className="text-zinc-400" /> {item.paymentMethod}
                      </p>
                      <span className={cn("inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold", PAY_BADGE[item.paymentStatus])}>
                        {item.paymentStatus}
                      </span>
                    </td>
                    <td className="py-4 px-4">
                      {item.riderName ? (
                        <div className="flex items-center gap-1.5 font-semibold text-zinc-800">
                          <Bike size={13} className="text-emerald-600" />
                          <span>{item.riderName}</span>
                        </div>
                      ) : (
                        <span className="text-zinc-400">Unassigned</span>
                      )}
                    </td>
                    <td className="py-4 px-4">
                      <span className={cn("inline-block px-2.5 py-1 rounded-full text-[11px] font-bold capitalize", SCHED_BADGE[item.status])}>
                        {statusLabel(item.status)}
                      </span>
                    </td>
                    <td className="py-4 px-5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {canAct && !item.paid && item.status !== "CANCELLED" && (
                          <button
                            type="button"
                            onClick={() => quickConfirmPay(item)}
                            className="px-2.5 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-bold"
                          >
                            Confirm Paid
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedId(item.id)}
                          className="px-3.5 py-1.5 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-red-600 transition-colors"
                        >
                          Manage
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {selectedItem && (
        <ScheduleModal
          item={selectedItem}
          riders={riders}
          canAct={canAct}
          onClose={() => setSelectedId(null)}
        />
      )}
    </div>
  );
}
