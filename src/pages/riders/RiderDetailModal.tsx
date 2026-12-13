import React, { useEffect, useMemo, useState } from "react";
import { MapPin, Phone, X } from "lucide-react";
import {
  computeRiderDetail,
  recordRiderCashDeposit,
  recordRiderPayout,
  setRiderSuspended,
  subscribeOrderAssignments,
  subscribeOrders,
  subscribeRiderCashDeposits,
  subscribeRiderIssues,
  subscribeRiderPayouts,
  subscribeRiders,
  subscribeRiderSettings,
  updateRiderRate,
  type RawRiderDoc,
  type RiderLedgerEntry,
} from "../../lib/firestoreStore";
import type { AssignmentRow, RiderIssueRow } from "../../riderTypes";
import type { OrderDetail } from "../../types";
import { cn, money, when } from "../../utils";
import {
  ErrorBox,
  Pill,
  Stat,
  ago,
  btnDanger,
  btnGhost,
  btnGreen,
  btnPrimary,
  inputCls,
  rangeBounds,
  toPaise,
  toRupees,
} from "./shared";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">{title}</p>
      {children}
    </div>
  );
}

const ASSIGN_TONE: Record<string, "green" | "gray" | "red" | "amber" | "blue"> = {
  offered: "amber",
  accepted: "blue",
  completed: "green",
  declined: "red",
  expired: "gray",
  cancelled: "gray",
};

