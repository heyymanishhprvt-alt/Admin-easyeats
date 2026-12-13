import React, { useEffect, useMemo, useState } from "react";
import {
  Bell,
  Bike,
  Calendar,
  CheckCircle2,
  Clock,
  Phone,
  Search,
  Send,
  TrainFront,
  X,
} from "lucide-react";
import {
  sendTargetedUserNotification,
  subscribeRiders,
  subscribeTrainDeliveries,
  updateTrainDelivery,
  type RawRiderDoc,
} from "../lib/firestoreStore";
import type { TrainDelivery, TrainDeliveryStatus } from "../types";
import { cn, statusLabel, when } from "../utils";

const STATUS_OPTIONS: { value: "ALL" | TrainDeliveryStatus; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "CONFIRMED", label: "Confirmed" },
  { value: "PREPARING", label: "Preparing" },
  { value: "OUT_FOR_DELIVERY", label: "Out for delivery" },
  { value: "DELIVERED", label: "Delivered" },
  { value: "CANCELLED", label: "Cancelled" },
];

const TRAIN_BADGE: Record<TrainDeliveryStatus, string> = {
  PENDING: "bg-amber-50 text-amber-700 border border-amber-200/70",
  CONFIRMED: "bg-sky-50 text-sky-700 border border-sky-200/70",
  PREPARING: "bg-blue-50 text-blue-700 border border-blue-200/70",
  OUT_FOR_DELIVERY: "bg-purple-50 text-purple-700 border border-purple-200/70",
  DELIVERED: "bg-emerald-50 text-emerald-700 border border-emerald-200/70",
  CANCELLED: "bg-rose-50 text-rose-700 border border-rose-200/70",
};

