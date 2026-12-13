import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import type { User as FirebaseUser } from "firebase/auth";
import {
  auth,
  db,
  logFirestoreError,
  OperationType,
  OWNER_EMAIL,
  toIso,
  toIsoOrNull,
} from "../firebase";
import { fetchCustomerCatalogFromProxy } from "../api";
import type {
  AdminCoupon,
  AdminCustomer,
  AdminPayment,
  AdminReview,
  AuditLogEntry,
  AuthUser,
  CatalogueItem,
  CategoryItem,
  DashboardData,
  ManualVerificationStatus,
  NotificationAudience,
  NotificationItem,
  OrderDetail,
  OrderItemLine,
  OrderStatus,
  PaymentStatus,
  PopupCampaign,
  ReferralRecord,
  ReferralSettings,
  ReferralStatus,
  RestaurantSettings,
  ScheduledDayLabel,
  ScheduledDelivery,
  ScheduledDeliveryStatus,
  ScheduledPaymentMethod,
  StaffRole,
  TiffinFoodType,
  TiffinPaymentStatus,
  TiffinPlanId,
  TiffinStatus,
  TiffinSubscription,
  TrainDelivery,
  TrainDeliveryStatus,
  UserRole,
} from "../types";
import type {
  AssignmentRow,
  FleetAnalytics,
  FleetRider,
  OrderAssignmentInfo,
  RiderApplication,
  RiderDetail,
  RiderIssueRow,
} from "../riderTypes";

const STAFF_ROLES: StaffRole[] = [
  "super_admin",
  "restaurant_manager",
  "marketing_lead",
  "customer_support",
];

const RULES = {
  deliveryFeePaise: 3000,
  freeDeliveryAbovePaise: 49900,
  acceptTimeoutMin: 5,
  defaultRiderRatePaise: 4000,
  defaultOfferSeconds: 60,
};

let currentActor: AuthUser | null = null;
export function setCurrentActor(actor: AuthUser | null) {
  currentActor = actor;
}

// ============================================================
// NORMALIZATION HELPERS (Cross-app Customer / Rider / Admin)
// ============================================================
function readNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function readPaise(paiseVal: unknown, rupeesVal?: unknown): number {
  const p = readNum(paiseVal);
  if (p !== null) return Math.round(p);
  const r = readNum(rupeesVal);
  if (r !== null) return Math.round(r * 100);
  return 0;
}

function extractCoord(obj: Record<string, any>, latKeys: string[], lngKeys: string[]): { lat: number | null; lng: number | null } {
  let lat: number | null = null;
  let lng: number | null = null;
  for (const k of latKeys) {
    const v = readNum(obj[k]);
    if (v !== null) {
      lat = v;
      break;
    }
  }
  for (const k of lngKeys) {
    const v = readNum(obj[k]);
    if (v !== null) {
      lng = v;
      break;
    }
  }
  if (lat === null || lng === null) {
    const nested = obj.deliveryLocation || obj.location || obj.coords || obj.gps;
    if (nested && typeof nested === "object") {
      lat = lat ?? readNum(nested.lat ?? nested.latitude);
      lng = lng ?? readNum(nested.lng ?? nested.lon ?? nested.longitude);
    }
  }
  return { lat, lng };
}

export function normalizeOrderStatus(raw: unknown): OrderStatus {
  const s = String(raw || "placed").trim().toLowerCase().replace(/[\s-]+/g, "_");
  switch (s) {
    case "confirmed":
    case "accepted":
      return "accepted";
    case "preparing":
    case "cooking":
    case "ready":
      return "preparing";
    case "out_for_delivery":
    case "picked_up":
    case "on_the_way":
    case "dispatched":
      return "out_for_delivery";
    case "delivered":
    case "completed":
      return "delivered";
    case "cancelled":
    case "canceled":
    case "rejected":
      return "cancelled";
    case "failed":
      return "failed";
    case "under_review":
      return "under_review";
    case "pending_payment":
      return "pending_payment";
    case "placed":
    case "pending":
    case "new":
    default:
      return "placed";
  }
}

export function toSharedOrderStatus(status: OrderStatus): string {
  switch (status) {
    case "accepted":
      return "CONFIRMED";
    case "preparing":
      return "PREPARING";
    case "out_for_delivery":
      return "OUT_FOR_DELIVERY";
    case "delivered":
      return "DELIVERED";
    case "cancelled":
      return "CANCELLED";
    case "failed":
      return "FAILED";
    case "under_review":
      return "UNDER_REVIEW";
    case "pending_payment":
      return "PENDING_PAYMENT";
    case "placed":
    default:
      return "PLACED";
  }
}

function normalizeOrderItems(raw: unknown): OrderItemLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((it: any) => {
    const qty = Math.max(1, Math.round(readNum(it?.qty ?? it?.quantity) ?? 1));
    const unitPricePaise = readPaise(it?.unitPricePaise ?? it?.pricePaise, it?.unitPrice ?? it?.price ?? it?.sellingPrice);
    return {
      productId: it?.productId || it?.menuItemId || it?.id || undefined,
      name: String(it?.name || it?.title || "Item"),
      qty,
      unitPricePaise,
    };
  });
}

function normalizeOrderPaymentStatus(raw: unknown, paidFlag: boolean): PaymentStatus {
  const up = String(raw || "").trim().toUpperCase();
  if (up === "PAID" || up === "CAPTURED" || up === "SUCCESS") return "PAID";
  if (up === "FAILED") return "FAILED";
  if (up === "REFUNDED") return "REFUNDED";
  return paidFlag ? "PAID" : "PENDING";
}

function normalizeManualVerificationStatus(raw: unknown): ManualVerificationStatus {
  const up = String(raw || "").trim().toUpperCase();
  if (up === "PENDING_VERIFICATION") return "PENDING_VERIFICATION";
  if (up === "SUCCESS" || up === "VERIFIED") return "SUCCESS";
  if (up === "FAILED" || up === "REJECTED") return "FAILED";
  return null;
}

export function normalizeOrder(id: string, d: Record<string, any>): OrderDetail {
  const items = normalizeOrderItems(d.items);
  const status = normalizeOrderStatus(d.status);
  const itemsSum = items.reduce((s, it) => s + it.unitPricePaise * it.qty, 0);
  const subtotalPaise = readPaise(d.subtotalPaise, d.subtotal) || itemsSum;
  const discountPaise = readPaise(d.discountPaise, d.discount);
  const deliveryPaise = readPaise(d.deliveryPaise ?? d.deliveryFeePaise, d.deliveryFee ?? d.delivery);
  const totalPaise = readPaise(d.totalPaise, d.total ?? d.amount) || Math.max(0, subtotalPaise - discountPaise + deliveryPaise);

  const createdAt = toIso(d.createdAt ?? d.placedAt ?? d.timestamp);
  const placedAt = toIsoOrNull(d.placedAt) ?? (status === "placed" ? createdAt : null);
  const updatedAt = toIsoOrNull(d.updatedAt);

  const deliveryCoords = extractCoord(d, ["deliveryLat", "lat", "latitude"], ["deliveryLng", "lng", "lon", "longitude"]);
  const riderNested = d.riderLocation && typeof d.riderLocation === "object" ? d.riderLocation : null;
  const riderLat = readNum(d.riderLat) ?? (riderNested ? readNum(riderNested.lat ?? riderNested.latitude) : null);
  const riderLng = readNum(d.riderLng) ?? (riderNested ? readNum(riderNested.lng ?? riderNested.longitude) : null);

  const uiPayRaw = String(d.uiPaymentMethod || "").trim().toUpperCase();
  const paymentRaw = String(d.paymentMethod || d.paymentType || "cod").toLowerCase();
  const paymentMethod: "online" | "cod" =
    paymentRaw === "online" ||
    paymentRaw === "razorpay" ||
    paymentRaw === "upi" ||
    paymentRaw === "card" ||
    uiPayRaw === "UPI" ||
    uiPayRaw === "CARD"
      ? "online"
      : "cod";

  const manualVerificationStatus = normalizeManualVerificationStatus(d.manualVerificationStatus);
  const paymentStatus = normalizeOrderPaymentStatus(d.paymentStatus, Boolean(d.paid));
  const isPaid =
    paymentStatus === "FAILED" || manualVerificationStatus === "FAILED"
      ? false
      : Boolean(d.paid || paymentStatus === "PAID" || status === "delivered");

  const expiresAt =
    status === "placed" && placedAt
      ? new Date(Date.parse(placedAt) + RULES.acceptTimeoutMin * 60_000).toISOString()
      : null;

  return {
    id,
    orderNumber: d.orderNumber ? String(d.orderNumber) : undefined,
    userId: d.userId || d.customerId || undefined,
    status,
    rawStatus: String(d.status || ""),
    paymentMethod,
    uiPaymentMethod: uiPayRaw || (paymentMethod === "online" ? "UPI" : "COD"),
    paid: isPaid,
    paymentStatus,
    manualVerificationStatus,
    utrNumber: d.utrNumber ? String(d.utrNumber) : null,
    paymentScreenshotUrl: d.paymentScreenshotUrl ? String(d.paymentScreenshotUrl) : null,
    paymentSubmittedAt: toIsoOrNull(d.paymentSubmittedAt),
    paymentVerifiedAt: toIsoOrNull(d.paymentVerifiedAt),
    paymentVerifiedBy: d.paymentVerifiedBy ? String(d.paymentVerifiedBy) : null,
    paymentVerificationNote: d.paymentVerificationNote ? String(d.paymentVerificationNote) : null,
    cancellationReason: d.cancellationReason ? String(d.cancellationReason) : d.rejectReason ? String(d.rejectReason) : null,
    walletUsedPaise: readPaise(d.walletUsedPaise, d.walletUsed),
    couponCode: d.couponCode ? String(d.couponCode).trim().toUpperCase() : null,
    walletRefunded: Boolean(d.walletRefunded),
    couponRestored: Boolean(d.couponRestored),
    subtotalPaise,
    discountPaise,
    deliveryPaise,
    totalPaise,
    createdAt,
    placedAt,
    updatedAt,
    rejectReason: d.rejectReason || d.cancellationReason || null,
    customerName: String(d.customerName || d.userName || d.customer?.name || "Customer"),
    customerPhone: String(d.customerPhone || d.phone || d.userPhone || d.customer?.phone || ""),
    address: String(d.address || d.deliveryAddress || d.customerAddress || "Address not provided"),
    deliveryLat: deliveryCoords.lat,
    deliveryLng: deliveryCoords.lng,
    riderId: d.riderId || null,
    riderName: d.riderName || null,
    riderPhone: d.riderPhone || null,
    riderLat,
    riderLng,
    riskFlags: Array.isArray(d.riskFlags) ? d.riskFlags.map(String) : [],
    riskScore: readNum(d.riskScore) ?? 0,
    items,
    expiresAt,
  };
}

export function normalizeCategory(id: string, d: Record<string, any>): CategoryItem {
  return {
    id,
    name: String(d.name || d.title || "Category"),
    description: String(d.description || ""),
    imageUrl: d.imageUrl || d.image || null,
    sortOrder: readNum(d.sortOrder ?? d.order) ?? 0,
    active: d.active !== false && d.isActive !== false,
    createdAt: toIso(d.createdAt),
  };
}

export function normalizeProduct(id: string, d: Record<string, any>): CatalogueItem {
  const mrpPaise = readPaise(d.mrpPaise ?? d.pricePaise, d.mrp ?? d.originalPrice ?? d.price);
  const sellingPaise = readPaise(d.sellingPricePaise ?? d.pricePaise, d.sellingPrice ?? d.price) || mrpPaise;
  const isVeg =
    d.isVeg !== undefined
      ? Boolean(d.isVeg)
      : d.veg !== undefined
        ? Boolean(d.veg)
        : d.dietType !== undefined
          ? String(d.dietType).trim().toLowerCase() === "veg"
          : true;
  return {
    id,
    name: String(d.name || d.title || "Menu Item").slice(0, 120),
    description: String(d.description || ""),
    pricePaise: mrpPaise || sellingPaise,
    sellingPricePaise: sellingPaise || mrpPaise,
    isVeg,
    category: String(d.categoryName || d.category || "General"),
    categoryId: d.categoryId || undefined,
    keywords: Array.isArray(d.keywords)
      ? d.keywords.map((k) => String(k).toLowerCase())
      : Array.isArray(d.tags)
        ? d.tags.map((k) => String(k).toLowerCase())
        : [],
    imageUrl: d.imageUrl || d.image || null,
    stock: Math.max(0, Math.round(readNum(d.stock) ?? 50)),
    isAvailable:
      d.isAvailable !== undefined
        ? Boolean(d.isAvailable)
        : d.available !== undefined
          ? Boolean(d.available)
          : true,
  };
}

export interface DirectoryUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  staffRole?: StaffRole;
  blocked: boolean;
  createdAt: string;
}

function resolveUserRole(d: Record<string, any>): UserRole {
  const sr = String(d.staffRole || "").toLowerCase();
  if ((STAFF_ROLES as string[]).includes(sr)) return sr as StaffRole;
  const r = String(d.role || "customer").toLowerCase();
  if ((STAFF_ROLES as string[]).includes(r)) return r as StaffRole;
  if (r === "admin") return "super_admin";
  if (r === "rider") return "rider";
  return "customer";
}

export function normalizeDirectoryUser(id: string, d: Record<string, any>): DirectoryUser {
  return {
    id,
    name: String(d.name || d.displayName || d.email?.split("@")[0] || "User"),
    email: String(d.email || ""),
    phone: String(d.phone || d.phoneNumber || ""),
    role: resolveUserRole(d),
    staffRole: (STAFF_ROLES as string[]).includes(String(d.staffRole || "")) ? (d.staffRole as StaffRole) : undefined,
    blocked: Boolean(d.blocked || d.isBlocked),
    createdAt: toIso(d.createdAt ?? d.joinedAt),
  };
}

