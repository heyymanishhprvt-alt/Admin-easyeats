import React, { useEffect, useMemo, useState } from "react";
import { MessageSquareWarning } from "lucide-react";
import { resolveRiderIssue, subscribeRiderIssues } from "../../lib/firestoreStore";
import type { RiderIssueRow } from "../../riderTypes";
import { cn, when } from "../../utils";
import { ErrorBox, Pill, btnPrimary, inputCls } from "./shared";

export default function RiderIssues() {
  const [filter, setFilter] = useState<"open" | "resolved">("open");
  const [allRows, setAllRows] = useState<RiderIssueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [note, setNote] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    setLoading(true);
    setErr("");
    const unsub = subscribeRiderIssues(
      (list) => {
        setAllRows(list);
        setLoading(false);
      },
      (msg) => {
        setErr(msg);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const rows = useMemo(() => allRows.filter((r) => r.status === filter), [allRows, filter]);

  const resolve = async (id: string) => {
    setBusyId(id);
    setErr("");
    try {
      await resolveRiderIssue(id, note[id] || "");
    } catch (e: any) {
      setErr(e?.message || "Action failed");
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {(["open", "resolved"] as const).map((f) => (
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
        <div className="py-12 text-center text-sm text-zinc-400">Loading reports...</div>
      ) : rows.length === 0 ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center text-zinc-500">
          <MessageSquareWarning size={34} className="mx-auto text-zinc-300 mb-2" />
          <p className="text-sm">No {filter} reports from riders.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {rows.map((x) => (
            <div key={x.id} className="bg-white p-5 rounded-3xl border border-black/5 shadow-sm space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold text-zinc-900 text-sm">{x.riderName}</p>
                  <p className="text-[11px] text-zinc-400">
                    {x.category} · {when(x.createdAt)}
                  </p>
                </div>
                <Pill tone={x.status === "open" ? "amber" : "green"}>{x.status}</Pill>
              </div>
              <p className="text-sm text-zinc-700 whitespace-pre-wrap">{x.description}</p>
              {x.status === "open" ? (
                <div className="flex gap-2">
                  <input
                    value={note[x.id] || ""}
                    onChange={(e) => setNote({ ...note, [x.id]: e.target.value })}
                    placeholder="Note for your records (optional)"
                    className={inputCls}
                  />
                  <button disabled={busyId === x.id} onClick={() => resolve(x.id)} className={btnPrimary}>
                    Resolve
                  </button>
                </div>
              ) : (
                x.resolutionNote && <p className="text-xs text-zinc-500">Resolution: {x.resolutionNote}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
