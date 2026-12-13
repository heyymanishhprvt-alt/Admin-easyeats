import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ImageOff,
  MapPin,
  Phone,
  QrCode,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { subscribeUpiReviewOrders, verifyManualUpiPayment } from "../lib/firestoreStore";
import type { OrderDetail } from "../types";
import { STATUS_BADGE, cn, money, statusLabel, when } from "../utils";

type ReviewTab = "pending" | "verified" | "failed" | "all";

function isUpiOrder(o: OrderDetail): boolean {
  return (
    o.manualVerificationStatus !== null ||
    o.uiPaymentMethod === "UPI" ||
    Boolean(o.utrNumber) ||
    Boolean(o.paymentScreenshotUrl) ||
    (o.paymentMethod === "online" && o.status === "pending_payment")
  );
}

function isPendingVerification(o: OrderDetail): boolean {
  if (o.manualVerificationStatus === "PENDING_VERIFICATION") return true;
  if (o.manualVerificationStatus === null && o.status === "pending_payment" && o.uiPaymentMethod === "UPI") {
    return true;
  }
  return false;
}

function ScreenshotLightbox({
  order,
  onClose,
}: {
  order: OrderDetail;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [copied, setCopied] = useState(false);
  const [imgErr, setImgErr] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleCopyUtr = async () => {
    if (!order.utrNumber) return;
    try {
      await navigator.clipboard.writeText(order.utrNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div
      className="fixed inset-0 z-[110] bg-zinc-950/90 backdrop-blur-md flex flex-col"
      onClick={onClose}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-4 bg-zinc-900/90 border-b border-white/10 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-black tracking-tight">
            {order.orderNumber || `#${order.id.slice(0, 8)}`}
          </span>
          <span className="text-sm font-bold text-emerald-400 tabular-nums">
            {money(order.totalPaise)}
          </span>
          {order.utrNumber && (
            <button
              type="button"
              onClick={handleCopyUtr}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-mono transition-colors whitespace-nowrap"
            >
              <span>UTR: {order.utrNumber}</span>
              {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
            title="Zoom out"
          >
            <ZoomOut size={16} />
          </button>
          <span className="text-xs font-semibold tabular-nums min-w-[44px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
            title="Zoom in"
          >
            <ZoomIn size={16} />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
            title="Reset zoom"
          >
            <RotateCcw size={15} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-2 p-2 rounded-xl bg-white/10 hover:bg-rose-600 text-white transition-colors"
            title="Close preview"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div
        className="flex-1 overflow-auto flex items-center justify-center p-6"
        onClick={onClose}
      >
        <div onClick={(e) => e.stopPropagation()} className="max-w-full max-h-full flex items-center justify-center">
          {!order.paymentScreenshotUrl || imgErr ? (
            <div className="bg-zinc-900 border border-white/10 rounded-2xl p-10 text-center text-zinc-400 space-y-2">
              <ImageOff size={32} className="mx-auto text-zinc-500" />
              <p className="text-sm font-semibold text-white">Screenshot could not be loaded</p>
              <p className="text-xs text-zinc-400">Verify the UTR reference directly against your UPI merchant statement.</p>
            </div>
          ) : (
            <img
              src={order.paymentScreenshotUrl}
              alt={`UPI screenshot for ${order.orderNumber || order.id}`}
              referrerPolicy="no-referrer"
              onError={() => setImgErr(true)}
              style={{ transform: `scale(${zoom})`, transformOrigin: "center center" }}
              className="max-h-[82vh] max-w-[92vw] rounded-2xl shadow-2xl object-contain transition-transform duration-150 bg-white"
            />
          )}
        </div>
      </div>
    </div>
  );
}

export default function UpiReviewPage({
  adminEmail,
  canAct,
}: {
  adminEmail?: string;
  canAct: boolean;
}) {
  const [orders, setOrders] = useState<OrderDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<ReviewTab>("pending");
  const [search, setSearch] = useState("");
  const [notesByOrder, setNotesByOrder] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [lightboxOrder, setLightboxOrder] = useState<OrderDetail | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setLoading(true);
    const unsub = subscribeUpiReviewOrders(
      (list) => {
        setOrders(list);
        setLoading(false);
      },
      (msg) => {
        setError(msg);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const upiOrders = useMemo(() => orders.filter(isUpiOrder), [orders]);

  const counts = useMemo(() => {
    let pending = 0;
    let verified = 0;
    let failed = 0;
    for (const o of upiOrders) {
      if (isPendingVerification(o)) pending += 1;
      else if (o.manualVerificationStatus === "SUCCESS" || (o.uiPaymentMethod === "UPI" && o.paid)) verified += 1;
      else if (o.manualVerificationStatus === "FAILED" || o.paymentStatus === "FAILED") failed += 1;
    }
    return { pending, verified, failed, all: upiOrders.length };
  }, [upiOrders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return upiOrders.filter((o) => {
      if (tab === "pending" && !isPendingVerification(o)) return false;
      if (tab === "verified" && !(o.manualVerificationStatus === "SUCCESS" || (o.uiPaymentMethod === "UPI" && o.paid)))
        return false;
      if (tab === "failed" && !(o.manualVerificationStatus === "FAILED" || o.paymentStatus === "FAILED"))
        return false;

      if (q) {
        const hay = `${o.id} ${o.orderNumber || ""} ${o.customerName} ${o.customerPhone || ""} ${o.utrNumber || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [upiOrders, tab, search]);

  const handleCopyUtr = async (orderId: string, utr: string) => {
    try {
      await navigator.clipboard.writeText(utr);
      setCopiedId(orderId);
      setTimeout(() => setCopiedId((prev) => (prev === orderId ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDecision = async (order: OrderDetail, decision: "SUCCESS" | "FAILED") => {
    if (!canAct) return;
    setBusyOrderId(order.id);
    setError("");
    setBannerMsg(null);
    const note = notesByOrder[order.id] ?? "";
    try {
      await verifyManualUpiPayment({
        order,
        decision,
        note,
        adminEmail,
      });
      const label = order.orderNumber || `#${order.id.slice(0, 8)}`;
      setBannerMsg({
        ok: decision === "SUCCESS",
        text:
          decision === "SUCCESS"
            ? `${label} marked PAID & CONFIRMED. Customer notification sent.`
            : `${label} marked FAILED & CANCELLED. Refunds/restores applied if eligible.`,
      });
    } catch (e: any) {
      setError(e?.message || "Failed to update payment verification status.");
    } finally {
      setBusyOrderId(null);
    }
  };

  const tabs: { id: ReviewTab; label: string; count: number }[] = [
    { id: "pending", label: "Pending Recheck", count: counts.pending },
    { id: "verified", label: "Verified", count: counts.verified },
    { id: "failed", label: "Failed", count: counts.failed },
    { id: "all", label: "All UPI Orders", count: counts.all },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-xl font-bold text-zinc-900">Manual UPI Payment Review</h3>
          <p className="text-xs text-zinc-500 mt-0.5">
            Verify submitted UTR references and payment screenshots in real time before orders enter kitchen preparation
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order #, UTR, customer, phone..."
            className="w-full pl-9 pr-4 py-2 bg-white border border-black/10 rounded-full text-xs outline-none focus:ring-2 focus:ring-red-500"
          />
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                "inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap transition-all border",
                active
                  ? "bg-red-600 text-white border-red-600 shadow-sm"
                  : "bg-white text-zinc-700 border-black/5 hover:bg-zinc-50"
              )}
            >
              <span>{t.label}</span>
              <span
                className={cn(
                  "px-2 py-0.5 rounded-full text-[11px] font-black tabular-nums",
                  active
                    ? "bg-white/20 text-white"
                    : t.id === "pending" && t.count > 0
                      ? "bg-amber-100 text-amber-800"
                      : "bg-zinc-100 text-zinc-600"
                )}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {bannerMsg && (
        <div
          className={cn(
            "p-4 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-3",
            bannerMsg.ok
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-amber-50 border-amber-200 text-amber-900"
          )}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="flex-shrink-0" />
            <span>{bannerMsg.text}</span>
          </div>
          <button type="button" onClick={() => setBannerMsg(null)} className="text-current opacity-60 hover:opacity-100">
            <X size={15} />
          </button>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle size={16} className="flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center text-sm text-zinc-400">
          Syncing UPI verification queue...
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="bg-white rounded-3xl border border-black/5 p-12 text-center text-zinc-500">
          <QrCode size={32} className="mx-auto text-zinc-300 mb-2.5" />
          <p className="text-sm font-semibold text-zinc-800">
            {tab === "pending" ? "No pending UPI payments to review" : "No matching UPI orders"}
          </p>
          <p className="text-xs text-zinc-400 mt-1">
            {tab === "pending"
              ? "New manual UPI submissions from the Customer app will appear here automatically."
              : "Try switching tabs or clearing your search filter."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {filteredOrders.map((order) => {
            const pending = isPendingVerification(order);
            const verified = order.manualVerificationStatus === "SUCCESS" || (order.uiPaymentMethod === "UPI" && order.paid);
            const failed = order.manualVerificationStatus === "FAILED" || order.paymentStatus === "FAILED";
            const busy = busyOrderId === order.id;
            const orderLabel = order.orderNumber || `#${order.id.slice(0, 8)}`;
            const submittedAt = order.paymentSubmittedAt || order.createdAt;
            const noteVal = notesByOrder[order.id] ?? order.paymentVerificationNote ?? "";
            const imgBroken = Boolean(brokenImages[order.id]);

            return (
              <div
                key={order.id}
                className="bg-white rounded-3xl border border-black/5 shadow-sm p-5 sm:p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-4">
                  {/* Top Row: Order Number, Badges & Payable Total */}
                  <div className="flex items-start justify-between gap-4 pb-4 border-b border-black/5">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-black text-zinc-900 tracking-tight">{orderLabel}</span>
                        {pending ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200/80 whitespace-nowrap">
                            <Clock size={11} /> Pending Recheck
                          </span>
                        ) : verified ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/80 whitespace-nowrap">
                            <ShieldCheck size={11} /> Verified Paid
                          </span>
                        ) : failed ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200/80 whitespace-nowrap">
                            <XCircle size={11} /> Failed
                          </span>
                        ) : null}
                        <span className={cn("px-2.5 py-0.5 rounded-full text-[11px] font-semibold capitalize whitespace-nowrap", STATUS_BADGE[order.status])}>
                          {statusLabel(order.status)}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 tabular-nums">
                        Submitted {when(submittedAt)}
                      </p>
                    </div>

                    <div className="text-right flex-shrink-0">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Payable</p>
                      <p className="text-2xl font-black text-zinc-900 tabular-nums">{money(order.totalPaise)}</p>
                    </div>
                  </div>

                  {/* Customer & Address */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-bold text-zinc-900">{order.customerName}</p>
                      <p className="text-xs text-zinc-600 flex items-start gap-1.5 leading-relaxed">
                        <MapPin size={13} className="text-zinc-400 flex-shrink-0 mt-0.5" />
                        <span>{order.address}</span>
                      </p>
                    </div>
                    {order.customerPhone && (
                      <a
                        href={`tel:${order.customerPhone}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-50 border border-black/10 text-xs font-bold text-zinc-800 hover:text-red-600 flex-shrink-0 whitespace-nowrap w-fit"
                      >
                        <Phone size={12} />
                        {order.customerPhone}
                      </a>
                    )}
                  </div>

                  {/* UTR Reference + Screenshot Thumbnail */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-stretch">
                    <div className="sm:col-span-7 bg-zinc-50 rounded-2xl p-3.5 border border-black/5 flex flex-col justify-between gap-2.5">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">UTR Reference</p>
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-bold text-zinc-900 break-all">
                            {order.utrNumber || "Not submitted yet"}
                          </span>
                          {order.utrNumber && (
                            <button
                              type="button"
                              onClick={() => handleCopyUtr(order.id, order.utrNumber!)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-black/10 text-[11px] font-bold text-zinc-700 hover:text-red-600 flex-shrink-0 whitespace-nowrap"
                            >
                              {copiedId === order.id ? (
                                <>
                                  <Check size={12} className="text-emerald-600" />
                                  <span className="text-emerald-700">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy size={12} />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {((order.walletUsedPaise ?? 0) > 0 || order.couponCode) && (
                        <div className="pt-2 border-t border-black/5 flex flex-wrap gap-2 text-[11px] font-semibold text-zinc-600">
                          {(order.walletUsedPaise ?? 0) > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-white border border-black/5 tabular-nums">
                              Wallet used: {money(order.walletUsedPaise ?? 0)}
                            </span>
                          )}
                          {order.couponCode && (
                            <span className="px-2 py-0.5 rounded-md bg-white border border-black/5 font-mono">
                              Coupon: {order.couponCode}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Payment Screenshot Thumbnail */}
                    <div className="sm:col-span-5">
                      {order.paymentScreenshotUrl && !imgBroken ? (
                        <button
                          type="button"
                          onClick={() => setLightboxOrder(order)}
                          className="group relative w-full h-28 rounded-2xl overflow-hidden border border-black/10 bg-zinc-100 block text-left"
                        >
                          <img
                            src={order.paymentScreenshotUrl}
                            alt={`UPI payment proof ${orderLabel}`}
                            referrerPolicy="no-referrer"
                            onError={() => setBrokenImages((prev) => ({ ...prev, [order.id]: true }))}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          />
                          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/35 transition-colors flex items-center justify-center">
                            <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/95 text-zinc-900 text-[11px] font-bold shadow">
                              <ZoomIn size={12} />
                              Zoom Proof
                            </span>
                          </div>
                        </button>
                      ) : (
                        <div className="w-full h-28 rounded-2xl border border-dashed border-zinc-200 bg-zinc-50 flex flex-col items-center justify-center text-center px-3 text-zinc-400">
                          <ImageOff size={18} className="mb-1 text-zinc-300" />
                          <span className="text-[11px] font-medium">
                            {imgBroken ? "Preview unavailable" : "No screenshot uploaded"}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Order Items */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      Order Items ({order.items.length})
                    </p>
                    <div className="rounded-2xl border border-black/5 divide-y divide-black/5 overflow-hidden">
                      {order.items.length === 0 ? (
                        <div className="px-3.5 py-2.5 text-xs text-zinc-400">No item breakdown recorded</div>
                      ) : (
                        order.items.map((item, idx) => (
                          <div
                            key={`${item.name}-${idx}`}
                            className="flex items-center justify-between px-3.5 py-2 text-xs bg-white"
                          >
                            <span className="font-medium text-zinc-800">
                              {item.qty} × {item.name}
                            </span>
                            <span className="font-semibold text-zinc-900 tabular-nums">
                              {money(item.unitPricePaise * item.qty)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {/* Action / Audit Footer */}
                <div className="pt-4 border-t border-black/5 space-y-3">
                  {pending && canAct ? (
                    <>
                      <input
                        type="text"
                        value={noteVal}
                        disabled={busy}
                        onChange={(e) =>
                          setNotesByOrder((prev) => ({ ...prev, [order.id]: e.target.value }))
                        }
                        placeholder="Optional verification note (or failure reason shown to customer)..."
                        maxLength={500}
                        className="w-full bg-zinc-50 border border-black/10 rounded-xl px-3.5 py-2.5 text-xs outline-none focus:ring-2 focus:ring-red-500"
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDecision(order, "FAILED")}
                          className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 font-bold text-xs hover:bg-rose-100 transition-all disabled:opacity-50 whitespace-nowrap"
                        >
                          <XCircle size={15} />
                          {busy ? "Processing..." : "Mark Failed"}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDecision(order, "SUCCESS")}
                          className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-emerald-600 text-white font-bold text-xs hover:bg-emerald-700 transition-all shadow-sm disabled:opacity-50 whitespace-nowrap"
                        >
                          <CheckCircle2 size={15} />
                          {busy ? "Processing..." : "Mark Success"}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-zinc-500 space-y-1">
                      {order.paymentVerifiedAt && (
                        <p>
                          Reviewed {when(order.paymentVerifiedAt)}
                          {order.paymentVerifiedBy ? ` by ${order.paymentVerifiedBy}` : ""}
                        </p>
                      )}
                      {order.paymentVerificationNote && (
                        <p className="text-zinc-700 font-medium">Note: {order.paymentVerificationNote}</p>
                      )}
                      {failed && order.cancellationReason && (
                        <p className="text-rose-600 font-medium">Reason: {order.cancellationReason}</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {lightboxOrder && (
        <ScreenshotLightbox order={lightboxOrder} onClose={() => setLightboxOrder(null)} />
      )}
    </div>
  );
}
