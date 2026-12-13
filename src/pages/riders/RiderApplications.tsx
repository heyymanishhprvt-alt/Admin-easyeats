import React, { useEffect, useMemo, useState } from "react";
import { Bike, Check, X } from "lucide-react";
import {
  approveRiderApplication,
  computeRiderApplications,
  rejectRiderApplication,
  subscribeRiders,
  type RawRiderDoc,
} from "../../lib/firestoreStore";
import { cn, when } from "../../utils";
import { ErrorBox, Pill, btnDanger, btnGhost, btnGreen, inputCls, toPaise } from "./shared";

type Filter = "pending" | "rejected" | "approved";

export default function RiderApplications() {
  const [filter, setFilter] = useState<Filter>("pending");
  const [riders, setRiders] = useState<RawRiderDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busyId, setBusyId] = useState("");
  const [rate, setRate] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<Record<string, string>>({});
  const [rejecting, setRejecting] = useState("");

  useEffect(() => {
    setLoading(true);
    setErr("");
    const unsub = subscribeRiders(
      (list) => {
        setRiders(list);
        setLoading(false);
      },
      (msg) => {
        setErr(msg);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const rows = useMemo(
    () => computeRiderApplications(riders).filter((a) => a.status === filter),
    [riders, filter]
  );

  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusyId(id);
    setErr("");
    try {
      await fn();
      setRejecting("");
    } catch (e: any) {
      setErr(e?.message || "Action failed");
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {(["pending", "rejected", "approved"] as Filter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cn(
              "px-3.5 py-2 rounded-xl text-xs font-bold capitalize",
              filter === f ? "bg-zinc-900 text-white" : "bg-white border border-black/10 text-zinc-600"
            )}
          >
            {f}
          </button>
        ))}
      </div>
      <ErrorBox msg={err} />
      {loading ? (
        <div className="py-12 text-center text-sm text-zinc-400">Loading applications...</div>
      ) : rows.length === 0 ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center text-zinc-500">
          <Bike size={34} className="mx-auto text-zinc-300 mb-2" />
          <p className="text-sm">No {filter} applications.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {rows.map((a) => (
            <div key={a.id} className="bg-white p-6 rounded-3xl border border-black/5 shadow-sm space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="font-bold text-zinc-900">{a.name}</h4>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {a.phone}
                    {a.email ? ` · ${a.email}` : ""}
                  </p>
                </div>
                <Pill tone={a.status === "approved" ? "green" : a.status === "rejected" ? "red" : "amber"}>
                  {a.status === "pending" ? "Pending approval" : a.status}
                </Pill>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-zinc-50 rounded-2xl p-3">
                  <p className="text-zinc-500 font-medium">Vehicle</p>
                  <p className="font-bold text-zinc-900 mt-0.5">
                    {[a.vehicle.type, a.vehicle.model].filter(Boolean).join(" ") || "—"}
                  </p>
                  <p className="text-zinc-500">{a.vehicle.number || "No number given"}</p>
                </div>
                <div className="bg-zinc-50 rounded-2xl p-3">
                  <p className="text-zinc-500 font-medium">Licence</p>
                  <p className="font-bold text-zinc-900 mt-0.5">{a.vehicle.license || "—"}</p>
                  <p className="text-zinc-500">{a.city || "City not given"}</p>
                </div>
              </div>
              {a.zones.length > 0 && (
                <p className="text-xs text-zinc-500">
                  Zones: <span className="font-semibold text-zinc-800">{a.zones.join(", ")}</span>
                </p>
              )}
              <p className="text-[11px] text-zinc-400">Applied {when(a.appliedAt)}</p>
              {a.status === "rejected" && a.rejectReason && (
                <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-xl font-medium">
                  Reason: {a.rejectReason}
                </p>
              )}

              {a.status !== "approved" && (
                <div className="space-y-3 pt-2 border-t border-black/5">
                  {rejecting === a.id ? (
                    <div className="space-y-2">
                      <input
                        value={reason[a.id] || ""}
                        onChange={(e) => setReason({ ...reason, [a.id]: e.target.value })}
                        placeholder="Reason shown to the rider"
                        className={inputCls}
                      />
                      <div className="flex gap-2">
                        <button
                          disabled={busyId === a.id || (reason[a.id] || "").trim().length < 3}
                          onClick={() => run(a.id, () => rejectRiderApplication(a.id, reason[a.id] || ""))}
                          className={btnDanger}
                        >
                          Confirm reject
                        </button>
                        <button onClick={() => setRejecting("")} className={btnGhost}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-zinc-500">Per delivery ₹</span>
                      <input
                        value={rate[a.id] || ""}
                        onChange={(e) => setRate({ ...rate, [a.id]: e.target.value.replace(/[^0-9.]/g, "") })}
                        inputMode="decimal"
                        placeholder="default"
                        className={cn(inputCls, "w-24")}
                      />
                      <button
                        disabled={busyId === a.id}
                        onClick={() =>
                          run(a.id, () =>
                            approveRiderApplication(a.id, rate[a.id] ? toPaise(rate[a.id]) : undefined)
                          )
                        }
                        className={cn(btnGreen, "inline-flex items-center gap-1.5")}
                      >
                        <Check size={14} /> Approve
                      </button>
                      {a.status === "pending" && (
                        <button
                          onClick={() => setRejecting(a.id)}
                          className={cn(btnGhost, "inline-flex items-center gap-1.5")}
                        >
                          <X size={14} /> Reject
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
