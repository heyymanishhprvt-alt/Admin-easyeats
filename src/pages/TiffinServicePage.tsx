import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  PauseCircle,
  Phone,
  PlayCircle,
  Search,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { subscribeTiffinSubscriptions, updateTiffinSubscription } from "../lib/firestoreStore";
import type {
  TiffinFoodType,
  TiffinPaymentStatus,
  TiffinPlanId,
  TiffinStatus,
  TiffinSubscription,
} from "../types";
import { cn, money, statusLabel, when } from "../utils";

const STATUS_FILTERS: { value: "ALL" | TiffinStatus; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "ACTIVE", label: "Active" },
  { value: "PAUSED", label: "Paused" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
];

const TIFFIN_BADGE: Record<TiffinStatus, string> = {
  PENDING: "bg-amber-50 text-amber-700 border border-amber-200/70",
  ACTIVE: "bg-emerald-50 text-emerald-700 border border-emerald-200/70",
  PAUSED: "bg-orange-50 text-orange-700 border border-orange-200/70",
  COMPLETED: "bg-sky-50 text-sky-700 border border-sky-200/70",
  CANCELLED: "bg-rose-50 text-rose-700 border border-rose-200/70",
};

const PAY_BADGE: Record<TiffinPaymentStatus, string> = {
  PAID: "bg-emerald-50 text-emerald-700 border border-emerald-200/70",
  PENDING: "bg-amber-50 text-amber-700 border border-amber-200/70",
  REFUNDED: "bg-zinc-100 text-zinc-600 border border-zinc-200/70",
};

