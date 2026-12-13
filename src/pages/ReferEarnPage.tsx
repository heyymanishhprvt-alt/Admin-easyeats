import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Gift,
  Link2,
  Save,
  Search,
  XCircle,
} from "lucide-react";
import referEarnBadge from "../assets/images/refer_earn_badge_1796466927406.jpg";
import {
  approveAndCreditReferral,
  matchAllUnmatchedReferrals,
  matchReferralReferrer,
  rejectAndCancelReferral,
  saveReferralSettings,
  subscribeReferrals,
  subscribeReferralSettings,
} from "../lib/firestoreStore";
import type { ReferralRecord, ReferralSettings, ReferralStatus } from "../types";
import { cn, money, statusLabel, when } from "../utils";

const REF_STATUS_FILTERS: { value: "ALL" | ReferralStatus; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "LINKED_PENDING_ORDER", label: "Pending Order" },
  { value: "ORDER_IN_PROGRESS", label: "Order In Progress" },
  { value: "CREDITED", label: "Credited" },
  { value: "CANCELLED", label: "Cancelled" },
];

const REF_BADGE: Record<ReferralStatus, string> = {
  LINKED_PENDING_ORDER: "bg-amber-50 text-amber-700 border border-amber-200/70",
  ORDER_IN_PROGRESS: "bg-sky-50 text-sky-700 border border-sky-200/70",
  CREDITED: "bg-emerald-50 text-emerald-700 border border-emerald-200/70",
  CANCELLED: "bg-rose-50 text-rose-700 border border-rose-200/70",
};