export interface RawRiderDoc {
  id: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  vehicleType: string;
  vehicleModel: string;
  vehicleNumber: string;
  licenseNumber: string;
  zones: string[];
  status: "pending" | "approved" | "rejected";
  rejectReason: string;
  online: boolean;
  lat: number | null;
  lng: number | null;
  lastSeenAt: string | null;
  perDeliveryPaise: number | null;
  blocked: boolean;
  paymentMethods: { id: string; type: string; value: string; ifsc: string; holder: string; label: string }[];
  sessions: { startedAt: string; endedAt: string | null; lastPingAt: string }[];
  appliedAt: string;
  reviewedAt: string | null;
}

export function normalizeRiderDoc(id: string, d: Record<string, any>): RawRiderDoc {
  const coords = extractCoord(d, ["lat", "currentLat", "riderLat", "latitude"], ["lng", "currentLng", "riderLng", "longitude"]);
  const rawStatus = String(d.status || "approved").toLowerCase();
  const status: "pending" | "approved" | "rejected" =
    rawStatus === "pending" || rawStatus === "rejected" ? rawStatus : "approved";
  return {
    id,
    name: String(d.name || d.displayName || "Rider"),
    phone: String(d.phone || d.phoneNumber || ""),
    email: String(d.email || ""),
    city: String(d.city || ""),
    vehicleType: String(d.vehicleType || d.vehicle?.type || ""),
    vehicleModel: String(d.vehicleModel || d.vehicle?.model || ""),
    vehicleNumber: String(d.vehicleNumber || d.vehicle?.number || ""),
    licenseNumber: String(d.licenseNumber || d.vehicle?.license || ""),
    zones: Array.isArray(d.zones) ? d.zones.map(String) : [],
    status,
    rejectReason: String(d.rejectReason || ""),
    online: Boolean(d.online ?? d.isOnline ?? d.available ?? false),
    lat: coords.lat,
    lng: coords.lng,
    lastSeenAt: toIsoOrNull(d.lastSeenAt ?? d.updatedAt),
    perDeliveryPaise: readNum(d.perDeliveryPaise),
    blocked: Boolean(d.blocked || d.isBlocked),
    paymentMethods: Array.isArray(d.paymentMethods) ? d.paymentMethods : [],
    sessions: Array.isArray(d.sessions) ? d.sessions : [],
    appliedAt: toIso(d.appliedAt ?? d.createdAt),
    reviewedAt: toIsoOrNull(d.reviewedAt),
  };
}

// ============================================================
// AUTH & STAFF ROLE RESOLUTION
// ============================================================
export type StaffResolution =
  | { status: "ok"; user: AuthUser }
  | { status: "blocked"; email: string }
  | { status: "unauthorized"; email: string; uid: string }
  | { status: "error"; message: string };

function hasVerifiedAdminRole(d: Record<string, any>): boolean {
  const role = String(d.role || "").trim().toLowerCase();
  return role === "admin" || role === "super_admin";
}

function resolveAdminStaffRole(d: Record<string, any>): StaffRole {
  const sr = String(d.staffRole || "").trim().toLowerCase();
  if ((STAFF_ROLES as string[]).includes(sr)) return sr as StaffRole;
  return "super_admin";
}

export async function resolveStaffProfile(fbUser: FirebaseUser): Promise<StaffResolution> {
  const email = (fbUser.email || "").trim().toLowerCase();
  const displayName = fbUser.displayName || email.split("@")[0] || "Admin";
  const now = new Date().toISOString();

  if (!fbUser.emailVerified) {
    return { status: "unauthorized", email: email || fbUser.uid, uid: fbUser.uid };
  }

  try {
    const userRef = doc(db, "users", fbUser.uid);
    const snap = await getDoc(userRef);

    // Bootstrapped owner email is always Super Admin
    if (email === OWNER_EMAIL.toLowerCase()) {
      const existing = snap.exists() ? (snap.data() as Record<string, any>) : {};
      const payload = {
        uid: fbUser.uid,
        name: existing.name || displayName,
        email,
        phone: existing.phone || fbUser.phoneNumber || "",
        role: "admin",
        staffRole: "super_admin",
        blocked: false,
        isBlocked: false,
        createdAt: existing.createdAt || now,
        updatedAt: now,
      };
      await setDoc(userRef, payload, { merge: true }).catch((e) => {
        logFirestoreError(e, OperationType.WRITE, `users/${fbUser.uid}`);
      });
      return {
        status: "ok",
        user: {
          id: fbUser.uid,
          name: payload.name,
          email,
          role: "super_admin",
          photoURL: fbUser.photoURL,
        },
      };
    }

    const data: Record<string, any> | null = snap.exists() ? (snap.data() as Record<string, any>) : null;
    if (!data) {
      return { status: "unauthorized", email: email || fbUser.uid, uid: fbUser.uid };
    }
    if (data.blocked || data.isBlocked) {
      return { status: "blocked", email: email || fbUser.uid };
    }
    if (!hasVerifiedAdminRole(data)) {
      return { status: "unauthorized", email: email || fbUser.uid, uid: fbUser.uid };
    }

    const resolvedRole = resolveAdminStaffRole(data);
    return {
      status: "ok",
      user: {
        id: fbUser.uid,
        name: String(data.name || displayName),
        email: email || String(data.email || ""),
        role: resolvedRole,
        photoURL: fbUser.photoURL,
      },
    };
  } catch (e) {
    const msg = logFirestoreError(e, OperationType.GET, `users/${fbUser.uid}`);
    return { status: "error", message: msg };
  }
}

// ============================================================
// AUDIT LOGGING
// ============================================================
export async function writeAuditLog(action: string, detail: Record<string, unknown> = {}): Promise<void> {
  try {
    await addDoc(collection(db, "audit_logs"), {
      actorId: currentActor?.id || auth.currentUser?.uid || null,
      actorName: currentActor?.name || auth.currentUser?.displayName || auth.currentUser?.email || "Admin",
      actorRole: currentActor?.role || "super_admin",
      action,
      detail,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Audit log must never block primary mutations
  }
}

export function subscribeAuditLogs(
  onData: (logs: AuditLogEntry[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "audit_logs"),
    (snap) => {
      const list: AuditLogEntry[] = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, any>;
          return {
            id: d.id,
            action: String(data.action || ""),
            detail: (data.detail && typeof data.detail === "object" ? data.detail : {}) as Record<string, unknown>,
            ip: data.ip ? String(data.ip) : null,
            createdAt: toIso(data.createdAt),
            actorName: data.actorName ? String(data.actorName) : null,
            actorRole: data.actorRole ? String(data.actorRole) : null,
          };
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 60);
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "audit_logs"))
  );
}

// ============================================================
// ORDERS (Live shared top-level collection)
// ============================================================
export function subscribeOrders(
  onData: (orders: OrderDetail[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(collection(db, "orders"), orderBy("createdAt", "desc"), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeOrder(d.id, d.data() as Record<string, any>))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "orders"))
  );
}

export function subscribeUpiReviewOrders(
  onData: (orders: OrderDetail[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const recentMap = new Map<string, OrderDetail>();
  const pendingMap = new Map<string, OrderDetail>();

  const emitMerged = () => {
    const merged = new Map<string, OrderDetail>();
    for (const [id, ord] of recentMap.entries()) merged.set(id, ord);
    for (const [id, ord] of pendingMap.entries()) merged.set(id, ord);

    const priorityRank = (o: OrderDetail) => {
      if (o.manualVerificationStatus === "PENDING_VERIFICATION") return 0;
      if (o.status === "pending_payment" && o.uiPaymentMethod === "UPI") return 1;
      return 2;
    };

    const list = Array.from(merged.values()).sort((a, b) => {
      const rankDiff = priorityRank(a) - priorityRank(b);
      if (rankDiff !== 0) return rankDiff;
      const tA = Date.parse(a.paymentSubmittedAt || a.createdAt);
      const tB = Date.parse(b.paymentSubmittedAt || b.createdAt);
      return tB - tA;
    });
    onData(list);
  };

  const recentQuery = query(collection(db, "orders"), orderBy("createdAt", "desc"), limit(100));
  const pendingQuery = query(
    collection(db, "orders"),
    where("manualVerificationStatus", "==", "PENDING_VERIFICATION"),
    limit(100)
  );

  const unsubRecent = onSnapshot(
    recentQuery,
    (snap) => {
      recentMap.clear();
      for (const d of snap.docs) {
        recentMap.set(d.id, normalizeOrder(d.id, d.data() as Record<string, any>));
      }
      emitMerged();
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "orders"))
  );

  const unsubPending = onSnapshot(
    pendingQuery,
    (snap) => {
      pendingMap.clear();
      for (const d of snap.docs) {
        pendingMap.set(d.id, normalizeOrder(d.id, d.data() as Record<string, any>));
      }
      emitMerged();
    },
    () => {
      // Primary recentQuery listener remains authoritative if single-field filter errors
    }
  );

  return () => {
    unsubRecent();
    unsubPending();
  };
}

export function subscribeOrderById(
  orderId: string,
  onData: (order: OrderDetail | null) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, "orders", orderId),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(normalizeOrder(snap.id, snap.data() as Record<string, any>));
    },
    (err) => onError?.(logFirestoreError(err, OperationType.GET, `orders/${orderId}`))
  );
}

export async function verifyManualUpiPayment(input: {
  order: OrderDetail;
  decision: "SUCCESS" | "FAILED";
  note?: string;
  adminEmail?: string;
}): Promise<void> {
  const { order, decision } = input;
  const cleanNote = (input.note || "").trim();
  const verifierEmail = (input.adminEmail || currentActor?.email || auth.currentUser?.email || "admin").trim();
  const verifiedAtIso = new Date().toISOString();
  const displayOrderNumber = order.orderNumber || `#${order.id.slice(0, 8)}`;

  try {
    const paymentSnap = await getDocs(query(collection(db, "payments"), where("orderId", "==", order.id)));
    const paymentRefs = paymentSnap.docs.map((d) => d.ref);

    let redemptionRefs: ReturnType<typeof doc>[] = [];
    if (decision === "FAILED") {
      const redSnap = await getDocs(query(collection(db, "coupon_redemptions"), where("orderId", "==", order.id))).catch(
        () => null
      );
      if (redSnap) {
        redemptionRefs = redSnap.docs.map((d) => d.ref);
      }
    }

    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, "orders", order.id);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error("Order no longer exists.");
      }

      const curData = orderSnap.data() as Record<string, any>;
      const curNormalized = normalizeOrder(order.id, curData);

      if (curNormalized.status === "delivered" || curNormalized.status === "cancelled") {
        throw new Error(`Order is already ${curNormalized.status.toUpperCase()} and cannot be re-verified.`);
      }
      if (decision === "SUCCESS" && curNormalized.manualVerificationStatus === "SUCCESS" && curNormalized.paid) {
        throw new Error("This UPI payment has already been verified.");
      }
      if (decision === "FAILED" && curNormalized.manualVerificationStatus === "FAILED") {
        throw new Error("This UPI payment has already been marked failed.");
      }

      const walletUsedPaise = readPaise(curData.walletUsedPaise, curData.walletUsed);
      const userId = String(curData.userId || curData.customerId || order.userId || "").trim();
      const couponCode = curData.couponCode ? String(curData.couponCode).trim().toUpperCase() : "";
      const shouldRefundWallet = decision === "FAILED" && walletUsedPaise > 0 && Boolean(userId) && !curData.walletRefunded;
      const shouldRestoreCoupon = decision === "FAILED" && Boolean(couponCode) && !curData.couponRestored;

      // Read all referenced docs BEFORE any writes inside runTransaction
      const userRef = shouldRefundWallet ? doc(db, "users", userId) : null;
      const userSnap = userRef ? await tx.get(userRef) : null;

      const couponRef = shouldRestoreCoupon ? doc(db, "coupons", couponCode) : null;
      const couponSnap = couponRef ? await tx.get(couponRef) : null;

      const paymentDocs = await Promise.all(paymentRefs.map((ref) => tx.get(ref)));

      if (decision === "SUCCESS") {
        tx.update(orderRef, {
          paid: true,
          paymentStatus: "PAID",
          manualVerificationStatus: "SUCCESS",
          status: "CONFIRMED",
          paymentVerifiedAt: verifiedAtIso,
          paymentVerifiedBy: verifierEmail,
          paymentVerificationNote: cleanNote || null,
          updatedAt: serverTimestamp(),
        });

        for (const pSnap of paymentDocs) {
          if (pSnap.exists()) {
            tx.update(pSnap.ref, {
              status: "CAPTURED",
              updatedAt: serverTimestamp(),
            });
          }
        }

        const notifRef = doc(collection(db, "notifications"));
        const notifBody = "Your UPI payment was verified and your order is now confirmed!";
        tx.set(notifRef, {
          title: `Payment Verified · ${displayOrderNumber}`.slice(0, 120),
          body: notifBody,
          message: notifBody,
          audience: "customer",
          targetRole: "user",
          targetUserId: userId || null,
          userId: userId || null,
          type: "payment_verification",
          orderId: order.id,
          sentCount: 1,
          sentBy: currentActor?.id || auth.currentUser?.uid || null,
          createdAt: serverTimestamp(),
          createdAtMs: Date.now(),
        });
      } else {
        const failReason = cleanNote || "Manual UPI payment verification failed";
        tx.update(orderRef, {
          paid: false,
          paymentStatus: "FAILED",
          manualVerificationStatus: "FAILED",
          status: "CANCELLED",
          cancellationReason: failReason,
          rejectReason: failReason,
          paymentVerifiedAt: verifiedAtIso,
          paymentVerifiedBy: verifierEmail,
          paymentVerificationNote: cleanNote || null,
          walletRefunded: shouldRefundWallet ? true : Boolean(curData.walletRefunded),
          couponRestored: shouldRestoreCoupon ? true : Boolean(curData.couponRestored),
          updatedAt: serverTimestamp(),
        });

        for (const pSnap of paymentDocs) {
          if (pSnap.exists()) {
            tx.update(pSnap.ref, {
              status: "FAILED",
              updatedAt: serverTimestamp(),
            });
          }
        }

        if (shouldRefundWallet && userRef && userSnap?.exists()) {
          tx.update(userRef, {
            walletBalancePaise: increment(walletUsedPaise),
            updatedAt: serverTimestamp(),
          });
        }

        if (shouldRestoreCoupon) {
          if (couponRef && couponSnap?.exists()) {
            const curRedeemed = Math.max(0, Math.round(readNum(couponSnap.data()?.redeemedCount) ?? 0));
            tx.update(couponRef, {
              redeemedCount: Math.max(0, curRedeemed - 1),
              updatedAt: verifiedAtIso,
            });
          }
          for (const rRef of redemptionRefs) {
            tx.delete(rRef);
          }
        }

        const notifRef = doc(collection(db, "notifications"));
        const notifBody = (cleanNote || "Your UPI payment could not be verified, so the order was cancelled.").slice(0, 500);
        tx.set(notifRef, {
          title: `Payment Failed · ${displayOrderNumber}`.slice(0, 120),
          body: notifBody,
          message: notifBody,
          audience: "customer",
          targetRole: "user",
          targetUserId: userId || null,
          userId: userId || null,
          type: "payment_verification",
          orderId: order.id,
          sentCount: 1,
          sentBy: currentActor?.id || auth.currentUser?.uid || null,
          createdAt: serverTimestamp(),
          createdAtMs: Date.now(),
        });
      }
    });

    await writeAuditLog(decision === "SUCCESS" ? "upi_payment_verified" : "upi_payment_failed", {
      orderId: order.id,
      orderNumber: displayOrderNumber,
      utrNumber: order.utrNumber || null,
      totalPaise: order.totalPaise,
      note: cleanNote || null,
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes("no longer exists") ||
        err.message.includes("already been verified") ||
        err.message.includes("already been marked failed") ||
        err.message.includes("cannot be re-verified"))
    ) {
      throw err;
    }
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`));
  }
}

export async function updateOrderStatus(orderId: string, to: OrderStatus, extra: Record<string, unknown> = {}): Promise<void> {
  const now = new Date().toISOString();
  const sharedStatus = toSharedOrderStatus(to);
  const payload: Record<string, unknown> = {
    status: sharedStatus,
    updatedAt: now,
    ...extra,
  };
  if (to === "delivered") {
    payload.paid = true;
    payload.paymentStatus = "PAID";
    payload.deliveredAt = now;
  }
  if (to === "placed") {
    payload.placedAt = now;
  }

  try {
    if (["accepted", "preparing", "out_for_delivery", "delivered"].includes(to)) {
      const snap = await getDoc(doc(db, "orders", orderId));
      if (!snap.exists()) throw new Error("Order not found.");
      const cur = normalizeOrder(snap.id, snap.data() as Record<string, any>);
      if (cur.status === "pending_payment" || cur.status === "failed") {
        throw new Error("Orders in PENDING PAYMENT or FAILED state cannot be advanced to kitchen preparation or delivery.");
      }
      if (!cur.paid && cur.paymentMethod !== "cod") {
        throw new Error("Online payment must be verified as paid before advancing this order.");
      }
    }

    await updateDoc(doc(db, "orders", orderId), payload);
    await writeAuditLog("order_status", { orderId, to: sharedStatus });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes("PENDING PAYMENT") ||
        err.message.includes("Online payment must be verified") ||
        err.message.includes("Order not found"))
    ) {
      throw err;
    }
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`));
  }
}

