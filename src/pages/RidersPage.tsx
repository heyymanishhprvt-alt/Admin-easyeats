import React, { useEffect, useMemo, useState } from "react";
import { subscribeRiderIssues, subscribeRiders, type RawRiderDoc } from "../lib/firestoreStore";
import type { RiderIssueRow } from "../riderTypes";
import { cn } from "../utils";
import RiderApplications from "./riders/RiderApplications";
import RiderDetailModal from "./riders/RiderDetailModal";
import RiderFleet from "./riders/RiderFleet";
import RiderIssues from "./riders/RiderIssues";

type Tab = "fleet" | "applications" | "issues";

export default function RidersPage({ tick: _tick, role }: { tick: number; role?: string }) {
  const [tab, setTab] = useState<Tab>("fleet");
  const [openId, setOpenId] = useState<string | null>(null);
  const [riders, setRiders] = useState<RawRiderDoc[]>([]);
  const [issues, setIssues] = useState<RiderIssueRow[]>([]);
  const isOwner = role === "super_admin";

  useEffect(() => {
    const u1 = subscribeRiders(setRiders);
    const u2 = subscribeRiderIssues(setIssues);
    return () => {
      u1();
      u2();
    };
  }, []);

  const counts = useMemo(
    () => ({
      applications: riders.filter((r) => r.status === "pending").length,
      issues: issues.filter((i) => i.status === "open").length,
    }),
    [riders, issues]
  );

  const TABS: { id: Tab; label: string; badge: number }[] = [
    { id: "fleet", label: "Fleet & analytics", badge: 0 },
    { id: "applications", label: "Applications", badge: counts.applications },
    { id: "issues", label: "Reports", badge: counts.issues },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-xl font-bold text-zinc-900">Delivery Fleet</h3>
        <p className="text-xs text-zinc-500 mt-0.5">
          Approve riders, assign orders, monitor live GPS &amp; online availability, cash and payouts
        </p>
      </div>

      <div className="flex gap-1 border-b border-black/10">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "px-4 py-2.5 text-sm font-bold -mb-px border-b-2 flex items-center gap-2",
              tab === t.id ? "border-zinc-900 text-zinc-900" : "border-transparent text-zinc-400 hover:text-zinc-700"
            )}
          >
            {t.label}
            {t.badge > 0 && (
              <span className="min-w-5 h-5 px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center">
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === "fleet" && <RiderFleet isOwner={isOwner} onOpen={setOpenId} />}
      {tab === "applications" && <RiderApplications />}
      {tab === "issues" && <RiderIssues />}

      {openId && <RiderDetailModal riderId={openId} isOwner={isOwner} onClose={() => setOpenId(null)} />}
    </div>
  );
}