export default function RiderDetailModal({
  riderId,
  isOwner,
  onClose,
}: {
  riderId: string;
  isOwner: boolean;
  onClose: () => void;
}) {
  const [riders, setRiders] = useState<RawRiderDoc[]>([]);
  const [orders, setOrders] = useState<OrderDetail[]>([]);
  const [assignments, setAssignments] = useState<(AssignmentRow & { orderId: string })[]>([]);
  const [payouts, setPayouts] = useState<RiderLedgerEntry[]>([]);
  const [deposits, setDeposits] = useState<RiderLedgerEntry[]>([]);
  const [issues, setIssues] = useState<RiderIssueRow[]>([]);
  const [defaultRate, setDefaultRate] = useState(4000);
  const [loaded, setLoaded] = useState(false);

  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [payout, setPayout] = useState("");
  const [payNote, setPayNote] = useState("");
  const [deposit, setDeposit] = useState("");
  const [depNote, setDepNote] = useState("");
  const [rate, setRate] = useState("");
  const [confirmSuspend, setConfirmSuspend] = useState(false);

  useEffect(() => {
    const u1 = subscribeRiders(
      (list) => {
        setRiders(list);
        setLoaded(true);
      },
      (msg) => {
        setErr(msg);
        setLoaded(true);
      }
    );
    const u2 = subscribeOrders(setOrders);
    const u3 = subscribeOrderAssignments(setAssignments);
    const u4 = subscribeRiderPayouts(setPayouts);
    const u5 = subscribeRiderCashDeposits(setDeposits);
    const u6 = subscribeRiderIssues(setIssues);
    const u7 = subscribeRiderSettings((cfg) => setDefaultRate(cfg.defaultPaise));
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
      u6();
      u7();
    };
  }, []);

  const d = useMemo(() => {
    const rider = riders.find((r) => r.id === riderId);
    if (!rider) return null;
    const { from, to } = rangeBounds("30d");
    return computeRiderDetail(rider, orders, assignments, payouts, deposits, issues, defaultRate, from, to);
  }, [riders, riderId, orders, assignments, payouts, deposits, issues, defaultRate]);

  useEffect(() => {
    if (d) setRate(toRupees(d.rider.ratePaise));
  }, [d?.rider.ratePaise]);

  const act = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      after?.();
    } catch (e: any) {
      setErr(e?.message || "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const maxDel = Math.max(1, ...(d?.series.map((s) => s.delivered) || [1]));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-white rounded-3xl w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-2xl p-6 space-y-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-zinc-900">{d ? d.rider.name : "Rider"}</h3>
          <button onClick={onClose} className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900">
            <X size={18} />
          </button>
        </div>
        <ErrorBox msg={err} />
        {!loaded || !d ? (
          <div className="py-10 text-center text-sm text-zinc-400">
            {loaded ? "Rider not found." : "Loading live rider profile..."}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={d.rider.blocked ? "red" : d.rider.online ? "green" : "gray"}>
                {d.rider.blocked ? "Suspended" : d.rider.online ? "Online" : "Offline"}
              </Pill>
              {d.rider.phone && d.rider.phone !== "—" ? (
                <a
                  href={`tel:${d.rider.phone}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-100 text-xs font-semibold text-zinc-700 hover:text-red-600"
                >
                  <Phone size={11} /> {d.rider.phone}
                </a>
              ) : null}
              {d.rider.email && <span className="text-xs text-zinc-500">{d.rider.email}</span>}
              {d.rider.lat != null && d.rider.lng != null && (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${d.rider.lat},${d.rider.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-semibold hover:bg-blue-100"
                >
                  <MapPin size={11} /> Live GPS ({d.rider.lat.toFixed(4)}, {d.rider.lng.toFixed(4)})
                </a>
              )}
              <span className="text-xs text-zinc-400">· last seen {ago(d.rider.lastSeenAt)}</span>
              <span className="text-xs text-zinc-400">· joined {when(d.rider.joinedAt)}</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Stat label="Delivered (30 days)" value={d.range.delivered} />
              <Stat label="Earned (30 days)" value={money(d.range.earnedPaise)} />
              <Stat label="COD (30 days)" value={money(d.range.codCollectedPaise)} />
              <Stat label="Rate / Delivery" value={money(d.rider.ratePaise)} />
              <Stat label="Total earned" value={money(d.balances.earnedPaise)} />
              <Stat label="Paid out" value={money(d.balances.paidPaise)} />
              <Stat label="Payout due" value={money(d.balances.balanceDuePaise)} tone={d.balances.balanceDuePaise ? "warn" : undefined} />
              <Stat label="Cash held" value={money(d.balances.cashInHandPaise)} tone={d.balances.cashInHandPaise ? "warn" : undefined} />
            </div>

            <Section title="Last 30 days">
              {d.series.length === 0 ? (
                <p className="text-xs text-zinc-400">No deliveries in the last 30 days.</p>
              ) : (
                <div className="overflow-x-auto">
                  <div className="flex items-end gap-1.5 h-28 min-w-max pb-1">
                    {d.series.map((s) => (
                      <div
                        key={s.day}
                        className="flex flex-col items-center gap-1 w-9"
                        title={`${s.day}: ${s.delivered} delivered, ${money(s.earnedPaise)}`}
                      >
                        <div className="flex items-end gap-0.5 h-20">
                          <div
                            className="w-4 rounded-t bg-emerald-500"
                            style={{ height: `${(s.delivered / maxDel) * 100}%`, minHeight: s.delivered ? 3 : 0 }}
                          />
                        </div>
                        <span className="text-[9px] text-zinc-400">{s.day.slice(5)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Section>

            <Section title="Profile">
              <div className="bg-zinc-50 rounded-2xl p-4 text-xs text-zinc-600 space-y-1">
                <p>
                  Vehicle:{" "}
                  <b className="text-zinc-900">
                    {[d.rider.vehicle.type, d.rider.vehicle.model, d.rider.vehicle.number].filter(Boolean).join(" · ") || "—"}
                  </b>
                </p>
                <p>
                  Licence: <b className="text-zinc-900">{d.rider.vehicle.license || "—"}</b> · City:{" "}
                  <b className="text-zinc-900">{d.rider.city || "—"}</b>
                </p>
                <p>
                  Zones: <b className="text-zinc-900">{d.rider.zones.join(", ") || "—"}</b>
                </p>
              </div>
            </Section>

            <Section title="Pay rate">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-zinc-500">Per delivery ₹</span>
                <input value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ""))} className={cn(inputCls, "w-24")} />
                <button disabled={busy} onClick={() => act(() => updateRiderRate(riderId, toPaise(rate)))} className={btnGhost}>
                  Save rate
                </button>
                <span className="text-[11px] text-zinc-400">Used when an order is assigned without its own amount.</span>
              </div>
            </Section>

            <Section title="Money">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-zinc-50 rounded-2xl p-4 space-y-2">
                  <p className="text-xs font-bold text-zinc-800">Cash received from rider</p>
                  <p className="text-[11px] text-zinc-500">Rider is holding {money(d.balances.cashInHandPaise)} from cash orders.</p>
                  <div className="flex gap-2">
                    <input
                      value={deposit}
                      onChange={(e) => setDeposit(e.target.value.replace(/[^0-9.]/g, ""))}
                      placeholder="₹ amount"
                      className={inputCls}
                      inputMode="decimal"
                    />
                    <button
                      disabled={busy || !deposit}
                      onClick={() =>
                        act(
                          () => recordRiderCashDeposit(riderId, toPaise(deposit), depNote),
                          () => {
                            setDeposit("");
                            setDepNote("");
                          }
                        )
                      }
                      className={btnGreen}
                    >
                      Record
                    </button>
                  </div>
                  <input value={depNote} onChange={(e) => setDepNote(e.target.value)} placeholder="Note (optional)" className={inputCls} />
                </div>
                <div className="bg-zinc-50 rounded-2xl p-4 space-y-2">
                  <p className="text-xs font-bold text-zinc-800">Pay the rider</p>
                  <p className="text-[11px] text-zinc-500">Balance due {money(d.balances.balanceDuePaise)}.</p>
                  {isOwner ? (
                    <>
                      <div className="flex gap-2">
                        <input
                          value={payout}
                          onChange={(e) => setPayout(e.target.value.replace(/[^0-9.]/g, ""))}
                          placeholder="₹ amount"
                          className={inputCls}
                          inputMode="decimal"
                        />
                        <button
                          disabled={busy || !payout}
                          onClick={() =>
                            act(
                              () => recordRiderPayout(riderId, toPaise(payout), payNote),
                              () => {
                                setPayout("");
                                setPayNote("");
                              }
                            )
                          }
                          className={btnPrimary}
                        >
                          Record payout
                        </button>
                      </div>
                      <input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="Note, e.g. UPI reference" className={inputCls} />
                    </>
                  ) : (
                    <p className="text-[11px] text-zinc-400">Only the Super Admin can record payouts.</p>
                  )}
                </div>
              </div>
            </Section>

            <Section title="Payout details">
              {d.paymentMethods.length === 0 ? (
                <p className="text-xs text-zinc-400">The rider has not added a UPI ID or bank account.</p>
              ) : (
                <div className="space-y-1.5">
                  {d.paymentMethods.map((m) => (
                    <p key={m.id} className="text-xs text-zinc-700 bg-zinc-50 rounded-xl px-3 py-2">
                      <b>{m.type}</b> · {m.value}
                      {m.ifsc ? ` · ${m.ifsc}` : ""}
                      {m.holder ? ` · ${m.holder}` : ""}
                    </p>
                  ))}
                </div>
              )}
            </Section>

            <Section title="Recent deliveries">
              {d.recentDeliveries.length === 0 ? (
                <p className="text-xs text-zinc-400">No deliveries yet.</p>
              ) : (
                <div className="divide-y divide-black/5 border border-black/5 rounded-2xl overflow-hidden text-xs">
                  {d.recentDeliveries.map((x) => (
                    <div key={x.orderId} className="flex items-center justify-between px-4 py-2.5 bg-white gap-3">
                      <span className="font-semibold text-zinc-800">
                        #{x.shortId} <span className="font-normal text-zinc-400">· {when(x.deliveredAt)}</span>
                      </span>
                      <span className="text-zinc-500 whitespace-nowrap">
                        {x.paymentType} {money(x.totalPaise)} · earned <b className="text-zinc-900">{money(x.earningPaise)}</b>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <Section title="Order offers">
              {d.assignments.length === 0 ? (
                <p className="text-xs text-zinc-400">No orders have been assigned yet.</p>
              ) : (
                <div className="divide-y divide-black/5 border border-black/5 rounded-2xl overflow-hidden text-xs">
                  {d.assignments.map((a, i) => (
                    <div key={`${a.orderId}-${i}`} className="flex items-center justify-between px-4 py-2.5 bg-white gap-3">
                      <span className="font-semibold text-zinc-800">
                        #{a.shortId} <span className="font-normal text-zinc-400">· {when(a.offeredAt)}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {a.declineReason && <span className="text-zinc-400 truncate max-w-[10rem]">"{a.declineReason}"</span>}
                        <span className="text-zinc-500">{money(a.riderAmountPaise)}</span>
                        <Pill tone={ASSIGN_TONE[a.status] || "gray"}>{a.status}</Pill>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Section title="Payouts">
                {d.payouts.length === 0 ? (
                  <p className="text-xs text-zinc-400">None yet.</p>
                ) : (
                  d.payouts.map((p) => (
                    <p key={p.id} className="text-xs text-zinc-600">
                      {when(p.at)} · <b className="text-zinc-900">{money(p.amountPaise)}</b>
                      {p.note ? ` · ${p.note}` : ""}
                    </p>
                  ))
                )}
              </Section>
              <Section title="Cash received">
                {d.deposits.length === 0 ? (
                  <p className="text-xs text-zinc-400">None yet.</p>
                ) : (
                  d.deposits.map((p) => (
                    <p key={p.id} className="text-xs text-zinc-600">
                      {when(p.at)} · <b className="text-zinc-900">{money(p.amountPaise)}</b>
                      {p.note ? ` · ${p.note}` : ""}
                    </p>
                  ))
                )}
              </Section>
            </div>

            {d.issues.length > 0 && (
              <Section title="Reports from this rider">
                {d.issues.map((x) => (
                  <div key={x.id} className="bg-zinc-50 rounded-xl px-3 py-2 text-xs text-zinc-700">
                    <p>
                      <b>{x.category}</b> · {when(x.createdAt)} · <Pill tone={x.status === "open" ? "amber" : "green"}>{x.status}</Pill>
                    </p>
                    <p className="mt-1 whitespace-pre-wrap">{x.description}</p>
                  </div>
                ))}
              </Section>
            )}

            <div className="pt-2 border-t border-black/5 flex flex-wrap items-center gap-2">
              {d.rider.blocked ? (
                <button disabled={busy} onClick={() => act(() => setRiderSuspended(riderId, false))} className={btnGreen}>
                  Reinstate rider
                </button>
              ) : confirmSuspend ? (
                <>
                  <span className="text-xs text-rose-700 font-semibold">
                    Suspend {d.rider.name}? They will be taken offline immediately.
                  </span>
                  <button
                    disabled={busy}
                    onClick={() => act(() => setRiderSuspended(riderId, true), () => setConfirmSuspend(false))}
                    className={btnDanger}
                  >
                    Confirm suspend
                  </button>
                  <button disabled={busy} onClick={() => setConfirmSuspend(false)} className={btnGhost}>
                    Cancel
                  </button>
                </>
              ) : (
                <button disabled={busy} onClick={() => setConfirmSuspend(true)} className={btnDanger}>
                  Suspend rider
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