export default function ReferEarnPage({ canManage }: { canManage: boolean }) {
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [cfg, setCfg] = useState<ReferralSettings>({
    active: true,
    rewardPaise: 7500,
    minFirstOrderPaise: 19900,
    maxReferralsPerUser: 25,
  });
  const [draftRewardRs, setDraftRewardRs] = useState("75");
  const [draftMinOrderRs, setDraftMinOrderRs] = useState("199");
  const [draftMaxPerUser, setDraftMaxPerUser] = useState("25");
  const [draftActive, setDraftActive] = useState(true);

  const [statusFilter, setStatusFilter] = useState<"ALL" | ReferralStatus>("ALL");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cfgBusy, setCfgBusy] = useState(false);
  const [matchAllBusy, setMatchAllBusy] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const u1 = subscribeReferrals(setReferrals, setErr);
    const u2 = subscribeReferralSettings((live) => {
      setCfg(live);
      setDraftActive(live.active);
      setDraftRewardRs(String(Math.round(live.rewardPaise / 100)));
      setDraftMinOrderRs(String(Math.round(live.minFirstOrderPaise / 100)));
      setDraftMaxPerUser(String(live.maxReferralsPerUser));
    }, setErr);
    return () => {
      u1();
      u2();
    };
  }, []);

  const kpis = useMemo(() => {
    const pending = referrals.filter(
      (r) => r.status === "LINKED_PENDING_ORDER" || r.status === "ORDER_IN_PROGRESS"
    ).length;
    const creditedRows = referrals.filter((r) => r.status === "CREDITED");
    const totalCreditedPaise = creditedRows.reduce((sum, r) => sum + r.rewardPaise * 2, 0);
    const unmatchedCount = referrals.filter((r) => !r.referrerUserId && r.status !== "CANCELLED").length;
    return {
      total: referrals.length,
      pending,
      credited: creditedRows.length,
      totalCreditedPaise,
      unmatchedCount,
    };
  }, [referrals]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return referrals.filter((r) => {
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (needle) {
        const hay = `${r.referralCode} ${r.referrerName} ${r.referredUserName} ${r.referredPhoneMasked} ${r.qualifyingOrderNumber || ""} ${r.qualifyingOrderId || ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [referrals, statusFilter, search]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setCfgBusy(true);
    setErr("");
    setNotice("");
    try {
      await saveReferralSettings({
        active: draftActive,
        rewardPaise: Math.max(0, Math.round(Number(draftRewardRs || 0) * 100)),
        minFirstOrderPaise: Math.max(0, Math.round(Number(draftMinOrderRs || 0) * 100)),
        maxReferralsPerUser: Math.max(1, Math.round(Number(draftMaxPerUser || 25))),
      });
      setNotice("Referral program settings saved live to `settings/referral`.");
    } catch (e: any) {
      setErr(e?.message || "Failed to save referral settings");
    } finally {
      setCfgBusy(false);
    }
  };

  const handleMatchOne = async (r: ReferralRecord) => {
    setBusyId(r.id);
    setErr("");
    setNotice("");
    try {
      const matched = await matchReferralReferrer(r.id, r.referralCode);
      setNotice(`Matched code ${r.referralCode} to ${matched.referrerName}.`);
    } catch (e: any) {
      setErr(e?.message || "Could not match referrer");
    } finally {
      setBusyId(null);
    }
  };

  const handleMatchAll = async () => {
    setMatchAllBusy(true);
    setErr("");
    setNotice("");
    try {
      const count = await matchAllUnmatchedReferrals(referrals);
      setNotice(count > 0 ? `Matched ${count} referral(s) to registered referrers.` : "No unmatched codes matched existing users.");
    } catch (e: any) {
      setErr(e?.message || "Batch matching failed");
    } finally {
      setMatchAllBusy(false);
    }
  };

  const handleApproveCredit = async (r: ReferralRecord) => {
    setBusyId(r.id);
    setErr("");
    setNotice("");
    try {
      await approveAndCreditReferral(r);
      setNotice(
        `Credited ${money(r.rewardPaise)} each to ${r.referrerName || "Referrer"} & ${r.referredUserName}, and pushed wallet notifications.`
      );
    } catch (e: any) {
      setErr(e?.message || "Could not credit referral reward");
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectCancel = async (r: ReferralRecord) => {
    setBusyId(r.id);
    setErr("");
    setNotice("");
    try {
      await rejectAndCancelReferral(r);
      setNotice(`Referral ${r.referralCode} marked CANCELLED.`);
    } catch (e: any) {
      setErr(e?.message || "Could not cancel referral");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-bold text-zinc-900">Refer &amp; Earn Program</h3>
          <p className="text-xs text-zinc-500">Live configuration in `settings/referral` &amp; attribution payouts in `referrals`</p>
        </div>
        {kpis.unmatchedCount > 0 && canManage && (
          <button
            type="button"
            disabled={matchAllBusy}
            onClick={handleMatchAll}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-amber-500 text-white text-xs font-bold hover:bg-amber-600 disabled:opacity-50"
          >
            <Link2 size={14} />
            {matchAllBusy ? "Matching..." : `Match ${kpis.unmatchedCount} Unmatched`}
          </button>
        )}
      </div>

      {err && <div className="p-4 rounded-2xl bg-rose-50 text-rose-700 text-xs font-semibold">{err}</div>}
      {notice && <div className="p-4 rounded-2xl bg-emerald-50 text-emerald-700 text-xs font-semibold">{notice}</div>}

      {/* Program Configuration Card */}
      <form onSubmit={handleSaveSettings} className="bg-white p-6 rounded-3xl border border-black/5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-red-50 flex items-center justify-center overflow-hidden shrink-0">
              <img
                src={referEarnBadge}
                alt="Refer and Earn"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div>
              <h4 className="font-bold text-sm text-zinc-900">Live Program Configuration</h4>
              <p className="text-xs text-zinc-500">
                Customer app reads `active` ({cfg.active ? "ON" : "OFF"}) and `rewardPaise` ({money(cfg.rewardPaise)}) live
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              disabled={!canManage}
              checked={draftActive}
              onChange={(e) => setDraftActive(e.target.checked)}
              className="w-4 h-4 accent-red-600"
            />
            <span className="text-xs font-bold text-zinc-800">Program Active</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
          <div>
            <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Reward Per Side (₹)</label>
            <input
              type="number"
              min={1}
              step="1"
              required
              disabled={!canManage}
              value={draftRewardRs}
              onChange={(e) => setDraftRewardRs(e.target.value)}
              className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500 tabular-nums"
            />
          </div>
          <div>
            <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Min First Order (₹)</label>
            <input
              type="number"
              min={0}
              step="1"
              required
              disabled={!canManage}
              value={draftMinOrderRs}
              onChange={(e) => setDraftMinOrderRs(e.target.value)}
              className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500 tabular-nums"
            />
          </div>
          <div>
            <label className="text-xs font-bold uppercase text-zinc-500 block mb-1">Max Referrals / User</label>
            <input
              type="number"
              min={1}
              step="1"
              required
              disabled={!canManage}
              value={draftMaxPerUser}
              onChange={(e) => setDraftMaxPerUser(e.target.value)}
              className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-red-500 tabular-nums"
            />
          </div>
          {canManage && (
            <button
              type="submit"
              disabled={cfgBusy}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-black disabled:opacity-50"
            >
              <Save size={14} />
              {cfgBusy ? "Saving..." : "Save Config"}
            </button>
          )}
        </div>
      </form>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Total Referrals</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.total}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-amber-600">Awaiting Approval</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.pending}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-600">Credited Referrals</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{kpis.credited}</p>
        </div>
        <div className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">Wallet Rewards Issued</p>
          <p className="text-2xl font-black text-zinc-900 mt-1 tabular-nums">{money(kpis.totalCreditedPaise)}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 rounded-3xl border border-black/5 shadow-sm space-y-3">
        <div className="relative">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search referral code, referrer, referred friend, qualifying order..."
            className="w-full pl-10 pr-4 py-2.5 bg-zinc-50 border border-black/10 rounded-xl text-xs outline-none focus:ring-2 focus:ring-red-500"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {REF_STATUS_FILTERS.map((opt) => (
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

      {/* Referrals Table */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center text-zinc-500">
          <Gift size={32} className="mx-auto text-zinc-300 mb-2" />
          <p className="text-sm font-semibold text-zinc-700">No referral records match your filters.</p>
          <p className="text-xs text-zinc-400 mt-1">Referrals created when customers apply invite codes appear here.</p>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-black/5 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-black/5 text-[11px] font-bold uppercase tracking-wider text-zinc-400 bg-zinc-50/70">
                  <th className="py-3.5 px-5">Code &amp; Date</th>
                  <th className="py-3.5 px-4">Referrer</th>
                  <th className="py-3.5 px-4">Referred Customer</th>
                  <th className="py-3.5 px-4">Qualifying Order</th>
                  <th className="py-3.5 px-4">Reward</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 text-xs">
                {filtered.map((r) => {
                  const isBusy = busyId === r.id;
                  const canAction =
                    canManage &&
                    (r.status === "LINKED_PENDING_ORDER" || r.status === "ORDER_IN_PROGRESS");
                  return (
                    <tr key={r.id} className="hover:bg-zinc-50/70 transition-colors">
                      <td className="py-4 px-5">
                        <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-900">
                          {r.referralCode || "—"}
                        </span>
                        <p className="text-[11px] text-zinc-400 mt-1">{when(r.createdAt)}</p>
                      </td>
                      <td className="py-4 px-4">
                        {r.referrerUserId ? (
                          <div>
                            <p className="font-bold text-zinc-900">{r.referrerName || "Matched User"}</p>
                            <p className="text-[11px] text-zinc-400 font-mono">{r.referrerUserId.slice(0, 10)}…</p>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                              <AlertCircle size={12} /> Unmatched referrer
                            </span>
                            {canManage && r.referralCode && (
                              <div>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleMatchOne(r)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 hover:bg-amber-100 text-[11px] font-bold"
                                >
                                  <Link2 size={11} /> Match Referrer
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-4 px-4">
                        <p className="font-bold text-zinc-900">{r.referredUserName}</p>
                        <p className="text-[11px] text-zinc-500 mt-0.5">{r.referredPhoneMasked || r.referredUserId.slice(0, 10)}</p>
                      </td>
                      <td className="py-4 px-4">
                        {r.qualifyingOrderNumber || r.qualifyingOrderId ? (
                          <span className="font-mono font-semibold text-zinc-800">
                            #{r.qualifyingOrderNumber || r.qualifyingOrderId?.slice(0, 8)}
                          </span>
                        ) : (
                          <span className="text-zinc-400">Pending first order</span>
                        )}
                      </td>
                      <td className="py-4 px-4">
                        <p className="font-bold text-zinc-900 tabular-nums">{money(r.rewardPaise)}</p>
                        <p className="text-[10px] text-zinc-400">each side</p>
                      </td>
                      <td className="py-4 px-4">
                        <span className={cn("inline-block px-2.5 py-1 rounded-full text-[11px] font-bold capitalize", REF_BADGE[r.status])}>
                          {statusLabel(r.status)}
                        </span>
                        {r.creditedAt && (
                          <p className="text-[10px] text-emerald-700 mt-1">Credited {when(r.creditedAt)}</p>
                        )}
                      </td>
                      <td className="py-4 px-5 text-right">
                        {canAction ? (
                          <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApproveCredit(r)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 text-[11px] font-bold disabled:opacity-50"
                            >
                              <CheckCircle2 size={12} />
                              {isBusy ? "Processing..." : "Approve & Credit"}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRejectCancel(r)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 text-[11px] font-bold disabled:opacity-50"
                            >
                              <XCircle size={12} /> Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-zinc-400 text-[11px]">
                            {r.status === "CREDITED" ? "Settled" : r.status === "CANCELLED" ? "Closed" : "View only"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