function TrainDeliveryModal({
  delivery,
  riders,
  canAct,
  onClose,
}: {
  delivery: TrainDelivery;
  riders: RawRiderDoc[];
  canAct: boolean;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<TrainDeliveryStatus>(delivery.status);
  const [riderId, setRiderId] = useState<string>(delivery.riderId || "");
  const [adminNote, setAdminNote] = useState<string>(delivery.adminNote || "");
  const [notifTitle, setNotifTitle] = useState<string>(`Train Order Update (PNR ${delivery.pnr || delivery.id.slice(0, 6)})`);
  const [notifBody, setNotifBody] = useState<string>(
    `Your train delivery at ${delivery.stationName || "station"} (Coach ${delivery.coach || "-"}, Seat ${delivery.seat || "-"}) is now ${statusLabel(delivery.status).toLowerCase()}.`
  );
  const [busy, setBusy] = useState(false);
  const [notifBusy, setNotifBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    setStatus(delivery.status);
    setRiderId(delivery.riderId || "");
    setAdminNote(delivery.adminNote || "");
  }, [delivery.id, delivery.status, delivery.riderId, delivery.adminNote]);

  const approvedRiders = useMemo(
    () => riders.filter((r) => r.status === "approved" && !r.blocked),
    [riders]
  );

  const handleSaveChanges = async (nextStatus?: TrainDeliveryStatus) => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const chosenRider = approvedRiders.find((r) => r.id === riderId) || null;
      const targetStatus = nextStatus ?? status;
      await updateTrainDelivery(delivery.id, {
        status: targetStatus,
        adminNote,
        riderId: chosenRider ? chosenRider.id : null,
        riderName: chosenRider ? chosenRider.name : null,
        riderPhone: chosenRider ? chosenRider.phone : null,
      });
      setStatus(targetStatus);
      setMsg("Train delivery updated in real time.");
    } catch (e: any) {
      setErr(e?.message || "Failed to update train delivery");
    } finally {
      setBusy(false);
    }
  };

  const handleSendNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delivery.userId) return;
    setNotifBusy(true);
    setErr("");
    setMsg("");
    try {
      await sendTargetedUserNotification({
        userId: delivery.userId,
        phone: delivery.customerPhone || null,
        title: notifTitle,
        body: notifBody,
      });
      setMsg("Notification pushed to passenger.");
    } catch (e: any) {
      setErr(e?.message || "Could not send notification");
    } finally {
      setNotifBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-white rounded-3xl w-full max-w-xl max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-800">
                PNR: {delivery.pnr || "—"}
              </span>
              <span className={cn("px-2.5 py-1 rounded-full text-xs font-bold capitalize", TRAIN_BADGE[delivery.status])}>
                {statusLabel(delivery.status)}
              </span>
            </div>
            <h3 className="text-lg font-bold text-zinc-900 mt-1.5">{delivery.trainNumberOrName || "Train Booking"}</h3>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900">
            <X size={18} />
          </button>
        </div>

        {err && <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs font-semibold">{err}</div>}
        {msg && <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold">{msg}</div>}

        <div className="bg-zinc-50 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <p className="text-zinc-400 font-bold uppercase text-[10px]">Passenger</p>
            <p className="font-bold text-zinc-900 text-sm mt-0.5">{delivery.customerName}</p>
            {delivery.customerPhone && (
              <a
                href={`tel:${delivery.customerPhone}`}
                className="inline-flex items-center gap-1 text-red-600 font-semibold hover:underline mt-0.5"
              >
                <Phone size={12} /> {delivery.customerPhone}
              </a>
            )}
          </div>
          <div>
            <p className="text-zinc-400 font-bold uppercase text-[10px]">Station & Arrival</p>
            <p className="font-bold text-zinc-900 text-sm mt-0.5">{delivery.stationName || "—"}</p>
            <p className="text-zinc-600 mt-0.5">{delivery.arrival || "—"}</p>
          </div>
          <div>
            <p className="text-zinc-400 font-bold uppercase text-[10px]">Coach / Seat</p>
            <p className="font-bold text-zinc-900 text-sm mt-0.5">
              Coach {delivery.coach || "—"} · Seat {delivery.seat || "—"}
            </p>
          </div>
          <div>
            <p className="text-zinc-400 font-bold uppercase text-[10px]">Submitted</p>
            <p className="font-semibold text-zinc-700 mt-0.5">{when(delivery.createdAt)}</p>
          </div>
        </div>

        {canAct && (
          <>
            <div className="space-y-3 border-t border-black/5 pt-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold uppercase text-zinc-500 block mb-1.5">Order Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TrainDeliveryStatus)}
                    className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500"
                  >
                    {STATUS_OPTIONS.filter((s) => s.value !== "ALL").map((opt) => (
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
                  placeholder="Platform number, runner instructions, PNR remarks..."
                  className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500 resize-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSaveChanges()}
                  className="px-4 py-2.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50"
                >
                  {busy ? "Saving..." : "Save Changes"}
                </button>
                {delivery.status === "PENDING" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleSaveChanges("CONFIRMED")}
                    className="px-4 py-2.5 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 disabled:opacity-50"
                  >
                    Quick Confirm
                  </button>
                )}
                {delivery.status !== "DELIVERED" && delivery.status !== "CANCELLED" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleSaveChanges("DELIVERED")}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Mark Delivered
                  </button>
                )}
              </div>
            </div>

            <form onSubmit={handleSendNotification} className="space-y-3 border-t border-black/5 pt-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <Bell size={13} /> Push Customer Update
                </p>
                {!delivery.userId && (
                  <span className="text-[11px] font-semibold text-amber-600">Guest booking (no linked UID)</span>
                )}
              </div>
              <input
                required
                disabled={!delivery.userId || notifBusy}
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder="Notification title"
                className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2 text-xs outline-none focus:ring-2 focus:ring-red-500 disabled:opacity-50"
              />
              <div className="flex gap-2">
                <input
                  required
                  disabled={!delivery.userId || notifBusy}
                  value={notifBody}
                  onChange={(e) => setNotifBody(e.target.value)}
                  placeholder="Notification message"
                  className="flex-1 bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2 text-xs outline-none focus:ring-2 focus:ring-red-500 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!delivery.userId || notifBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-black disabled:opacity-40"
                >
                  <Send size={13} />
                  {notifBusy ? "Sending..." : "Notify"}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export default function TrainDeliveryPage({ canAct }: { canAct: boolean }) {
  const [deliveries, setDeliveries] = useState<TrainDelivery[]>([]);
  const [riders, setRiders] = useState<RawRiderDoc[]>([]);
  const [statusFilter, setStatusFilter] = useState<"ALL" | TrainDeliveryStatus>("ALL");
  const [dateFilter, setDateFilter] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    const u1 = subscribeTrainDeliveries(setDeliveries, setErr);
    const u2 = subscribeRiders(setRiders);
    return () => {
      u1();
      u2();
    };
  }, []);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return deliveries.filter((d) => {
      if (statusFilter !== "ALL" && d.status !== statusFilter) return false;
      if (dateFilter && !d.arrivalDate.includes(dateFilter) && !d.arrival.includes(dateFilter)) return false;
      if (needle) {
        const hay = `${d.pnr} ${d.customerPhone} ${d.trainNumberOrName} ${d.customerName} ${d.stationName}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [deliveries, statusFilter, dateFilter, search]);

  const kpis = useMemo(() => {
    const pending = deliveries.filter((d) => d.status === "PENDING").length;
    const active = deliveries.filter((d) => ["CONFIRMED", "PREPARING", "OUT_FOR_DELIVERY"].includes(d.status)).length;
    const delivered = deliveries.filter((d) => d.status === "DELIVERED").length;
    return { total: deliveries.length, pending, active, delivered };
  }, [deliveries]);

  const selectedDelivery = useMemo(
    () => deliveries.find((d) => d.id === selectedId) || null,
    [deliveries, selectedId]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold text-zinc-900">Train Delivery Bookings</h3>
          <p className="text-xs text-zinc-500">Live seat-side deliveries from `train_deliveries`</p>
        </div>
      </div>

      {err && <div className="p-4 rounded-2xl bg-rose-50 text-rose-700 text-xs font-semibold">{err}</div>}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Total Bookings</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.total}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-600">Pending Review</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.pending}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-sky-600">Active In Transit</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.active}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-600">Delivered</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.delivered}</p>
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
              placeholder="Search PNR, phone, train name/number, station..."
              className="w-full pl-10 pr-4 py-2.5 bg-zinc-50 border border-black/10 rounded-xl text-xs outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
          <div className="flex items-center gap-2">
            <Calendar size={15} className="text-zinc-400" />
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="bg-zinc-50 border border-black/10 rounded-xl px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-red-500"
            />
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter("")}
                className="px-3 py-2 rounded-xl bg-zinc-100 text-xs font-semibold text-zinc-600 hover:bg-zinc-200"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {STATUS_OPTIONS.map((opt) => (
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

      {/* Bookings List */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center text-zinc-500">
          <TrainFront size={32} className="mx-auto text-zinc-300 mb-2" />
          <p className="text-sm font-semibold text-zinc-700">No train deliveries match your filters.</p>
          <p className="text-xs text-zinc-400 mt-1">Bookings submitted in the Customer app appear here automatically.</p>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-black/5 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-black/5 text-[11px] font-bold uppercase tracking-wider text-zinc-400 bg-zinc-50/70">
                  <th className="py-3.5 px-5">Passenger & PNR</th>
                  <th className="py-3.5 px-4">Train & Station</th>
                  <th className="py-3.5 px-4">Arrival & Seat</th>
                  <th className="py-3.5 px-4">Rider</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-5 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 text-xs">
                {filtered.map((d) => (
                  <tr key={d.id} className="hover:bg-zinc-50/70 transition-colors">
                    <td className="py-4 px-5">
                      <p className="font-bold text-zinc-900">{d.customerName}</p>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-zinc-100 text-zinc-700">
                          PNR {d.pnr || "—"}
                        </span>
                        {d.customerPhone && (
                          <a href={`tel:${d.customerPhone}`} className="text-zinc-500 hover:text-red-600 font-medium">
                            {d.customerPhone}
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="py-4 px-4">
                      <p className="font-semibold text-zinc-900">{d.trainNumberOrName || "—"}</p>
                      <p className="text-zinc-500 mt-0.5">{d.stationName || "—"}</p>
                    </td>
                    <td className="py-4 px-4">
                      <p className="font-semibold text-zinc-800 flex items-center gap-1">
                        <Clock size={12} className="text-zinc-400" /> {d.arrival || "—"}
                      </p>
                      <p className="text-zinc-500 mt-0.5">
                        Coach {d.coach || "—"} · Seat {d.seat || "—"}
                      </p>
                    </td>
                    <td className="py-4 px-4">
                      {d.riderName ? (
                        <div className="flex items-center gap-1.5 font-semibold text-zinc-800">
                          <Bike size={13} className="text-emerald-600" />
                          <span>{d.riderName}</span>
                        </div>
                      ) : (
                        <span className="text-zinc-400">Unassigned</span>
                      )}
                    </td>
                    <td className="py-4 px-4">
                      <span className={cn("inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold capitalize", TRAIN_BADGE[d.status])}>
                        {d.status === "DELIVERED" && <CheckCircle2 size={11} />}
                        {statusLabel(d.status)}
                      </span>
                    </td>
                    <td className="py-4 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedId(d.id)}
                        className="px-3.5 py-1.5 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-red-600 transition-colors"
                      >
                        Manage
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {selectedDelivery && (
        <TrainDeliveryModal
          delivery={selectedDelivery}
          riders={riders}
          canAct={canAct}
          onClose={() => setSelectedId(null)}
        />
      )}
    </div>
  );
}