export async function rejectOrder(orderId: string, reason: string): Promise<void> {
  const clean = reason.trim();
  if (clean.length < 3) throw new Error("Enter a rejection reason (at least 3 characters).");
  await updateOrderStatus(orderId, "cancelled", { rejectReason: clean, cancellationReason: clean });
  await writeAuditLog("order_rejected", { orderId, reason: clean });
}

export async function approveReviewOrder(order: OrderDetail): Promise<void> {
  const next: OrderStatus = order.paid || order.paymentMethod === "cod" ? "placed" : "pending_payment";
  await updateOrderStatus(order.id, next);
  await writeAuditLog("order_review_approved", { orderId: order.id, next });
}

export async function createManualCodOrder(input: {
  customer: { id: string; name: string; phone?: string };
  item: CatalogueItem;
  qty: number;
  address: string;
}): Promise<string> {
  const qty = Math.max(1, Math.min(20, Math.round(input.qty)));
  const subtotalPaise = input.item.sellingPricePaise * qty;
  const deliveryPaise = subtotalPaise >= RULES.freeDeliveryAbovePaise ? 0 : RULES.deliveryFeePaise;
  const totalPaise = subtotalPaise + deliveryPaise;
  const now = new Date().toISOString();

  const payload = {
    userId: input.customer.id,
    customerId: input.customer.id,
    customerName: input.customer.name,
    customerPhone: input.customer.phone || "",
    phone: input.customer.phone || "",
    status: "PLACED",
    paymentMethod: "cod",
    paid: false,
    subtotalPaise,
    discountPaise: 0,
    deliveryPaise,
    totalPaise,
    subtotal: Number((subtotalPaise / 100).toFixed(2)),
    discount: 0,
    deliveryFee: Number((deliveryPaise / 100).toFixed(2)),
    total: Number((totalPaise / 100).toFixed(2)),
    address: input.address.trim(),
    deliveryAddress: input.address.trim(),
    items: [
      {
        productId: input.item.id,
        name: input.item.name,
        qty,
        unitPricePaise: input.item.sellingPricePaise,
        price: Number((input.item.sellingPricePaise / 100).toFixed(2)),
      },
    ],
    riskFlags: [],
    riskScore: 0,
    placedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const ref = await addDoc(collection(db, "orders"), payload);
    await writeAuditLog("manual_order_created", { orderId: ref.id, totalPaise });
    return ref.id;
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.CREATE, "orders"));
  }
}

// ============================================================
// CATEGORIES & PRODUCTS (Live shared catalog collections)
// ============================================================
export function subscribeCategories(
  onData: (categories: CategoryItem[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "categories"),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeCategory(d.id, d.data() as Record<string, any>))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "categories"))
  );
}

export async function saveCategory(
  id: string | null,
  input: { name: string; description: string; imageUrl: string | null; sortOrder: number; active: boolean }
): Promise<string> {
  const now = new Date().toISOString();
  const payload = {
    name: input.name.trim(),
    description: input.description.trim(),
    imageUrl: input.imageUrl || null,
    image: input.imageUrl || null,
    sortOrder: Number.isFinite(input.sortOrder) ? Math.round(input.sortOrder) : 0,
    active: Boolean(input.active),
    updatedAt: now,
  };
  try {
    if (id) {
      await setDoc(doc(db, "categories", id), payload, { merge: true });
      await writeAuditLog("category_updated", { categoryId: id, name: payload.name });
      return id;
    }
    const ref = await addDoc(collection(db, "categories"), { ...payload, createdAt: now });
    await writeAuditLog("category_created", { categoryId: ref.id, name: payload.name });
    return ref.id;
  } catch (err) {
    throw new Error(logFirestoreError(err, id ? OperationType.UPDATE : OperationType.CREATE, id ? `categories/${id}` : "categories"));
  }
}

export async function deleteCategory(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, "categories", id));
    await writeAuditLog("category_deleted", { categoryId: id });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.DELETE, `categories/${id}`));
  }
}

export function subscribeProducts(
  onData: (items: CatalogueItem[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "products"),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeProduct(d.id, d.data() as Record<string, any>))
        .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "products"))
  );
}

export async function saveProduct(id: string | null, input: Omit<CatalogueItem, "id">): Promise<string> {
  const now = new Date().toISOString();
  const sellingPaise = Math.max(100, Math.round(input.sellingPricePaise || input.pricePaise));
  const mrpPaise = Math.max(sellingPaise, Math.round(input.pricePaise || sellingPaise));
  const cleanKeywords = Array.from(new Set(input.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean)));
  const cleanCategory = input.category.trim();
  const payload = {
    name: input.name.trim(),
    description: input.description.trim(),
    pricePaise: sellingPaise,
    sellingPricePaise: sellingPaise,
    mrpPaise,
    mrp: Number((mrpPaise / 100).toFixed(2)),
    price: Number((sellingPaise / 100).toFixed(2)),
    sellingPrice: Number((sellingPaise / 100).toFixed(2)),
    dietType: input.isVeg ? "veg" : "non-veg",
    isVeg: Boolean(input.isVeg),
    veg: Boolean(input.isVeg),
    category: cleanCategory,
    categoryName: cleanCategory,
    categoryId: input.categoryId || null,
    keywords: cleanKeywords,
    tags: cleanKeywords,
    imageUrl: input.imageUrl || null,
    image: input.imageUrl || null,
    stock: Math.max(0, Math.round(input.stock)),
    isAvailable: Boolean(input.isAvailable),
    available: Boolean(input.isAvailable),
    updatedAt: now,
  };
  try {
    if (id) {
      await setDoc(doc(db, "products", id), payload, { merge: true });
      await writeAuditLog("product_updated", { productId: id, name: payload.name, sellingPaise });
      return id;
    }
    const ref = await addDoc(collection(db, "products"), { ...payload, createdAt: now });
    await writeAuditLog("product_created", { productId: ref.id, name: payload.name, sellingPaise });
    return ref.id;
  } catch (err) {
    throw new Error(logFirestoreError(err, id ? OperationType.UPDATE : OperationType.CREATE, id ? `products/${id}` : "products"));
  }
}

export async function toggleProductAvailability(item: CatalogueItem): Promise<void> {
  const next = !item.isAvailable;
  try {
    await updateDoc(doc(db, "products", item.id), {
      isAvailable: next,
      available: next,
      updatedAt: new Date().toISOString(),
    });
    await writeAuditLog("product_availability", { productId: item.id, isAvailable: next });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `products/${item.id}`));
  }
}

export async function deleteProduct(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, "products", id));
    await writeAuditLog("product_deleted", { productId: id });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.DELETE, `products/${id}`));
  }
}

export async function deleteAllProducts(): Promise<number> {
  try {
    const snap = await getDocs(collection(db, "products"));
    const docs = snap.docs;
    if (docs.length === 0) return 0;

    const CHUNK_SIZE = 400;
    for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const d of docs.slice(i, i + CHUNK_SIZE)) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }

    await writeAuditLog("products_cleared_all", { deletedCount: docs.length });
    return docs.length;
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.DELETE, "products"));
  }
}

// ============================================================
// USERS (Shared directory: customers, riders, staff)
// ============================================================
export function subscribeUsers(
  onData: (users: DirectoryUser[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "users"),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeDirectoryUser(d.id, d.data() as Record<string, any>))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "users"))
  );
}

export async function setUserBlocked(userId: string, blocked: boolean): Promise<void> {
  try {
    await setDoc(
      doc(db, "users", userId),
      { blocked, isBlocked: blocked, updatedAt: new Date().toISOString() },
      { merge: true }
    );
    await writeAuditLog(blocked ? "user_blocked" : "user_unblocked", { userId });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `users/${userId}`));
  }
}

export async function upsertStaffMember(input: {
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  existingId?: string;
}): Promise<string> {
  const email = input.email.trim().toLowerCase();
  const isStaff = (STAFF_ROLES as string[]).includes(input.role);
  const now = new Date().toISOString();
  const payload: Record<string, unknown> = {
    name: input.name.trim(),
    email,
    phone: input.phone.trim(),
    role: isStaff ? "admin" : input.role,
    staffRole: isStaff ? input.role : null,
    blocked: false,
    isBlocked: false,
    updatedAt: now,
  };
  try {
    if (input.existingId) {
      await setDoc(doc(db, "users", input.existingId), payload, { merge: true });
      await writeAuditLog("staff_role_updated", { userId: input.existingId, role: input.role });
      return input.existingId;
    }
    const ref = await addDoc(collection(db, "users"), { ...payload, createdAt: now });
    await writeAuditLog("staff_invited", { userId: ref.id, email, role: input.role });
    return ref.id;
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.WRITE, "users"));
  }
}

// ============================================================
// RIDERS, ASSIGNMENTS, PAYOUTS, CASH DEPOSITS, ISSUES, SETTINGS
// ============================================================
export function subscribeRiders(
  onData: (riders: RawRiderDoc[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "riders"),
    (snap) => {
      const list = snap.docs.map((d) => normalizeRiderDoc(d.id, d.data() as Record<string, any>));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "riders"))
  );
}

export function subscribeOrderAssignments(
  onData: (rows: (AssignmentRow & { orderId: string })[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "order_assignments"),
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const x = d.data() as Record<string, any>;
          return {
            id: d.id,
            orderId: String(x.orderId || ""),
            riderId: String(x.riderId || ""),
            riderName: String(x.riderName || "Rider"),
            riderAmountPaise: readPaise(x.riderAmountPaise, x.riderAmount),
            status: (x.status || "offered") as AssignmentRow["status"],
            declineReason: String(x.declineReason || ""),
            offeredAt: toIso(x.offeredAt ?? x.createdAt),
            expiresAt: toIso(x.expiresAt ?? x.offeredAt ?? x.createdAt),
            respondedAt: toIsoOrNull(x.respondedAt),
          };
        })
        .sort((a, b) => Date.parse(b.offeredAt) - Date.parse(a.offeredAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "order_assignments"))
  );
}

export interface RiderLedgerEntry {
  id: string;
  riderId: string;
  amountPaise: number;
  note: string;
  at: string;
}

export function subscribeRiderPayouts(
  onData: (rows: RiderLedgerEntry[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "rider_payouts"),
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const x = d.data() as Record<string, any>;
          return {
            id: d.id,
            riderId: String(x.riderId || ""),
            amountPaise: readPaise(x.amountPaise, x.amount),
            note: String(x.note || ""),
            at: toIso(x.createdAt ?? x.at),
          };
        })
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "rider_payouts"))
  );
}

