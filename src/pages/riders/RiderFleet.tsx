import React, { useEffect, useMemo, useState } from "react";
import { Bike, MapPin, Settings2 } from "lucide-react";
import {
  computeFleetAnalytics,
  saveRiderSettings,
  subscribeOrderAssignments,
  subscribeOrders,
  subscribeRiderCashDeposits,
  subscribeRiderIssues,
  subscribeRiderPayouts,
  subscribeRiders,
  subscribeRiderSettings,
  type RawRiderDoc,
  type RiderLedgerEntry,
  type RiderSettingsDoc,
} from "../../lib/firestoreStore";
import type { AssignmentRow, RiderIssueRow } from "../../riderTypes";
import type { OrderDetail } from "../../types";
import { cn, money } from "../../utils";
import {
  ErrorBox,
  Pill,
  RANGES,
  Stat,
  btnGhost,
  btnPrimary,
  fmtMinutes,
  inputCls,
  rangeBounds,
  toPaise,
  toRupees,
  type RangeId,
} from "./shared";

export default function RiderFleet({ isOwner, onOpen }: { isOwner: boolean; onOpen: (id: string) => void }) {
  const [range, setRange] = useState<RangeId>("today");
  const [riders, setRiders] = useState<RawRiderDoc[]>([]);
  const [orders, setOrders] = useState<OrderDetail[]>([]);
  const [assignments, setAssignments] = useState<(AssignmentRow & { orderId: string })[]>([]);
  const [payouts, setPayouts] = useState<RiderLedgerEntry[]>([]);
  const [deposits, setDeposits] = useState<RiderLedgerEntry[]>([]);
  const [issues, setIssues] = useState<RiderIssueRow[]>([]);
  const [cfg, setCfg] = useState<RiderSettingsDoc>({ defaultPaise: 4000, offerSeconds: 60 });
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState("");
  const [editing, setEditing] = useState(false);
  const [rate, setRate] = useState("40");
  const [secs, setSecs] = useState("60");

  useEffect(() => {
    setErr("");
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
    const u7 = subscribeRiderSettings((c) => {
      setCfg(c);
      setRate(toRupees(c.defaultPaise));
      setSecs(String(c.offerSeconds));
    });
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

  const data = useMemo(() => {
    const { from, to } = rangeBounds(range);
    return computeFleetAnalytics(riders, orders, assignments, payouts, deposits, issues, cfg.defaultPaise, from, to);
  }, [riders, orders, assignments, payouts, deposits, issues, cfg.defaultPaise, range]);

  const saveCfg = async () => {
    try {
      await saveRiderSettings({
        defaultPaise: toPaise(rate),
        offerSeconds: parseInt(secs, 10) || 60,
      });
      setEditing(false);
      setErr("");
    } catch (e: any) {
      setErr(e?.message || "Could not save rider settings");
    }
  };

  const t = data.totals;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {RANGES.map((r) => (
            <button
              key={r.id}
              onClick={() => setRange(r.id)}
              className={cn(
                "px-3.5 py-2 rounded-xl text-xs font-bold",
                range === r.id ? "bg-zinc-900 text-white" : "bg-white border border-black/10 text-zinc-600"
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <button onClick={() => setEditing((v) => !v)} className={cn(btnGhost, "inline-flex items-center gap-1.5")}>
          <Settings2 size={14} /> Default {money(cfg.defaultPaise)} / delivery · offer {cfg.offerSeconds}s
        </button>
      </div>

      {editing && (
        <div className="bg-white rounded-3xl border border-black/5 p-5 space-y-3">
          <p className="text-xs text-zinc-500">
            The default amount is paid to a rider when no amount was set on the order or on the rider. Offers that a rider does not answer in time go back to you.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs font-semibold text-zinc-500">Default per delivery ₹</label>
            <input
              disabled={!isOwner}
              value={rate}
              onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ""))}
              className={cn(inputCls, "w-24")}
            />
            <label className="text-xs font-semibold text-zinc-500">Offer time (seconds)</label>
            <input
              disabled={!isOwner}
              value={secs}
              onChange={(e) => setSecs(e.target.value.replace(/\D/g, ""))}
              className={cn(inputCls, "w-20")}
            />
            {isOwner ? (
              <button onClick={saveCfg} className={btnPrimary}>
                Save
              </button>
            ) : (
              <span className="text-[11px] text-zinc-400">Only the Super Admin can change this.</span>
            )}
          </div>
        </div>
      )}

      <ErrorBox msg={err} />

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Stat label="Online now" value={`${t.online} / ${t.riders}`} tone={t.online ? "good" : undefined} />
        <Stat label="Delivered" value={t.delivered} sub={`${fmtMinutes(t.onlineMinutes)} online`} />
        <Stat label="Rider earnings" value={money(t.earnedPaise)} sub={`${money(t.collectionPaise)} order value`} />
        <Stat label="Cash with riders" value={money(t.cashInHandPaise)} tone={t.cashInHandPaise ? "warn" : undefined} />
        <Stat label="Payouts due" value={money(t.balanceDuePaise)} tone={t.balanceDuePaise ? "warn" : undefined} />
      </div>

      {!loaded ? (
        <div className="py-12 text-center text-sm text-zinc-400">Loading live riders...</div>
      ) : data.riders.length === 0 ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center text-zinc-500">
          <Bike size={34} className="mx-auto text-zinc-300 mb-2" />
          <p className="text-sm">No approved riders yet. New rider profiles appear automatically or in the Applications tab.</p>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-black/5 shadow-sm overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[860px]">
            <thead>
              <tr className="text-[11px] uppercase tracking-wider text-zinc-400 border-b border-black/5">
                <th className="px-5 py-3.5 font-semibold">Rider</th>
                <th className="px-3 py-3.5 font-semibold">Status &amp; GPS</th>
                <th className="px-3 py-3.5 font-semibold text-right">Delivered</th>
                <th className="px-3 py-3.5 font-semibold text-right">Accepted</th>
                <th className="px-3 py-3.5 font-semibold text-right">Rate</th>
                <th className="px-3 py-3.5 font-semibold text-right">Earned</th>
                <th className="px-3 py-3.5 font-semibold text-right">Cash held</th>
                <th className="px-3 py-3.5 font-semibold text-right">Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {data.riders.map((r) => (
                <tr key={r.id} onClick={() => onOpen(r.id)} className="cursor-pointer hover:bg-zinc-50">
                  <td className="px-5 py-3.5">
                    <p className="font-bold text-zinc-900">{r.name}</p>
                    <p className="text-[11px] text-zinc-500">
                      {r.phone}
                      {r.vehicle ? ` · ${r.vehicle}` : ""}
                    </p>
                  </td>
                  <td className="px-3 py-3.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Pill tone={r.blocked ? "red" : r.online ? "green" : "gray"}>
                        {r.blocked ? "Suspended" : r.online ? "Online" : "Offline"}
                      </Pill>
                      {r.active > 0 && <span className="text-[11px] font-semibold text-purple-700">{r.active} active</span>}
                      {r.lat != null && r.lng != null && (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lng}`}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline"
                        >
                          <MapPin size={11} /> Map
                        </a>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3.5 text-right tabular-nums font-semibold">{r.delivered}</td>
                  <td className="px-3 py-3.5 text-right tabular-nums text-zinc-600">
                    {r.offered ? `${r.accepted}/${r.offered}` : "—"}
                    {r.declined + r.expired > 0 && (
                      <span className="block text-[10px] text-zinc-400">
                        {r.declined} declined · {r.expired} missed
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3.5 text-right tabular-nums text-zinc-500">{money(r.ratePaise)}</td>
                  <td className="px-3 py-3.5 text-right tabular-nums font-semibold">{money(r.earnedPaise)}</td>
                  <td className={cn("px-3 py-3.5 text-right tabular-nums", r.cashInHandPaise > 0 && "text-amber-700 font-semibold")}>
                    {money(r.cashInHandPaise)}
                  </td>
                  <td className={cn("px-3 py-3.5 text-right tabular-nums", r.balanceDuePaise > 0 && "text-amber-700 font-semibold")}>
                    {money(r.balanceDuePaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