function TiffinModal({
  sub,
  canAct,
  onClose,
}: {
  sub: TiffinSubscription;
  canAct: boolean;
  onClose: () => void;
}) {
  const [adminNote, setAdminNote] = useState(sub.adminNote || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setAdminNote(sub.adminNote || "");
  }, [sub.id, sub.adminNote]);

  const applyPatch = async (
    patch: Parameters<typeof updateTiffinSubscription>[1],
    successText: string
  ) => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await updateTiffinSubscription(sub.id, { ...patch, adminNote });
      setMsg(successText);
    } catch (e: any) {
      setErr(e?.message || "Update failed");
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
              <span className={cn("px-2.5 py-0.5 rounded-full text-xs font-bold capitalize", TIFFIN_BADGE[sub.status])}>
                {statusLabel(sub.status)}
              </span>
              <span className={cn("px-2.5 py-0.5 rounded-full text-xs font-bold", PAY_BADGE[sub.paymentStatus])}>
                Payment: {sub.paymentStatus}
              </span>
            </div>
            <h3 className="text-lg font-bold text-zinc-900 mt-1.5">
              {sub.planName} · {sub.foodType}
            </h3>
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
              <p className="font-bold text-sm text-zinc-900">{sub.customerName}</p>
              <p className="text-zinc-600 mt-0.5">{sub.address || "No address provided"}</p>
            </div>
            {sub.customerPhone && (
              <a
                href={`tel:${sub.customerPhone}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-black/10 font-bold text-zinc-800 hover:text-red-600 flex-shrink-0"
              >
                <Phone size={12} /> {sub.customerPhone}
              </a>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-black/5">
            <div>
              <p className="text-zinc-400 font-bold uppercase text-[10px]">Start Date</p>
              <p className="font-bold text-zinc-800 mt-0.5">{sub.startDate || "—"}</p>
            </div>
            <div>
              <p className="text-zinc-400 font-bold uppercase text-[10px]">Duration</p>
              <p className="font-bold text-zinc-800 mt-0.5 tabular-nums">
                {sub.months} {sub.months === 1 ? "month" : "months"}
              </p>
            </div>
            <div>
              <p className="text-zinc-400 font-bold uppercase text-[10px]">Total Billed</p>
              <p className="font-bold text-zinc-900 mt-0.5 tabular-nums">{money(sub.totalPaise)}</p>
            </div>
          </div>

          {sub.note && (
            <div className="pt-2 border-t border-black/5">
              <p className="text-zinc-400 font-bold uppercase text-[10px]">Customer Preference Note</p>
              <p className="text-zinc-700 mt-0.5">{sub.note}</p>
            </div>
          )}
          <p className="text-[11px] text-zinc-400 pt-1">Subscribed {when(sub.createdAt)}</p>
        </div>

        {canAct && (
          <div className="space-y-4 border-t border-black/5 pt-4">
            <div>
              <label className="text-xs font-bold uppercase text-zinc-500 block mb-1.5">Admin Note</label>
              <div className="flex gap-2">
                <input
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="Delivery slot, spice preference, renewal reminder..."
                  className="flex-1 bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => applyPatch({}, "Admin note saved.")}
                  className="px-4 py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-black disabled:opacity-50"
                >
                  Save Note
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold uppercase text-zinc-500">Payment Actions</p>
              <div className="flex flex-wrap gap-2">
                {!sub.paid && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => applyPatch({ paid: true, paymentStatus: "PAID" }, "Marked as PAID.")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <CheckCircle2 size={14} /> Mark Paid
                  </button>
                )}
                {sub.paid && sub.paymentStatus !== "REFUNDED" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => applyPatch({ paid: false, paymentStatus: "REFUNDED" }, "Marked payment as REFUNDED.")}
                    className="px-4 py-2 rounded-xl bg-zinc-100 text-zinc-700 text-xs font-bold hover:bg-zinc-200 disabled:opacity-50"
                  >
                    Mark Refunded
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold uppercase text-zinc-500">Subscription Lifecycle</p>
              <div className="flex flex-wrap gap-2">
                {sub.status !== "ACTIVE" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => applyPatch({ status: "ACTIVE" }, "Subscription activated.")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <PlayCircle size={14} /> Activate
                  </button>
                )}
                {sub.status !== "PAUSED" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => applyPatch({ status: "PAUSED" }, "Subscription paused.")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 text-white text-xs font-bold hover:bg-amber-600 disabled:opacity-50"
                  >
                    <PauseCircle size={14} /> Pause
                  </button>
                )}
                {sub.status !== "COMPLETED" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => applyPatch({ status: "COMPLETED" }, "Subscription completed.")}
                    className="px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 disabled:opacity-50"
                  >
                    Complete
                  </button>
                )}
                {sub.status !== "CANCELLED" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => applyPatch({ status: "CANCELLED" }, "Subscription cancelled.")}
                    className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function TiffinServicePage({ canAct }: { canAct: boolean }) {
  const [subs, setSubs] = useState<TiffinSubscription[]>([]);
  const [statusFilter, setStatusFilter] = useState<"ALL" | TiffinStatus>("ALL");
  const [planFilter, setPlanFilter] = useState<"ALL" | TiffinPlanId>("ALL");
  const [foodFilter, setFoodFilter] = useState<"ALL" | TiffinFoodType>("ALL");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    const unsub = subscribeTiffinSubscriptions(setSubs, setErr);
    return () => unsub();
  }, []);

  const kpis = useMemo(() => {
    const activeSubs = subs.filter((s) => s.status === "ACTIVE");
    const activeCount = activeSubs.length;
    const monthlyRevenuePaise = activeSubs.reduce((sum, s) => sum + s.pricePerMonthPaise, 0);
    const totalCollectedPaise = subs
      .filter((s) => s.paid && s.status !== "CANCELLED")
      .reduce((sum, s) => sum + s.totalPaise, 0);
    const pendingCount = subs.filter((s) => s.status === "PENDING").length;
    return { activeCount, monthlyRevenuePaise, totalCollectedPaise, pendingCount };
  }, [subs]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return subs.filter((s) => {
      if (statusFilter !== "ALL" && s.status !== statusFilter) return false;
      if (planFilter !== "ALL" && s.planId !== planFilter) return false;
      if (foodFilter !== "ALL" && s.foodType !== foodFilter) return false;
      if (needle) {
        const hay = `${s.customerName} ${s.customerPhone} ${s.address} ${s.planName}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [subs, statusFilter, planFilter, foodFilter, search]);

  const selectedSub = useMemo(() => subs.find((s) => s.id === selectedId) || null, [subs, selectedId]);

  const quickAction = async (sub: TiffinSubscription, patch: Parameters<typeof updateTiffinSubscription>[1]) => {
    setErr("");
    try {
      await updateTiffinSubscription(sub.id, patch);
    } catch (e: any) {
      setErr(e?.message || "Failed to update tiffin subscription");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-xl font-bold text-zinc-900">Tiffin Service Subscriptions</h3>
        <p className="text-xs text-zinc-500">Live meal plans synced via `tiffin_subscriptions`</p>
      </div>

      {err && <div className="p-4 rounded-2xl bg-rose-50 text-rose-700 text-xs font-semibold">{err}</div>}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-600">Active Subscribers</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.activeCount}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Monthly Recurring Revenue</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{money(kpis.monthlyRevenuePaise)}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-600">Pending Activation</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.pendingCount}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Paid Plan Volume</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{money(kpis.totalCollectedPaise)}</p>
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
              placeholder="Search subscriber name, phone, address..."
              className="w-full pl-10 pr-4 py-2.5 bg-zinc-50 border border-black/10 rounded-xl text-xs outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
          <select
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value as "ALL" | TiffinPlanId)}
            className="bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2 text-xs font-semibold outline-none focus:ring-2 focus:ring-red-500"
          >
            <option value="ALL">All Plans</option>
            <option value="lunch">Lunch Only</option>
            <option value="dinner">Dinner Only</option>
            <option value="combo">Lunch + Dinner Combo</option>
          </select>
          <select
            value={foodFilter}
            onChange={(e) => setFoodFilter(e.target.value as "ALL" | TiffinFoodType)}
            className="bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2 text-xs font-semibold outline-none focus:ring-2 focus:ring-red-500"
          >
            <option value="ALL">All Food Types</option>
            <option value="Veg">Veg</option>
            <option value="Non-Veg">Non-Veg</option>
          </select>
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
          <UtensilsCrossed size={32} className="mx-auto text-zinc-300 mb-2" />
          <p className="text-sm font-semibold text-zinc-700">No tiffin subscriptions found.</p>
          <p className="text-xs text-zinc-400 mt-1">New meal plan signups from the Customer app show up here live.</p>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-black/5 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-black/5 text-[11px] font-bold uppercase tracking-wider text-zinc-400 bg-zinc-50/70">
                  <th className="py-3.5 px-5">Subscriber</th>
                  <th className="py-3.5 px-4">Plan & Type</th>
                  <th className="py-3.5 px-4">Start & Term</th>
                  <th className="py-3.5 px-4">Billing</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 text-xs">
                {filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-zinc-50/70 transition-colors">
                    <td className="py-4 px-5">
                      <p className="font-bold text-zinc-900">{s.customerName}</p>
                      {s.customerPhone && (
                        <a href={`tel:${s.customerPhone}`} className="text-zinc-500 hover:text-red-600 font-medium block mt-0.5">
                          {s.customerPhone}
                        </a>
                      )}
                      <p className="text-[11px] text-zinc-400 line-clamp-1 max-w-[220px] mt-0.5">{s.address || "—"}</p>
                    </td>
                    <td className="py-4 px-4">
                      <p className="font-semibold text-zinc-900">{s.planName}</p>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 text-[11px] font-bold mt-0.5",
                          s.foodType === "Veg" ? "text-emerald-700" : "text-rose-700"
                        )}
                      >
                        <span
                          className={cn(
                            "w-2 h-2 rounded-full",
                            s.foodType === "Veg" ? "bg-emerald-600" : "bg-rose-600"
                          )}
                        />
                        {s.foodType}
                      </span>
                    </td>
                    <td className="py-4 px-4">
                      <p className="font-semibold text-zinc-800">{s.startDate || "—"}</p>
                      <p className="text-zinc-500 mt-0.5 tabular-nums">
                        {s.months} {s.months === 1 ? "mo" : "mos"} · {money(s.pricePerMonthPaise)}/mo
                      </p>
                    </td>
                    <td className="py-4 px-4">
                      <p className="font-bold text-zinc-900 tabular-nums">{money(s.totalPaise)}</p>
                      <span className={cn("inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold", PAY_BADGE[s.paymentStatus])}>
                        {s.paymentStatus}
                      </span>
                    </td>
                    <td className="py-4 px-4">
                      <span className={cn("inline-block px-2.5 py-1 rounded-full text-[11px] font-bold capitalize", TIFFIN_BADGE[s.status])}>
                        {statusLabel(s.status)}
                      </span>
                    </td>
                    <td className="py-4 px-5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {canAct && !s.paid && (
                          <button
                            type="button"
                            onClick={() => quickAction(s, { paid: true, paymentStatus: "PAID" })}
                            className="px-2.5 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-bold"
                          >
                            Mark Paid
                          </button>
                        )}
                        {canAct && s.status === "PENDING" && (
                          <button
                            type="button"
                            onClick={() => quickAction(s, { status: "ACTIVE" })}
                            className="px-2.5 py-1.5 rounded-xl bg-sky-50 text-sky-700 hover:bg-sky-100 text-[11px] font-bold"
                          >
                            Activate
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedId(s.id)}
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

      {selectedSub && <TiffinModal sub={selectedSub} canAct={canAct} onClose={() => setSelectedId(null)} />}
    </div>
  );
}