export function subscribeRiderCashDeposits(
  onData: (rows: RiderLedgerEntry[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "rider_cash_deposits"),
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const x = d.data() as Record<string, any>;
          return {
            id: d.id,
            riderId: String(x.riderId || ""),
            amountPaise: readPaise(x.amountPaise, x.amount),
            note: String(x.note || ""),
            at: toIso(x.createdAt ?? x.at),
          };
        })
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "rider_cash_deposits"))
  );
}

export function subscribeRiderIssues(
  onData: (rows: RiderIssueRow[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "rider_issues"),
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const x = d.data() as Record<string, any>;
          return {
            id: d.id,
            riderId: String(x.riderId || ""),
            riderName: String(x.riderName || "Rider"),
            category: String(x.category || "General"),
            description: String(x.description || ""),
            status: (x.status === "resolved" ? "resolved" : "open") as "open" | "resolved",
            resolutionNote: String(x.resolutionNote || ""),
            createdAt: toIso(x.createdAt),
            resolvedAt: toIsoOrNull(x.resolvedAt),
          };
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "rider_issues"))
  );
}

export interface RiderSettingsDoc {
  defaultPaise: number;
  offerSeconds: number;
}

export function subscribeRiderSettings(
  onData: (cfg: RiderSettingsDoc) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, "settings", "riders"),
    (snap) => {
      const d = snap.exists() ? (snap.data() as Record<string, any>) : {};
      onData({
        defaultPaise: readNum(d.defaultPaise) ?? RULES.defaultRiderRatePaise,
        offerSeconds: readNum(d.offerSeconds) ?? RULES.defaultOfferSeconds,
      });
    },
    (err) => onError?.(logFirestoreError(err, OperationType.GET, "settings/riders"))
  );
}

export async function saveRiderSettings(cfg: RiderSettingsDoc): Promise<void> {
  try {
    await setDoc(
      doc(db, "settings", "riders"),
      {
        defaultPaise: Math.max(0, Math.round(cfg.defaultPaise)),
        offerSeconds: Math.max(15, Math.min(600, Math.round(cfg.offerSeconds))),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    await writeAuditLog("rider_settings_updated", { ...cfg });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.WRITE, "settings/riders"));
  }
}

export async function approveRiderApplication(riderId: string, perDeliveryPaise?: number): Promise<void> {
  const now = new Date().toISOString();
  try {
    const update: Record<string, unknown> = {
      status: "approved",
      rejectReason: "",
      blocked: false,
      isBlocked: false,
      reviewedAt: now,
      updatedAt: now,
    };
    if (typeof perDeliveryPaise === "number" && perDeliveryPaise > 0) {
      update.perDeliveryPaise = Math.round(perDeliveryPaise);
    }
    await setDoc(doc(db, "riders", riderId), update, { merge: true });
    await setDoc(doc(db, "users", riderId), { role: "rider", blocked: false, isBlocked: false, updatedAt: now }, { merge: true }).catch(() => {});
    await writeAuditLog("rider_approved", { riderId, perDeliveryPaise });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `riders/${riderId}`));
  }
}

export async function rejectRiderApplication(riderId: string, reason: string): Promise<void> {
  const now = new Date().toISOString();
  try {
    await setDoc(
      doc(db, "riders", riderId),
      { status: "rejected", rejectReason: reason.trim(), reviewedAt: now, updatedAt: now },
      { merge: true }
    );
    await writeAuditLog("rider_rejected", { riderId, reason: reason.trim() });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `riders/${riderId}`));
  }
}

export async function updateRiderRate(riderId: string, perDeliveryPaise: number): Promise<void> {
  try {
    await setDoc(
      doc(db, "riders", riderId),
      { perDeliveryPaise: Math.max(0, Math.round(perDeliveryPaise)), updatedAt: new Date().toISOString() },
      { merge: true }
    );
    await writeAuditLog("rider_rate_updated", { riderId, perDeliveryPaise });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `riders/${riderId}`));
  }
}

export async function setRiderSuspended(riderId: string, suspended: boolean): Promise<void> {
  const now = new Date().toISOString();
  try {
    const patch: Record<string, unknown> = {
      blocked: suspended,
      isBlocked: suspended,
      updatedAt: now,
    };
    if (suspended) patch.online = false;
    await setDoc(doc(db, "riders", riderId), patch, { merge: true });
    await setDoc(doc(db, "users", riderId), { blocked: suspended, isBlocked: suspended, updatedAt: now }, { merge: true }).catch(() => {});
    await writeAuditLog(suspended ? "rider_suspended" : "rider_reinstated", { riderId });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `riders/${riderId}`));
  }
}

export async function recordRiderPayout(riderId: string, amountPaise: number, note: string): Promise<void> {
  if (amountPaise <= 0) throw new Error("Enter a valid payout amount.");
  try {
    await addDoc(collection(db, "rider_payouts"), {
      riderId,
      amountPaise: Math.round(amountPaise),
      note: note.trim(),
      createdAt: new Date().toISOString(),
      recordedBy: currentActor?.id || auth.currentUser?.uid || null,
    });
    await writeAuditLog("rider_payout_recorded", { riderId, amountPaise });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.CREATE, "rider_payouts"));
  }
}

export async function recordRiderCashDeposit(riderId: string, amountPaise: number, note: string): Promise<void> {
  if (amountPaise <= 0) throw new Error("Enter a valid deposit amount.");
  try {
    await addDoc(collection(db, "rider_cash_deposits"), {
      riderId,
      amountPaise: Math.round(amountPaise),
      note: note.trim(),
      createdAt: new Date().toISOString(),
      recordedBy: currentActor?.id || auth.currentUser?.uid || null,
    });
    await writeAuditLog("rider_cash_deposit_recorded", { riderId, amountPaise });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.CREATE, "rider_cash_deposits"));
  }
}

export async function resolveRiderIssue(issueId: string, note: string): Promise<void> {
  const now = new Date().toISOString();
  try {
    await setDoc(
      doc(db, "rider_issues", issueId),
      { status: "resolved", resolutionNote: note.trim(), resolvedAt: now, updatedAt: now },
      { merge: true }
    );
    await writeAuditLog("rider_issue_resolved", { issueId });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `rider_issues/${issueId}`));
  }
}

export async function assignOrderToRider(input: {
  orderId: string;
  rider: { id: string; name: string; phone?: string };
  amountPaise: number;
  offerSeconds?: number;
}): Promise<void> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (input.offerSeconds || RULES.defaultOfferSeconds) * 1000).toISOString();
  const nowIso = now.toISOString();
  const amount = Math.max(0, Math.round(input.amountPaise || RULES.defaultRiderRatePaise));
  try {
    const orderSnap = await getDoc(doc(db, "orders", input.orderId));
    if (!orderSnap.exists()) throw new Error("Order not found.");
    const cur = normalizeOrder(orderSnap.id, orderSnap.data() as Record<string, any>);
    if (["pending_payment", "failed", "cancelled"].includes(cur.status)) {
      throw new Error("Cannot assign a rider to an unpaid, failed, or cancelled order.");
    }
    if (!cur.paid && cur.paymentMethod !== "cod") {
      throw new Error("Verify online payment before assigning a rider.");
    }

    await updateDoc(doc(db, "orders", input.orderId), {
      riderId: input.rider.id,
      riderName: input.rider.name,
      riderPhone: input.rider.phone || "",
      riderAmountPaise: amount,
      updatedAt: nowIso,
    });
    await addDoc(collection(db, "order_assignments"), {
      orderId: input.orderId,
      riderId: input.rider.id,
      riderName: input.rider.name,
      riderAmountPaise: amount,
      status: "accepted",
      declineReason: "",
      offeredAt: nowIso,
      expiresAt,
      respondedAt: nowIso,
    });
    await writeAuditLog("order_assigned_rider", { orderId: input.orderId, riderId: input.rider.id, amountPaise: amount });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes("Cannot assign a rider") ||
        err.message.includes("Verify online payment") ||
        err.message.includes("Order not found"))
    ) {
      throw err;
    }
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `orders/${input.orderId}`));
  }
}

