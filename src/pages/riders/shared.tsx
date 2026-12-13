import React from "react";
import { cn } from "../../utils";

export const toPaise = (rupees: string): number => Math.round((parseFloat(rupees) || 0) * 100);
export const toRupees = (paise: number): string => String(Math.round(paise) / 100);

export function fmtMinutes(min: number): string {
  if (!min) return "0m";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

export function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const tzMinutes = () => -new Date().getTimezoneOffset();

export type RangeId = "today" | "7d" | "30d";
export const RANGES: { id: RangeId; label: string; days: number }[] = [
  { id: "today", label: "Today", days: 0 },
  { id: "7d", label: "7 days", days: 6 },
  { id: "30d", label: "30 days", days: 29 },
];
export function rangeBounds(id: RangeId): { from: string; to: string } {
  const days = RANGES.find((r) => r.id === id)!.days;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days);
  return { from: start.toISOString(), to: new Date(Date.now() + 60_000).toISOString() };
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("bg-white rounded-3xl border border-black/5 shadow-sm", className)}>{children}</div>;
}

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: string; tone?: "warn" | "good" }) {
  return (
    <div className="bg-zinc-50 rounded-2xl p-3.5">
      <p className="text-[11px] text-zinc-500 font-medium">{label}</p>
      <p className={cn("text-lg font-black mt-0.5 tabular-nums", tone === "warn" ? "text-amber-700" : tone === "good" ? "text-emerald-700" : "text-zinc-900")}>{value}</p>
      {sub && <p className="text-[11px] text-zinc-400 mt-0.5">{sub}</p>}
    </div>
  );
}

export function Pill({ tone, children }: { tone: "green" | "gray" | "red" | "amber" | "blue"; children: React.ReactNode }) {
  const map = {
    green: "bg-emerald-50 text-emerald-600",
    gray: "bg-zinc-100 text-zinc-500",
    red: "bg-rose-50 text-rose-600",
    amber: "bg-amber-50 text-amber-700",
    blue: "bg-sky-50 text-sky-700",
  };
  return <span className={cn("px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap", map[tone])}>{children}</span>;
}

export function ErrorBox({ msg }: { msg: string }) {
  if (!msg) return null;
  return <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs font-semibold">{msg}</div>;
}

export const btnPrimary =
  "px-4 py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-700 disabled:opacity-50 transition-all";
export const btnGhost =
  "px-4 py-2.5 rounded-xl border border-black/10 text-zinc-700 text-xs font-bold hover:bg-zinc-50 disabled:opacity-50 transition-all";
export const btnDanger =
  "px-4 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-50 transition-all";
export const btnGreen =
  "px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 transition-all";
export const inputCls =
  "w-full px-3 py-2.5 rounded-xl border border-black/10 bg-white text-sm text-zinc-900 outline-none focus:border-zinc-400";