export async function unassignOrderRider(orderId: string, activeAssignmentId?: string): Promise<void> {
  const now = new Date().toISOString();
  try {
    await updateDoc(doc(db, "orders", orderId), {
      riderId: null,
      riderName: null,
      riderPhone: null,
      updatedAt: now,
    });
    if (activeAssignmentId && activeAssignmentId !== "direct") {
      await setDoc(doc(db, "order_assignments", activeAssignmentId), { status: "cancelled", respondedAt: now }, { merge: true }).catch(() => {});
    }
    await writeAuditLog("order_unassigned_rider", { orderId });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`));
  }
}

// ============================================================
// NOTIFICATIONS, POPUP CAMPAIGNS, COUPONS (Marketing)
// ============================================================
export function subscribeNotifications(
  onData: (items: NotificationItem[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "notifications"),
    (snap) => {
      const list: NotificationItem[] = snap.docs
        .map((d) => {
          const x = d.data() as Record<string, any>;
          const rawAud = String(x.audience || x.targetRole || "all").toLowerCase();
          const audience: NotificationAudience =
            rawAud === "riders" || rawAud === "rider"
              ? "riders"
              : rawAud === "customers" || rawAud === "customer"
                ? "customers"
                : rawAud === "one" || rawAud === "user"
                  ? "one"
                  : "all";
          return {
            id: d.id,
            audience,
            targetUserId: x.targetUserId || x.userId || null,
            targetPhone: x.targetPhone || null,
            title: String(x.title || ""),
            body: String(x.body || x.message || ""),
            sentCount: Math.max(0, Math.round(readNum(x.sentCount) ?? 0)),
            createdAt: toIso(x.createdAt),
          };
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 60);
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "notifications"))
  );
}

export async function publishNotification(input: {
  audience: NotificationAudience;
  title: string;
  body: string;
  targetUserId?: string | null;
  targetPhone?: string | null;
  sentCount: number;
}): Promise<string> {
  const now = new Date().toISOString();
  const targetRole =
    input.audience === "customers"
      ? "customer"
      : input.audience === "riders"
        ? "rider"
        : input.audience === "one"
          ? "user"
          : "all";
  try {
    const ref = await addDoc(collection(db, "notifications"), {
      audience: input.audience,
      targetRole,
      targetUserId: input.targetUserId || null,
      userId: input.targetUserId || null,
      targetPhone: input.targetPhone || null,
      title: input.title.trim(),
      body: input.body.trim(),
      message: input.body.trim(),
      sentCount: input.sentCount,
      sentBy: currentActor?.id || auth.currentUser?.uid || null,
      createdAt: now,
      createdAtMs: Date.now(),
    });
    await writeAuditLog("notification_sent", { audience: input.audience, sentCount: input.sentCount });
    return ref.id;
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.CREATE, "notifications"));
  }
}

export function subscribeCoupons(
  onData: (items: AdminCoupon[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "coupons"),
    (snap) => {
      const list: AdminCoupon[] = snap.docs
        .map((d) => {
          const x = d.data() as Record<string, any>;
          const discountType: AdminCoupon["discountType"] =
            x.discountType === "fixed" ? "fixed" : "percentage";
          return {
            code: String(x.code || d.id).toUpperCase(),
            discountType,
            discountValue: Math.max(0, Math.round(readNum(x.discountValue ?? x.percentOff) ?? 0)),
            maxDiscountPaise: readPaise(x.maxDiscountPaise, x.maxDiscount),
            minOrderPaise: readPaise(x.minOrderPaise, x.minOrder),
            maxRedemptions: Math.max(1, Math.round(readNum(x.maxRedemptions) ?? 100)),
            redeemedCount: Math.max(0, Math.round(readNum(x.redeemedCount) ?? 0)),
            expiresAt: toIso(x.expiresAt),
            active: x.active !== false,
          };
        })
        .sort((a, b) => Number(b.active) - Number(a.active) || Date.parse(b.expiresAt) - Date.parse(a.expiresAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "coupons"))
  );
}

export async function createCouponDoc(input: {
  code: string;
  discountType: "percentage" | "fixed";
  discountValue: number;
  maxDiscountPaise: number;
  minOrderPaise: number;
  maxRedemptions: number;
  expiresAt: string;
}): Promise<void> {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) throw new Error("Coupon code must be 3–20 alphanumeric characters.");
  if (input.discountType === "percentage" && input.discountValue > 50) {
    throw new Error("Percentage discount cannot exceed 50%.");
  }
  const ref = doc(db, "coupons", code);
  const existing = await getDoc(ref).catch(() => null);
  if (existing?.exists()) throw new Error("Coupon code already exists.");
  try {
    await setDoc(ref, {
      code,
      discountType: input.discountType,
      discountValue: Math.round(input.discountValue),
      maxDiscountPaise: Math.round(input.maxDiscountPaise),
      minOrderPaise: Math.round(input.minOrderPaise),
      maxRedemptions: Math.round(input.maxRedemptions),
      redeemedCount: 0,
      expiresAt: input.expiresAt,
      active: true,
      createdAt: new Date().toISOString(),
    });
    await writeAuditLog("coupon_created", { code });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.CREATE, `coupons/${code}`));
  }
}

export async function deactivateCouponDoc(code: string): Promise<void> {
  try {
    await setDoc(doc(db, "coupons", code), { active: false, updatedAt: new Date().toISOString() }, { merge: true });
    await writeAuditLog("coupon_deactivated", { code });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `coupons/${code}`));
  }
}

export function subscribePopups(
  onData: (items: PopupCampaign[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "popup_campaigns"),
    (snap) => {
      const list: PopupCampaign[] = snap.docs
        .map((d) => {
          const x = d.data() as Record<string, any>;
          return {
            id: d.id,
            tag: String(x.tag || ""),
            title: String(x.title || ""),
            description: String(x.description || ""),
            buttonText: String(x.buttonText || "Order Now"),
            imageUrl: String(x.imageUrl || ""),
            active: x.active !== false,
            createdAt: toIso(x.createdAt),
          };
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "popup_campaigns"))
  );
}

export async function createPopupCampaign(input: {
  tag: string;
  title: string;
  description: string;
  buttonText: string;
  imageUrl: string;
}): Promise<string> {
  try {
    const ref = await addDoc(collection(db, "popup_campaigns"), {
      tag: input.tag.trim(),
      title: input.title.trim(),
      description: input.description.trim(),
      buttonText: input.buttonText.trim(),
      imageUrl: input.imageUrl.trim(),
      active: true,
      createdAt: new Date().toISOString(),
      createdBy: currentActor?.id || auth.currentUser?.uid || null,
    });
    await writeAuditLog("popup_created", { popupId: ref.id, title: input.title.trim() });
    return ref.id;
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.CREATE, "popup_campaigns"));
  }
}

export async function togglePopupCampaign(id: string, active: boolean): Promise<void> {
  try {
    await setDoc(doc(db, "popup_campaigns", id), { active, updatedAt: new Date().toISOString() }, { merge: true });
    await writeAuditLog("popup_updated", { popupId: id, active });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `popup_campaigns/${id}`));
  }
}

export async function deletePopupCampaign(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, "popup_campaigns", id));
    await writeAuditLog("popup_deleted", { popupId: id });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.DELETE, `popup_campaigns/${id}`));
  }
}

// ============================================================
// REVIEWS, PAYMENTS, RESTAURANT SETTINGS
// ============================================================
export function subscribeReviews(
  onData: (items: AdminReview[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "reviews"),
    (snap) => {
      const list: AdminReview[] = snap.docs
        .map((d) => {
          const x = d.data() as Record<string, any>;
          return {
            id: d.id,
            orderId: String(x.orderId || ""),
            customerName: String(x.customerName || "Customer"),
            rating: Math.max(1, Math.min(5, Math.round(readNum(x.rating) ?? 5))),
            comment: String(x.comment || ""),
            reply: x.reply ? String(x.reply) : null,
            hidden: Boolean(x.hidden),
            createdAt: toIso(x.createdAt),
          };
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "reviews"))
  );
}

export async function updateReviewDoc(id: string, patch: { hidden?: boolean; reply?: string }): Promise<void> {
  try {
    await setDoc(doc(db, "reviews", id), { ...patch, updatedAt: new Date().toISOString() }, { merge: true });
    await writeAuditLog("review_updated", { reviewId: id, ...patch });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `reviews/${id}`));
  }
}

export interface RawPaymentDoc {
  id: string;
  orderId: string;
  amountPaise: number;
  createdAt: string;
  refundId: string | null;
  refundedAt: string | null;
}

export function subscribePayments(
  onData: (items: RawPaymentDoc[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, "payments"),
    (snap) => {
      const list: RawPaymentDoc[] = snap.docs
        .map((d) => {
          const x = d.data() as Record<string, any>;
          return {
            id: String(x.providerPaymentId || d.id),
            orderId: String(x.orderId || ""),
            amountPaise: readPaise(x.amountPaise, x.amount),
            createdAt: toIso(x.createdAt),
            refundId: x.refundId ? String(x.refundId) : null,
            refundedAt: toIsoOrNull(x.refundedAt),
          };
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "payments"))
  );
}

export async function markPaymentRefunded(paymentId: string, refundId: string): Promise<void> {
  try {
    await setDoc(
      doc(db, "payments", paymentId),
      { refundId, refundedAt: new Date().toISOString() },
      { merge: true }
    );
    await writeAuditLog("payment_refunded", { paymentId, refundId });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `payments/${paymentId}`));
  }
}

const DEFAULT_SETTINGS: RestaurantSettings = {
  restaurantOpen: true,
  autoAcceptOrders: false,
  orderSoundEnabled: true,
  restaurantName: "EasyEats Kitchen",
  restaurantPhone: "",
  restaurantAddress: "",
};

export function subscribeRestaurantSettings(
  onData: (settings: RestaurantSettings) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, "settings", "restaurant"),
    (snap) => {
      if (!snap.exists()) {
        onData(DEFAULT_SETTINGS);
        return;
      }
      const d = snap.data() as Record<string, any>;
      onData({
        restaurantOpen: d.restaurantOpen !== false,
        autoAcceptOrders: Boolean(d.autoAcceptOrders),
        orderSoundEnabled: d.orderSoundEnabled !== false,
        restaurantName: String(d.restaurantName || DEFAULT_SETTINGS.restaurantName),
        restaurantPhone: String(d.restaurantPhone || ""),
        restaurantAddress: String(d.restaurantAddress || ""),
      });
    },
    (err) => onError?.(logFirestoreError(err, OperationType.GET, "settings/restaurant"))
  );
}

export async function saveRestaurantSettings(settings: RestaurantSettings): Promise<void> {
  try {
    await setDoc(
      doc(db, "settings", "restaurant"),
      {
        restaurantOpen: Boolean(settings.restaurantOpen),
        autoAcceptOrders: Boolean(settings.autoAcceptOrders),
        orderSoundEnabled: Boolean(settings.orderSoundEnabled),
        restaurantName: settings.restaurantName.trim(),
        restaurantPhone: settings.restaurantPhone.trim(),
        restaurantAddress: settings.restaurantAddress.trim(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    await writeAuditLog("settings_updated", { restaurantOpen: settings.restaurantOpen });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.WRITE, "settings/restaurant"));
  }
}

// ============================================================
// ANALYTICS COMPUTATIONS (Dashboard, Customers, Riders)
// ============================================================
export function computeDashboardData(
  orders: OrderDetail[],
  users: DirectoryUser[],
  riders: RawRiderDoc[],
  payments: RawPaymentDoc[],
  days: number
): DashboardData {
  const nowMs = Date.now();
  const curStart = nowMs - days * 86400_000;
  const prevStart = nowMs - days * 2 * 86400_000;

  const statsForRange = (fromMs: number, toMs: number) => {
    let count = 0;
    let delivered = 0;
    let cancelled = 0;
    let revenue = 0;
    for (const o of orders) {
      const ts = Date.parse(o.createdAt);
      if (ts < fromMs || ts >= toMs) continue;
      if (o.status !== "pending_payment") count++;
      if (o.status === "delivered") {
        delivered++;
        revenue += o.totalPaise;
      }
      if (o.status === "cancelled" || o.status === "failed") cancelled++;
    }
    return { orders: count, delivered, cancelled, revenue };
  };

  const current = statsForRange(curStart, nowMs + 60_000);
  const previous = statsForRange(prevStart, curStart);

  const IST_OFFSET_MS = 5.5 * 3600_000;
  const nowIst = new Date(nowMs + IST_OFFSET_MS);
  const dayKeys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate() - i));
    dayKeys.push(d.toISOString().slice(0, 10));
  }
  const byDay = new Map<string, { orders: number; revenue: number }>();
  for (const k of dayKeys) byDay.set(k, { orders: 0, revenue: 0 });

  const itemTotals = new Map<string, { qty: number; revenue: number }>();

  for (const o of orders) {
    const ts = Date.parse(o.createdAt);
    if (ts >= curStart) {
      const istKey = new Date(ts + IST_OFFSET_MS).toISOString().slice(0, 10);
      const bucket = byDay.get(istKey);
      if (bucket) {
        if (o.status !== "pending_payment") bucket.orders += 1;
        if (o.status === "delivered") bucket.revenue += o.totalPaise;
      }
      if (o.status === "delivered" && o.items) {
        for (const it of o.items) {
          const prev = itemTotals.get(it.name) || { qty: 0, revenue: 0 };
          prev.qty += it.qty;
          prev.revenue += it.unitPricePaise * it.qty;
          itemTotals.set(it.name, prev);
        }
      }
    }
  }

  const series = dayKeys.map((day) => ({
    day,
    orders: byDay.get(day)?.orders || 0,
    revenue: byDay.get(day)?.revenue || 0,
  }));

  const top = Array.from(itemTotals.entries())
    .map(([name, v]) => ({ name, qty: v.qty, revenue: v.revenue }))
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
    .slice(0, 6);

  const approvedRiders = riders.filter((r) => r.status !== "pending" && r.status !== "rejected" && !r.blocked);
  const onlineRiders = approvedRiders.filter((r) => r.online).length;

  const customerUsers = users.filter((u) => u.role === "customer");
  const newInPeriod = customerUsers.filter((u) => Date.parse(u.createdAt) >= curStart).length;

  const awaiting = orders.filter((o) => o.status === "placed" && (o.paid || o.paymentMethod === "cod")).length;
  const pendingUpi = orders.filter((o) => o.manualVerificationStatus === "PENDING_VERIFICATION").length;
  const review = orders.filter((o) => o.status === "under_review").length;
  const active = orders.filter((o) => ["accepted", "preparing", "out_for_delivery"].includes(o.status)).length;

  const orderById = new Map(orders.map((o) => [o.id, o]));
  const refundsDueFromPayments = payments.filter((p) => {
    const ord = orderById.get(p.orderId);
    return ord?.status === "cancelled" && !p.refundedAt;
  }).length;
  const refundsDueFromOrders =
    payments.length > 0
      ? refundsDueFromPayments
      : orders.filter((o) => o.status === "cancelled" && o.paymentMethod === "online" && o.paid).length;

  return {
    current,
    previous,
    series,
    top,
    riders: { online: onlineRiders, total: approvedRiders.length },
    customers: { total: customerUsers.length, newInPeriod },
    queue: { awaiting, pendingUpi, review, active, refundsDue: refundsDueFromOrders },
  };
}

export function buildCustomersList(users: DirectoryUser[], orders: OrderDetail[]): AdminCustomer[] {
  const stats = new Map<string, { orders: number; spentPaise: number }>();
  for (const o of orders) {
    if (!o.userId) continue;
    const prev = stats.get(o.userId) || { orders: 0, spentPaise: 0 };
    if (o.status !== "pending_payment") prev.orders += 1;
    if (o.status === "delivered") prev.spentPaise += o.totalPaise;
    stats.set(o.userId, prev);
  }
  return users
    .filter((u) => u.role === "customer")
    .map((u) => {
      const s = stats.get(u.id) || { orders: 0, spentPaise: 0 };
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone || "—",
        joinedAt: u.createdAt,
        blocked: u.blocked,
        orders: s.orders,
        spentPaise: s.spentPaise,
      };
    });
}

export function buildPaymentsList(payments: RawPaymentDoc[], orders: OrderDetail[]): AdminPayment[] {
  const orderMap = new Map(orders.map((o) => [o.id, o]));
  return payments.map((p) => {
    const ord = orderMap.get(p.orderId);
    const orderStatus: OrderStatus = ord?.status || "placed";
    const orderTotalPaise = ord?.totalPaise ?? p.amountPaise;
    return {
      id: p.id,
      orderId: p.orderId,
      amountPaise: p.amountPaise,
      createdAt: p.createdAt,
      refundId: p.refundId,
      refundedAt: p.refundedAt,
      orderStatus,
      orderTotalPaise,
      refundDue: orderStatus === "cancelled" && !p.refundedAt,
      mismatch: p.amountPaise !== orderTotalPaise,
    };
  });
}

export function computeRiderApplications(riders: RawRiderDoc[]): RiderApplication[] {
  return riders
    .map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone || "—",
      email: r.email,
      city: r.city,
      vehicle: {
        type: r.vehicleType,
        model: r.vehicleModel,
        number: r.vehicleNumber,
        license: r.licenseNumber,
      },
      zones: r.zones,
      status: r.status,
      rejectReason: r.rejectReason,
      appliedAt: r.appliedAt,
      reviewedAt: r.reviewedAt,
      blocked: r.blocked,
    }))
    .sort((a, b) => Date.parse(b.appliedAt) - Date.parse(a.appliedAt));
}

export function computeFleetAnalytics(
  riders: RawRiderDoc[],
  orders: OrderDetail[],
  assignments: (AssignmentRow & { orderId: string })[],
  payouts: RiderLedgerEntry[],
  deposits: RiderLedgerEntry[],
  issues: RiderIssueRow[],
  defaultRatePaise: number,
  fromIso: string,
  toIsoStr: string
): FleetAnalytics {
  const fromMs = Date.parse(fromIso);
  const toMs = Date.parse(toIsoStr);
  const approved = riders.filter((r) => r.status === "approved");

  const fleetRiders: FleetRider[] = approved
    .map((r) => {
      const ratePaise = r.perDeliveryPaise ?? defaultRatePaise;
      const riderOrders = orders.filter((o) => o.riderId === r.id);
      const rangeOrders = riderOrders.filter((o) => {
        const ts = Date.parse(o.updatedAt || o.createdAt);
        return ts >= fromMs && ts <= toMs;
      });
      const active = riderOrders.filter((o) => o.status === "out_for_delivery" || o.status === "preparing").length;
      const delivered = rangeOrders.filter((o) => o.status === "delivered").length;
      const failed = rangeOrders.filter((o) => o.status === "failed").length;
      const totalDeliveredAllTime = riderOrders.filter((o) => o.status === "delivered").length;

      const earnedRange = delivered * ratePaise;
      const earnedAllTime = totalDeliveredAllTime * ratePaise;
      const collectionRange = rangeOrders.filter((o) => o.status === "delivered").reduce((s, o) => s + o.totalPaise, 0);
      const codRange = rangeOrders
        .filter((o) => o.status === "delivered" && o.paymentMethod === "cod")
        .reduce((s, o) => s + o.totalPaise, 0);
      const codAllTime = riderOrders
        .filter((o) => o.status === "delivered" && o.paymentMethod === "cod")
        .reduce((s, o) => s + o.totalPaise, 0);

      const paidAllTime = payouts.filter((p) => p.riderId === r.id).reduce((s, p) => s + p.amountPaise, 0);
      const depositedAllTime = deposits.filter((d) => d.riderId === r.id).reduce((s, d) => s + d.amountPaise, 0);

      const riderAssigns = assignments.filter((a) => {
        if (a.riderId !== r.id) return false;
        const ts = Date.parse(a.offeredAt);
        return ts >= fromMs && ts <= toMs;
      });
      const offered = riderAssigns.length;
      const accepted = riderAssigns.filter((a) => a.status === "accepted" || a.status === "completed").length;
      const declined = riderAssigns.filter((a) => a.status === "declined").length;
      const expired = riderAssigns.filter((a) => a.status === "expired").length;

      return {
        id: r.id,
        name: r.name,
        phone: r.phone || "—",
        city: r.city,
        vehicle: [r.vehicleType, r.vehicleModel, r.vehicleNumber].filter(Boolean).join(" "),
        blocked: r.blocked,
        online: r.online && !r.blocked,
        lat: r.lat,
        lng: r.lng,
        lastSeenAt: r.lastSeenAt,
        ratePaise,
        active,
        delivered,
        failed,
        earnedPaise: earnedRange,
        codCollectedPaise: codRange,
        collectionPaise: collectionRange,
        onlineMinutes: 0,
        offered,
        accepted,
        declined,
        expired,
        rating: null,
        ratingCount: 0,
        balanceDuePaise: Math.max(0, earnedAllTime - paidAllTime),
        cashInHandPaise: Math.max(0, codAllTime - depositedAllTime),
      };
    })
    .sort((a, b) => Number(b.online) - Number(a.online) || b.delivered - a.delivered || a.name.localeCompare(b.name));

  return {
    from: fromIso,
    to: toIsoStr,
    totals: {
      riders: fleetRiders.length,
      online: fleetRiders.filter((r) => r.online).length,
      delivered: fleetRiders.reduce((s, r) => s + r.delivered, 0),
      earnedPaise: fleetRiders.reduce((s, r) => s + r.earnedPaise, 0),
      collectionPaise: fleetRiders.reduce((s, r) => s + r.collectionPaise, 0),
      cashInHandPaise: fleetRiders.reduce((s, r) => s + r.cashInHandPaise, 0),
      balanceDuePaise: fleetRiders.reduce((s, r) => s + r.balanceDuePaise, 0),
      onlineMinutes: fleetRiders.reduce((s, r) => s + r.onlineMinutes, 0),
      pendingApplications: riders.filter((r) => r.status === "pending").length,
      openIssues: issues.filter((i) => i.status === "open").length,
    },
    riders: fleetRiders,
  };
}

export function computeRiderDetail(
  rider: RawRiderDoc,
  orders: OrderDetail[],
  assignments: (AssignmentRow & { orderId: string })[],
  payouts: RiderLedgerEntry[],
  deposits: RiderLedgerEntry[],
  issues: RiderIssueRow[],
  defaultRatePaise: number,
  fromIso: string,
  toIsoStr: string
): RiderDetail {
  const fromMs = Date.parse(fromIso);
  const toMs = Date.parse(toIsoStr);
  const ratePaise = rider.perDeliveryPaise ?? defaultRatePaise;
  const riderOrders = orders.filter((o) => o.riderId === rider.id);
  const deliveredAll = riderOrders.filter((o) => o.status === "delivered");
  const deliveredRange = deliveredAll.filter((o) => {
    const ts = Date.parse(o.updatedAt || o.createdAt);
    return ts >= fromMs && ts <= toMs;
  });

  const earnedAll = deliveredAll.length * ratePaise;
  const codAll = deliveredAll.filter((o) => o.paymentMethod === "cod").reduce((s, o) => s + o.totalPaise, 0);
  const riderPayouts = payouts.filter((p) => p.riderId === rider.id);
  const riderDeposits = deposits.filter((d) => d.riderId === rider.id);
  const paidAll = riderPayouts.reduce((s, p) => s + p.amountPaise, 0);
  const depositedAll = riderDeposits.reduce((s, d) => s + d.amountPaise, 0);

  const IST_OFFSET_MS = 5.5 * 3600_000;
  const byDay = new Map<string, { delivered: number; earnedPaise: number; codPaise: number; onlineMinutes: number }>();
  for (const o of deliveredRange) {
    const day = new Date(Date.parse(o.updatedAt || o.createdAt) + IST_OFFSET_MS).toISOString().slice(0, 10);
    const cur = byDay.get(day) || { delivered: 0, earnedPaise: 0, codPaise: 0, onlineMinutes: 0 };
    cur.delivered += 1;
    cur.earnedPaise += ratePaise;
    if (o.paymentMethod === "cod") cur.codPaise += o.totalPaise;
    byDay.set(day, cur);
  }
  const series = Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, v]) => ({ day, ...v }));

  return {
    from: fromIso,
    to: toIsoStr,
    rider: {
      id: rider.id,
      name: rider.name,
      phone: rider.phone || "—",
      email: rider.email,
      city: rider.city,
      vehicle: {
        type: rider.vehicleType,
        model: rider.vehicleModel,
        number: rider.vehicleNumber,
        license: rider.licenseNumber,
      },
      zones: rider.zones,
      status: rider.status,
      blocked: rider.blocked,
      online: rider.online && !rider.blocked,
      lat: rider.lat,
      lng: rider.lng,
      lastSeenAt: rider.lastSeenAt,
      joinedAt: rider.appliedAt,
      ratePaise,
      rating: null,
      ratingCount: 0,
    },
    range: {
      delivered: deliveredRange.length,
      earnedPaise: deliveredRange.length * ratePaise,
      codCollectedPaise: deliveredRange.filter((o) => o.paymentMethod === "cod").reduce((s, o) => s + o.totalPaise, 0),
      onlineMinutes: 0,
    },
    balances: {
      earnedPaise: earnedAll,
      paidPaise: paidAll,
      balanceDuePaise: Math.max(0, earnedAll - paidAll),
      codCollectedPaise: codAll,
      depositedPaise: depositedAll,
      cashInHandPaise: Math.max(0, codAll - depositedAll),
    },
    series,
    recentDeliveries: deliveredAll.slice(0, 20).map((o) => ({
      orderId: o.id,
      shortId: o.id.slice(0, 8),
      deliveredAt: o.updatedAt || o.createdAt,
      totalPaise: o.totalPaise,
      earningPaise: ratePaise,
      codCollectedPaise: o.paymentMethod === "cod" ? o.totalPaise : 0,
      paymentType: o.paymentMethod.toUpperCase(),
    })),
    assignments: assignments
      .filter((a) => a.riderId === rider.id)
      .slice(0, 20)
      .map((a) => ({
        orderId: a.orderId,
        shortId: a.orderId.slice(0, 8),
        status: a.status,
        riderAmountPaise: a.riderAmountPaise,
        declineReason: a.declineReason,
        offeredAt: a.offeredAt,
      })),
    sessions: rider.sessions,
    payouts: riderPayouts,
    deposits: riderDeposits,
    paymentMethods: rider.paymentMethods,
    issues: issues.filter((i) => i.riderId === rider.id),
  };
}

export function buildOrderAssignmentInfo(
  order: OrderDetail,
  riders: RawRiderDoc[],
  orders: OrderDetail[],
  assignments: (AssignmentRow & { orderId: string })[],
  defaultRatePaise: number
): OrderAssignmentInfo {
  const canAssign =
    ["accepted", "preparing"].includes(order.status) &&
    (order.paid || order.paymentMethod === "cod");
  const orderHistory = assignments.filter((a) => a.orderId === order.id);
  const activeAssign = orderHistory.find((a) => a.status === "accepted" || a.status === "offered") || null;

  let current: AssignmentRow | null = activeAssign;
  if (!current && order.riderId) {
    current = {
      id: "direct",
      orderId: order.id,
      status: "accepted",
      riderId: order.riderId,
      riderName: order.riderName || riders.find((r) => r.id === order.riderId)?.name || "Assigned Rider",
      riderAmountPaise: defaultRatePaise,
      declineReason: "",
      offeredAt: order.updatedAt || order.createdAt,
      expiresAt: order.updatedAt || order.createdAt,
      respondedAt: order.updatedAt || order.createdAt,
    };
  }

  const eligibleRiders = riders
    .filter((r) => r.status === "approved" && !r.blocked)
    .map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      online: r.online,
      active: orders.filter((o) => o.riderId === r.id && ["preparing", "out_for_delivery"].includes(o.status)).length,
      ratePaise: r.perDeliveryPaise ?? defaultRatePaise,
    }))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.active - b.active || a.name.localeCompare(b.name));

  return {
    orderStatus: order.status,
    canAssign,
    current,
    history: orderHistory,
    riders: eligibleRiders,
  };
}

// ============================================================
// TARGETED USER NOTIFICATION HELPER
// ============================================================
export async function sendTargetedUserNotification(input: {
  userId: string;
  phone?: string | null;
  title: string;
  body: string;
}): Promise<string> {
  const uid = input.userId.trim();
  if (!uid) throw new Error("Customer does not have a linked account UID.");
  const now = new Date().toISOString();
  try {
    const ref = await addDoc(collection(db, "notifications"), {
      audience: "one",
      targetRole: "user",
      targetUserId: uid,
      userId: uid,
      targetPhone: input.phone || null,
      title: input.title.trim(),
      body: input.body.trim(),
      message: input.body.trim(),
      sentCount: 1,
      sentBy: currentActor?.id || auth.currentUser?.uid || null,
      createdAt: now,
      createdAtMs: Date.now(),
    });
    await writeAuditLog("user_notification_sent", { userId: uid, title: input.title.trim() });
    return ref.id;
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.CREATE, "notifications"));
  }
}

// ============================================================
// 1. TRAIN DELIVERY (train_deliveries)
// ============================================================
const TRAIN_STATUSES: TrainDeliveryStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
];

function normalizeTrainStatus(raw: unknown): TrainDeliveryStatus {
  const up = String(raw || "PENDING").trim().toUpperCase().replace(/\s+/g, "_");
  if ((TRAIN_STATUSES as string[]).includes(up)) return up as TrainDeliveryStatus;
  if (up === "PLACED" || up === "NEW") return "PENDING";
  if (up === "ACCEPTED") return "CONFIRMED";
  return "PENDING";
}

function normalizeTrainDelivery(id: string, d: Record<string, any>): TrainDelivery {
  const arrivalDate = String(d.arrivalDate || d.date || "");
  const arrivalTime = String(d.arrivalTime || d.time || "");
  const arrival = String(d.arrival || [arrivalDate, arrivalTime].filter(Boolean).join(" ") || "");
  return {
    id,
    userId: d.userId ? String(d.userId) : d.customerId ? String(d.customerId) : null,
    customerName: String(d.customerName || d.passengerName || d.name || "Passenger"),
    customerPhone: String(d.customerPhone || d.phone || ""),
    pnr: String(d.pnr || d.pnrNumber || ""),
    trainNumberOrName: String(d.trainNumberOrName || d.train || d.trainName || ""),
    stationName: String(d.stationName || d.station || ""),
    arrivalDate,
    arrivalTime,
    arrival,
    coach: String(d.coach || ""),
    seat: String(d.seat || d.berth || ""),
    status: normalizeTrainStatus(d.status),
    riderId: d.riderId ? String(d.riderId) : null,
    riderName: d.riderName ? String(d.riderName) : null,
    riderPhone: d.riderPhone ? String(d.riderPhone) : null,
    adminNote: String(d.adminNote || ""),
    createdAt: toIso(d.createdAt),
    updatedAt: toIsoOrNull(d.updatedAt),
  };
}

export function subscribeTrainDeliveries(
  onData: (rows: TrainDelivery[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(collection(db, "train_deliveries"), orderBy("createdAt", "desc"));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeTrainDelivery(d.id, d.data() as Record<string, any>))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "train_deliveries"))
  );
}

export async function updateTrainDelivery(
  id: string,
  patch: {
    status?: TrainDeliveryStatus;
    adminNote?: string;
    riderId?: string | null;
    riderName?: string | null;
    riderPhone?: string | null;
  }
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.adminNote !== undefined) payload.adminNote = patch.adminNote.trim();
  if (patch.riderId !== undefined) payload.riderId = patch.riderId;
  if (patch.riderName !== undefined) payload.riderName = patch.riderName;
  if (patch.riderPhone !== undefined) payload.riderPhone = patch.riderPhone;

  try {
    await updateDoc(doc(db, "train_deliveries", id), payload);
    await writeAuditLog("train_delivery_updated", { deliveryId: id, ...patch });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `train_deliveries/${id}`));
  }
}

// ============================================================
// 2. TIFFIN SERVICE (tiffin_subscriptions)
// ============================================================
const TIFFIN_STATUSES: TiffinStatus[] = ["PENDING", "ACTIVE", "PAUSED", "COMPLETED", "CANCELLED"];
const TIFFIN_PAY_STATUSES: TiffinPaymentStatus[] = ["PENDING", "PAID", "REFUNDED"];

function normalizeTiffinStatus(raw: unknown): TiffinStatus {
  const up = String(raw || "PENDING").trim().toUpperCase();
  if ((TIFFIN_STATUSES as string[]).includes(up)) return up as TiffinStatus;
  return "PENDING";
}

function normalizePaymentStatus(raw: unknown, paid: boolean): TiffinPaymentStatus {
  const up = String(raw || (paid ? "PAID" : "PENDING")).trim().toUpperCase();
  if ((TIFFIN_PAY_STATUSES as string[]).includes(up)) return up as TiffinPaymentStatus;
  return paid ? "PAID" : "PENDING";
}

function normalizeTiffinSubscription(id: string, d: Record<string, any>): TiffinSubscription {
  const rawPlan = String(d.planId || "lunch").toLowerCase();
  const planId: TiffinPlanId = rawPlan === "dinner" ? "dinner" : rawPlan === "combo" ? "combo" : "lunch";
  const rawFood = String(d.foodType || "Veg").toLowerCase();
  const foodType: TiffinFoodType = rawFood.includes("non") ? "Non-Veg" : "Veg";
  const months = Math.max(1, Math.round(readNum(d.months) ?? 1));
  const totalPaiseRaw = readNum(d.totalPaise);
  const totalRupeesRaw = readNum(d.totalRupees);
  const totalPaise =
    totalPaiseRaw !== null
      ? Math.max(0, Math.round(totalPaiseRaw))
      : totalRupeesRaw !== null
        ? Math.max(0, Math.round(totalRupeesRaw * 100))
        : 0;
  const totalRupees = totalRupeesRaw !== null ? Math.round(totalRupeesRaw) : Math.round(totalPaise / 100);
  const pricePerMonthRaw = readNum(d.pricePerMonthPaise);
  const pricePerMonthPaise =
    pricePerMonthRaw !== null
      ? Math.max(0, Math.round(pricePerMonthRaw))
      : Math.round(totalPaise / Math.max(1, months));
  const paid = Boolean(d.paid) || String(d.paymentStatus || "").toUpperCase() === "PAID";

  return {
    id,
    userId: d.userId ? String(d.userId) : d.customerId ? String(d.customerId) : null,
    customerName: String(d.customerName || d.name || "Subscriber"),
    customerPhone: String(d.customerPhone || d.phone || ""),
    address: String(d.address || d.deliveryAddress || ""),
    planId,
    planName: String(d.planName || (planId === "combo" ? "Lunch + Dinner Combo" : planId === "dinner" ? "Dinner Tiffin" : "Lunch Tiffin")),
    foodType,
    startDate: String(d.startDate || ""),
    months,
    pricePerMonthPaise,
    totalPaise,
    totalRupees,
    paid,
    paymentStatus: normalizePaymentStatus(d.paymentStatus, paid),
    status: normalizeTiffinStatus(d.status),
    note: String(d.note || ""),
    adminNote: String(d.adminNote || ""),
    createdAt: toIso(d.createdAt),
    updatedAt: toIsoOrNull(d.updatedAt),
  };
}

export function subscribeTiffinSubscriptions(
  onData: (rows: TiffinSubscription[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(collection(db, "tiffin_subscriptions"), orderBy("createdAt", "desc"));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeTiffinSubscription(d.id, d.data() as Record<string, any>))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "tiffin_subscriptions"))
  );
}

export async function updateTiffinSubscription(
  id: string,
  patch: {
    status?: TiffinStatus;
    paid?: boolean;
    paymentStatus?: TiffinPaymentStatus;
    adminNote?: string;
  }
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.paid !== undefined) payload.paid = patch.paid;
  if (patch.paymentStatus !== undefined) payload.paymentStatus = patch.paymentStatus;
  if (patch.adminNote !== undefined) payload.adminNote = patch.adminNote.trim();

  try {
    await updateDoc(doc(db, "tiffin_subscriptions", id), payload);
    await writeAuditLog("tiffin_subscription_updated", { subscriptionId: id, ...patch });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `tiffin_subscriptions/${id}`));
  }
}

// ============================================================
// 3. SCHEDULE DELIVERY (scheduled_deliveries)
// ============================================================
const SCHEDULED_STATUSES: ScheduledDeliveryStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
];

function normalizeScheduledStatus(raw: unknown): ScheduledDeliveryStatus {
  const up = String(raw || "PENDING").trim().toUpperCase().replace(/\s+/g, "_");
  if ((SCHEDULED_STATUSES as string[]).includes(up)) return up as ScheduledDeliveryStatus;
  return "PENDING";
}

function normalizeScheduledDelivery(id: string, d: Record<string, any>): ScheduledDelivery {
  const rawDay = String(d.dayLabel || "").toLowerCase();
  const dayLabel: ScheduledDayLabel = rawDay === "tomorrow" ? "tomorrow" : "today";
  const rawPay = String(d.paymentMethod || "UPI").toLowerCase();
  const paymentMethod: ScheduledPaymentMethod =
    rawPay === "card" ? "Card" : rawPay === "wallet" ? "Wallet" : "UPI";
  const paid = Boolean(d.paid) || String(d.paymentStatus || "").toUpperCase() === "PAID";

  return {
    id,
    userId: d.userId ? String(d.userId) : d.customerId ? String(d.customerId) : null,
    customerName: String(d.customerName || d.name || "Customer"),
    customerPhone: String(d.customerPhone || d.phone || ""),
    address: String(d.address || d.deliveryAddress || ""),
    scheduledDate: String(d.scheduledDate || ""),
    dayLabel,
    scheduledTime: String(d.scheduledTime || ""),
    itemsSummary: String(d.itemsSummary || d.items || ""),
    paymentMethod,
    paid,
    paymentStatus: normalizePaymentStatus(d.paymentStatus, paid),
    status: normalizeScheduledStatus(d.status),
    riderId: d.riderId ? String(d.riderId) : null,
    riderName: d.riderName ? String(d.riderName) : null,
    riderPhone: d.riderPhone ? String(d.riderPhone) : null,
    note: String(d.note || ""),
    adminNote: String(d.adminNote || ""),
    createdAt: toIso(d.createdAt),
    updatedAt: toIsoOrNull(d.updatedAt),
  };
}

export function subscribeScheduledDeliveries(
  onData: (rows: ScheduledDelivery[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(collection(db, "scheduled_deliveries"), orderBy("scheduledDate", "asc"));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeScheduledDelivery(d.id, d.data() as Record<string, any>))
        .sort(
          (a, b) =>
            a.scheduledDate.localeCompare(b.scheduledDate) ||
            a.scheduledTime.localeCompare(b.scheduledTime) ||
            Date.parse(b.createdAt) - Date.parse(a.createdAt)
        );
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "scheduled_deliveries"))
  );
}

export async function updateScheduledDelivery(
  id: string,
  patch: {
    status?: ScheduledDeliveryStatus;
    paid?: boolean;
    paymentStatus?: TiffinPaymentStatus;
    adminNote?: string;
    riderId?: string | null;
    riderName?: string | null;
    riderPhone?: string | null;
  }
): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.paid !== undefined) payload.paid = patch.paid;
  if (patch.paymentStatus !== undefined) payload.paymentStatus = patch.paymentStatus;
  if (patch.adminNote !== undefined) payload.adminNote = patch.adminNote.trim();
  if (patch.riderId !== undefined) payload.riderId = patch.riderId;
  if (patch.riderName !== undefined) payload.riderName = patch.riderName;
  if (patch.riderPhone !== undefined) payload.riderPhone = patch.riderPhone;

  try {
    await updateDoc(doc(db, "scheduled_deliveries", id), payload);
    await writeAuditLog("scheduled_delivery_updated", { deliveryId: id, ...patch });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `scheduled_deliveries/${id}`));
  }
}

// ============================================================
// 4. REFER & EARN (referrals, settings/referral, users/{uid})
// ============================================================
const DEFAULT_REFERRAL_SETTINGS: ReferralSettings = {
  active: true,
  rewardPaise: 7500,
  minFirstOrderPaise: 19900,
  maxReferralsPerUser: 25,
};

const REFERRAL_STATUSES: ReferralStatus[] = [
  "LINKED_PENDING_ORDER",
  "ORDER_IN_PROGRESS",
  "CREDITED",
  "CANCELLED",
];

function normalizeReferralStatus(raw: unknown): ReferralStatus {
  const up = String(raw || "LINKED_PENDING_ORDER").trim().toUpperCase();
  if ((REFERRAL_STATUSES as string[]).includes(up)) return up as ReferralStatus;
  return "LINKED_PENDING_ORDER";
}

function normalizeReferral(id: string, d: Record<string, any>): ReferralRecord {
  return {
    id,
    referralCode: String(d.referralCode || "").trim().toUpperCase(),
    referrerUserId: d.referrerUserId ? String(d.referrerUserId) : null,
    referrerName: String(d.referrerName || ""),
    referredUserId: String(d.referredUserId || ""),
    referredUserName: String(d.referredUserName || "Customer"),
    referredPhoneMasked: String(d.referredPhoneMasked || ""),
    status: normalizeReferralStatus(d.status),
    rewardPaise: Math.max(0, Math.round(readNum(d.rewardPaise) ?? DEFAULT_REFERRAL_SETTINGS.rewardPaise)),
    qualifyingOrderId: d.qualifyingOrderId ? String(d.qualifyingOrderId) : null,
    qualifyingOrderNumber: d.qualifyingOrderNumber ? String(d.qualifyingOrderNumber) : null,
    creditedAt: toIsoOrNull(d.creditedAt),
    createdAt: toIso(d.createdAt),
    updatedAt: toIsoOrNull(d.updatedAt),
  };
}

export function subscribeReferrals(
  onData: (rows: ReferralRecord[]) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  const q = query(collection(db, "referrals"), orderBy("createdAt", "desc"));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeReferral(d.id, d.data() as Record<string, any>))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onData(list);
    },
    (err) => onError?.(logFirestoreError(err, OperationType.LIST, "referrals"))
  );
}

export function subscribeReferralSettings(
  onData: (cfg: ReferralSettings) => void,
  onError?: (msg: string) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, "settings", "referral"),
    (snap) => {
      if (!snap.exists()) {
        onData(DEFAULT_REFERRAL_SETTINGS);
        return;
      }
      const d = snap.data() as Record<string, any>;
      onData({
        active: d.active !== false,
        rewardPaise: Math.max(0, Math.round(readNum(d.rewardPaise) ?? DEFAULT_REFERRAL_SETTINGS.rewardPaise)),
        minFirstOrderPaise: Math.max(
          0,
          Math.round(readNum(d.minFirstOrderPaise) ?? DEFAULT_REFERRAL_SETTINGS.minFirstOrderPaise)
        ),
        maxReferralsPerUser: Math.max(
          1,
          Math.round(readNum(d.maxReferralsPerUser) ?? DEFAULT_REFERRAL_SETTINGS.maxReferralsPerUser)
        ),
      });
    },
    (err) => onError?.(logFirestoreError(err, OperationType.GET, "settings/referral"))
  );
}

export async function saveReferralSettings(cfg: ReferralSettings): Promise<void> {
  try {
    await setDoc(
      doc(db, "settings", "referral"),
      {
        active: Boolean(cfg.active),
        rewardPaise: Math.max(0, Math.round(cfg.rewardPaise)),
        minFirstOrderPaise: Math.max(0, Math.round(cfg.minFirstOrderPaise)),
        maxReferralsPerUser: Math.max(1, Math.round(cfg.maxReferralsPerUser)),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await writeAuditLog("referral_settings_updated", { ...cfg });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.WRITE, "settings/referral"));
  }
}

async function lookupReferrerByCode(code: string): Promise<{ uid: string; name: string } | null> {
  const cleanCode = code.trim();
  if (!cleanCode) return null;

  const exactSnap = await getDocs(query(collection(db, "users"), where("referralCode", "==", cleanCode)));
  if (!exactSnap.empty) {
    const uDoc = exactSnap.docs[0];
    const uData = uDoc.data() as Record<string, any>;
    return { uid: uDoc.id, name: String(uData.name || uData.displayName || uData.email || "User") };
  }

  const upperCode = cleanCode.toUpperCase();
  if (upperCode !== cleanCode) {
    const upperSnap = await getDocs(query(collection(db, "users"), where("referralCode", "==", upperCode)));
    if (!upperSnap.empty) {
      const uDoc = upperSnap.docs[0];
      const uData = uDoc.data() as Record<string, any>;
      return { uid: uDoc.id, name: String(uData.name || uData.displayName || uData.email || "User") };
    }
  }
  return null;
}

export async function matchReferralReferrer(
  referralId: string,
  referralCode: string
): Promise<{ referrerUserId: string; referrerName: string }> {
  try {
    const matched = await lookupReferrerByCode(referralCode);
    if (!matched) {
      throw new Error(`No user found with referral code "${referralCode}".`);
    }
    await updateDoc(doc(db, "referrals", referralId), {
      referrerUserId: matched.uid,
      referrerName: matched.name,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog("referral_matched", {
      referralId,
      referralCode,
      referrerUserId: matched.uid,
    });
    return { referrerUserId: matched.uid, referrerName: matched.name };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("No user found")) throw err;
    throw new Error(logFirestoreError(err, OperationType.UPDATE, `referrals/${referralId}`));
  }
}

export async function matchAllUnmatchedReferrals(referrals: ReferralRecord[]): Promise<number> {
  const unmatched = referrals.filter((r) => !r.referrerUserId && r.referralCode && r.status !== "CANCELLED");
  if (unmatched.length === 0) return 0;

  try {
    const usersSnap = await getDocs(collection(db, "users"));
    const byCode = new Map<string, { uid: string; name: string }>();
    for (const d of usersSnap.docs) {
      const u = d.data() as Record<string, any>;
      const code = String(u.referralCode || "").trim().toUpperCase();
      if (code) {
        byCode.set(code, { uid: d.id, name: String(u.name || u.displayName || u.email || "User") });
      }
    }

    const batch = writeBatch(db);
    let matchedCount = 0;
    for (const refItem of unmatched) {
      const hit = byCode.get(refItem.referralCode.trim().toUpperCase());
      if (hit) {
        batch.update(doc(db, "referrals", refItem.id), {
          referrerUserId: hit.uid,
          referrerName: hit.name,
          updatedAt: serverTimestamp(),
        });
        matchedCount += 1;
      }
    }
    if (matchedCount > 0) {
      await batch.commit();
      await writeAuditLog("referrals_batch_matched", { matchedCount });
    }
    return matchedCount;
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.UPDATE, "referrals"));
  }
}

export async function approveAndCreditReferral(referral: ReferralRecord): Promise<void> {
  if (referral.status === "CREDITED") throw new Error("This referral reward has already been credited.");
  if (referral.status === "CANCELLED") throw new Error("Cancelled referrals cannot be credited.");
  if (!referral.referredUserId) throw new Error("Referred user ID is missing.");

  let referrerUid = referral.referrerUserId;
  let referrerName = referral.referrerName;
  if (!referrerUid && referral.referralCode) {
    const matched = await lookupReferrerByCode(referral.referralCode);
    if (matched) {
      referrerUid = matched.uid;
      referrerName = matched.name;
    }
  }
  if (!referrerUid) {
    throw new Error("Referrer is not matched yet. Click 'Match Referrer' or ensure the code belongs to a registered user.");
  }
  if (referrerUid === referral.referredUserId) {
    throw new Error("Referrer and referred user cannot be the same account.");
  }

  const rewardPaise = Math.max(0, Math.round(referral.rewardPaise));
  if (rewardPaise <= 0) throw new Error("Reward amount must be greater than ₹0.");
  const rewardRsLabel = `₹${(rewardPaise / 100).toFixed(rewardPaise % 100 === 0 ? 0 : 2)}`;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const actorId = currentActor?.id || auth.currentUser?.uid || null;

  try {
    await runTransaction(db, async (tx) => {
      const refDocRef = doc(db, "referrals", referral.id);
      const refSnap = await tx.get(refDocRef);
      if (!refSnap.exists()) throw new Error("Referral record no longer exists.");
      const curStatus = String(refSnap.data()?.status || "").toUpperCase();
      if (curStatus === "CREDITED") throw new Error("This referral reward has already been credited.");
      if (curStatus === "CANCELLED") throw new Error("Cancelled referrals cannot be credited.");

      // 1) Mark referral as CREDITED
      tx.update(refDocRef, {
        status: "CREDITED",
        referrerUserId: referrerUid,
        referrerName,
        rewardPaise,
        creditedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 2) Credit referred customer wallet
      tx.set(
        doc(db, "users", referral.referredUserId),
        {
          walletBalancePaise: increment(rewardPaise),
          walletEarnedPaise: increment(rewardPaise),
          referralRewardPending: false,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      // 3) Credit referrer customer wallet & stats
      tx.set(
        doc(db, "users", referrerUid!),
        {
          walletBalancePaise: increment(rewardPaise),
          walletEarnedPaise: increment(rewardPaise),
          referralsCount: increment(1),
          referralEarnedPaise: increment(rewardPaise),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      // 4) Send notifications to both referrer and referred users
      const notifReferrerRef = doc(collection(db, "notifications"));
      const referrerBody = `You earned ${rewardRsLabel} wallet reward! Your friend ${referral.referredUserName} completed their referral.`;
      tx.set(notifReferrerRef, {
        audience: "one",
        targetRole: "user",
        targetUserId: referrerUid,
        userId: referrerUid,
        title: "Referral Reward Credited!",
        body: referrerBody,
        message: referrerBody,
        sentCount: 1,
        sentBy: actorId,
        createdAt: nowIso,
        createdAtMs: nowMs,
      });

      const notifReferredRef = doc(collection(db, "notifications"));
      const referredBody = `${rewardRsLabel} welcome referral bonus has been added to your EasyEats wallet!`;
      tx.set(notifReferredRef, {
        audience: "one",
        targetRole: "user",
        targetUserId: referral.referredUserId,
        userId: referral.referredUserId,
        title: "Welcome Referral Bonus Credited!",
        body: referredBody,
        message: referredBody,
        sentCount: 1,
        sentBy: actorId,
        createdAt: nowIso,
        createdAtMs: nowMs,
      });
    });

    await writeAuditLog("referral_credited", {
      referralId: referral.id,
      referrerUserId: referrerUid,
      referredUserId: referral.referredUserId,
      rewardPaise,
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes("already been credited") ||
        err.message.includes("Cancelled referrals") ||
        err.message.includes("no longer exists"))
    ) {
      throw err;
    }
    throw new Error(logFirestoreError(err, OperationType.WRITE, `referrals/${referral.id}`));
  }
}

export async function rejectAndCancelReferral(referral: ReferralRecord): Promise<void> {
  if (referral.status === "CREDITED") {
    throw new Error("Already credited referrals cannot be cancelled.");
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "referrals", referral.id), {
      status: "CANCELLED",
      updatedAt: serverTimestamp(),
    });
    if (referral.referredUserId) {
      batch.set(
        doc(db, "users", referral.referredUserId),
        {
          referralRewardPending: false,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
    await batch.commit();
    await writeAuditLog("referral_cancelled", {
      referralId: referral.id,
      referredUserId: referral.referredUserId,
    });
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.WRITE, `referrals/${referral.id}`));
  }
}

// ============================================================
// 5. ONE-CLICK CUSTOMER CATALOG IMPORTER
// ============================================================
export const CUSTOMER_APP_PRE_ORIGIN =
  "https://ais-pre-hgmhuywg6yihvj37y427jn-459294983396.asia-southeast1.run.app";
export const CUSTOMER_APP_DEV_ORIGIN =
  "https://ais-dev-hgmhuywg6yihvj37y427jn-459294983396.asia-southeast1.run.app";

function prefixCustomerImageUrl(rawUrl: unknown): string | null {
  const s = String(rawUrl || "").trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s) || s.startsWith("data:")) return s;
  const normalizedPath = s.startsWith("/") ? s : `/${s}`;
  return `${CUSTOMER_APP_PRE_ORIGIN}${normalizedPath}`;
}

function sanitizeCatalogDocId(rawId: unknown, fallbackPrefix: string, idx: number): string {
  const clean = String(rawId || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
  return clean || `${fallbackPrefix}_${idx + 1}`;
}

export interface CatalogImportResult {
  categoriesCount: number;
  productsCount: number;
  couponsCount: number;
  source: string;
}

async function fetchCatalogJsonFromCustomerApp(): Promise<{ payload: Record<string, any>; source: string }> {
  const endpoints = [
    `${CUSTOMER_APP_PRE_ORIGIN}/api/catalog`,
    `${CUSTOMER_APP_DEV_ORIGIN}/api/catalog`,
  ];

  for (const url of endpoints) {
    try {
      const resp = await fetch(url, { headers: { Accept: "application/json" } });
      const ct = resp.headers.get("content-type") || "";
      if (resp.ok && ct.includes("application/json")) {
        const data = await resp.json();
        if (data && typeof data === "object") {
          return { payload: data as Record<string, any>, source: url };
        }
      }
    } catch {
      // Try next or proxy fallback
    }
  }

  try {
    const proxied = await fetchCustomerCatalogFromProxy();
    if (proxied?.catalog && typeof proxied.catalog === "object") {
      return { payload: proxied.catalog as Record<string, any>, source: proxied.sourceUrl || "server-proxy" };
    }
  } catch {
    // Throw clear actionable error below
  }

  throw new Error(
    "Unable to fetch /api/catalog directly due to cross-origin or session restrictions. Use 'Paste Catalog JSON' to import immediately."
  );
}

export async function importCustomerCatalogToFirestore(
  manualCatalogPayload?: unknown
): Promise<CatalogImportResult> {
  const { payload, source } =
    manualCatalogPayload && typeof manualCatalogPayload === "object"
      ? { payload: manualCatalogPayload as Record<string, any>, source: "manual-json" }
      : await fetchCatalogJsonFromCustomerApp();

  const rawCategories: Record<string, any>[] = Array.isArray(payload.categories) ? payload.categories : [];
  const rawProducts: Record<string, any>[] = Array.isArray(payload.products)
    ? payload.products
    : Array.isArray(payload.items)
      ? payload.items
      : Array.isArray(payload.menuItems)
        ? payload.menuItems
        : [];
  const rawCoupons: Record<string, any>[] = Array.isArray(payload.coupons) ? payload.coupons : [];

  if (rawCategories.length === 0 && rawProducts.length === 0 && rawCoupons.length === 0) {
    throw new Error("Catalog payload did not contain any categories, products, or coupons.");
  }

  const nowIso = new Date().toISOString();
  const categoryNameById = new Map<string, string>();
  const writes: { ref: ReturnType<typeof doc>; data: Record<string, unknown> }[] = [];

  rawCategories.forEach((c, idx) => {
    const id = sanitizeCatalogDocId(c.id || c.slug || c.name, "cat", idx);
    const name = String(c.name || c.title || `Category ${idx + 1}`).trim().slice(0, 80);
    categoryNameById.set(id, name);
    if (c.id) categoryNameById.set(String(c.id), name);

    const imageUrl = prefixCustomerImageUrl(c.imageUrl ?? c.image);
    writes.push({
      ref: doc(db, "categories", id),
      data: {
        id,
        name,
        slug: String(c.slug || id).trim().slice(0, 80),
        description: String(c.description || "").trim().slice(0, 300),
        sortOrder: Number.isFinite(Number(c.sortOrder ?? c.order)) ? Math.round(Number(c.sortOrder ?? c.order)) : idx + 1,
        active: c.active !== undefined ? Boolean(c.active) : true,
        iconKey: c.iconKey ? String(c.iconKey) : null,
        imageUrl,
        image: imageUrl,
        createdAt: c.createdAt || nowIso,
        updatedAt: nowIso,
      },
    });
  });

  rawProducts.forEach((p, idx) => {
    const id = sanitizeCatalogDocId(p.id || p.slug || p.name, "prod", idx);
    const name = String(p.name || p.title || `Item ${idx + 1}`).trim().slice(0, 120);
    const categoryId = p.categoryId ? String(p.categoryId) : null;
    const categoryName = String(
      p.categoryName || p.category || (categoryId ? categoryNameById.get(categoryId) : "") || "General"
    )
      .trim()
      .slice(0, 80);

    const pricePaise = Math.max(
      100,
      Math.round(
        readNum(p.pricePaise ?? p.sellingPricePaise) ??
          (readNum(p.price ?? p.sellingPrice) !== null ? Number(p.price ?? p.sellingPrice) * 100 : 100)
      )
    );
    const mrpPaise = Math.max(
      pricePaise,
      Math.round(readNum(p.mrpPaise) ?? (readNum(p.mrp) !== null ? Number(p.mrp) * 100 : pricePaise))
    );
    const dietRaw = String(p.dietType || (p.isVeg === false || p.veg === false ? "non-veg" : "veg"))
      .trim()
      .toLowerCase();
    const dietType = dietRaw.includes("non") ? "non-veg" : "veg";
    const isVeg = dietType === "veg";
    const isAvailable =
      p.available !== undefined ? Boolean(p.available) : p.isAvailable !== undefined ? Boolean(p.isAvailable) : true;
    const tags = Array.isArray(p.tags)
      ? p.tags.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 30)
      : Array.isArray(p.keywords)
        ? p.keywords.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 30)
        : [];
    const imageUrl = prefixCustomerImageUrl(p.imageUrl ?? p.image);

    writes.push({
      ref: doc(db, "products", id),
      data: {
        id,
        name,
        description: String(p.description || "").trim().slice(0, 1000),
        categoryId,
        categoryName,
        category: categoryName,
        sourceName: p.sourceName ? String(p.sourceName) : name,
        imageUrl,
        image: imageUrl,
        sellingPricePaise: pricePaise,
        pricePaise,
        price: Number((pricePaise / 100).toFixed(2)),
        sellingPrice: Number((pricePaise / 100).toFixed(2)),
        mrpPaise,
        mrp: Number((mrpPaise / 100).toFixed(2)),
        dietType,
        isVeg,
        veg: isVeg,
        servingLabel: p.servingLabel ? String(p.servingLabel) : "",
        prepTimeMins: Number.isFinite(Number(p.prepTimeMins)) ? Math.round(Number(p.prepTimeMins)) : 20,
        isAvailable,
        available: isAvailable,
        stock: Number.isFinite(Number(p.stock)) ? Math.max(0, Math.round(Number(p.stock))) : 50,
        tags,
        keywords: tags.map((t) => t.toLowerCase()),
        variants: Array.isArray(p.variants) ? p.variants : [],
        addOns: Array.isArray(p.addOns) ? p.addOns : [],
        createdAt: p.createdAt || nowIso,
        updatedAt: nowIso,
      },
    });
  });

  const defaultExpiry = new Date(Date.now() + 365 * 86400_000).toISOString();
  rawCoupons.forEach((c, idx) => {
    const code = String(c.code || c.id || `COUPON${idx + 1}`)
      .trim()
      .toUpperCase()
      .slice(0, 30);
    const id = sanitizeCatalogDocId(c.id || code, "coupon", idx);
    const rawType = String(c.discountType || c.type || "percentage").toLowerCase();
    const discountType: AdminCoupon["discountType"] =
      rawType.includes("fix") || rawType.includes("flat") || rawType.includes("amount")
        ? "fixed"
        : "percentage";
    const discountValue = Math.max(0, Number(c.discountValue ?? c.value ?? c.percentOff ?? 10) || 0);

    writes.push({
      ref: doc(db, "coupons", id),
      data: {
        id,
        code,
        title: String(c.title || code).trim().slice(0, 120),
        description: String(c.description || "").trim().slice(0, 400),
        discountType,
        discountValue,
        maxDiscountPaise: Math.max(0, Math.round(readNum(c.maxDiscountPaise) ?? 15000)),
        minOrderPaise: Math.max(0, Math.round(readNum(c.minOrderPaise) ?? 0)),
        perUserLimit: Math.max(1, Math.round(readNum(c.perUserLimit) ?? 1)),
        totalLimit: Math.max(1, Math.round(readNum(c.totalLimit ?? c.maxRedemptions) ?? 1000)),
        maxRedemptions: Math.max(1, Math.round(readNum(c.totalLimit ?? c.maxRedemptions) ?? 1000)),
        active: c.active !== undefined ? Boolean(c.active) : true,
        expiresAt: c.expiresAt ? toIso(c.expiresAt) : defaultExpiry,
        createdAt: c.createdAt || nowIso,
        updatedAt: nowIso,
      },
    });
  });

  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < writes.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const op of writes.slice(i, i + CHUNK_SIZE)) {
        batch.set(op.ref, op.data, { merge: true });
      }
      await batch.commit();
    }
    await writeAuditLog("customer_catalog_imported", {
      categoriesCount: rawCategories.length,
      productsCount: rawProducts.length,
      couponsCount: rawCoupons.length,
      source,
    });
    return {
      categoriesCount: rawCategories.length,
      productsCount: rawProducts.length,
      couponsCount: rawCoupons.length,
      source,
    };
  } catch (err) {
    throw new Error(logFirestoreError(err, OperationType.WRITE, "categories/products/coupons"));
  }
}

