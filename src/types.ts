export type StaffRole =
  | "super_admin"
  | "restaurant_manager"
  | "marketing_lead"
  | "customer_support";

export type UserRole = StaffRole | "rider" | "customer";

export interface AuthUser {
  id: string;
  name: string;
  email?: string;
  role: StaffRole;
  photoURL?: string | null;
}

export type OrderStatus =
  | "pending_payment"
  | "under_review"
  | "placed"
  | "accepted"
  | "preparing"
  | "out_for_delivery"
  | "delivered"
  | "cancelled"
  | "failed";

export type PaymentStatus = "PENDING" | "PAID" | "FAILED" | "REFUNDED";

export type ManualVerificationStatus = "PENDING_VERIFICATION" | "SUCCESS" | "FAILED" | null;

export interface AdminOrder {
  id: string;
  orderNumber?: string;
  userId?: string;
  status: OrderStatus;
  rawStatus?: string;
  paymentMethod: "online" | "cod";
  uiPaymentMethod?: string;
  paid: boolean;
  paymentStatus: PaymentStatus;
  manualVerificationStatus: ManualVerificationStatus;
  utrNumber?: string | null;
  paymentScreenshotUrl?: string | null;
  paymentSubmittedAt?: string | null;
  paymentVerifiedAt?: string | null;
  paymentVerifiedBy?: string | null;
  paymentVerificationNote?: string | null;
  cancellationReason?: string | null;
  walletUsedPaise?: number;
  couponCode?: string | null;
  walletRefunded?: boolean;
  couponRestored?: boolean;
  subtotalPaise: number;
  discountPaise: number;
  deliveryPaise: number;
  totalPaise: number;
  createdAt: string;
  placedAt?: string | null;
  updatedAt?: string | null;
  rejectReason?: string | null;
  customerName: string;
  customerPhone?: string;
  riderId?: string | null;
  riderName?: string | null;
  riderPhone?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  riderLat?: number | null;
  riderLng?: number | null;
  riskFlags: string[];
}

export interface OrderItemLine {
  productId?: string;
  name: string;
  qty: number;
  unitPricePaise: number;
}

export interface OrderDetail extends AdminOrder {
  items: OrderItemLine[];
  address: string;
  riskScore: number;
  expiresAt?: string | null;
}

export interface DashboardPeriodStats {
  orders: number;
  delivered: number;
  cancelled: number;
  revenue: number;
}

export interface DashboardData {
  current: DashboardPeriodStats;
  previous: DashboardPeriodStats;
  series: { day: string; orders: number; revenue: number }[];
  top: { name: string; qty: number; revenue: number }[];
  riders: { online: number; total: number };
  customers?: { total: number; newInPeriod: number };
  queue: { awaiting: number; pendingUpi: number; review: number; active: number; refundsDue: number };
}

export interface CategoryItem {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
  sortOrder: number;
  active: boolean;
  createdAt: string;
}

export interface CatalogueItem {
  id: string;
  name: string;
  description: string;
  pricePaise: number;
  sellingPricePaise: number;
  isVeg: boolean;
  category: string;
  categoryId?: string;
  keywords: string[];
  imageUrl: string | null;
  stock: number;
  isAvailable: boolean;
}

export interface AdminRider {
  id: string;
  name: string;
  phone: string;
  online: boolean;
  blocked: boolean;
  active: number;
  delivered: number;
}

export interface AdminCustomer {
  id: string;
  name: string;
  email?: string;
  phone: string;
  joinedAt: string;
  blocked: boolean;
  orders: number;
  spentPaise: number;
}

export interface CustomerDetail {
  id: string;
  name: string;
  email?: string;
  phone: string;
  blocked: boolean;
  joinedAt: string;
  orders: Omit<AdminOrder, "customerName" | "riskFlags">[];
}

export interface AdminReview {
  id: string;
  orderId: string;
  customerName: string;
  rating: number;
  comment: string;
  reply: string | null;
  hidden: boolean;
  createdAt: string;
}

export interface ReviewsResponse {
  summary: { count: number; avg: number };
  reviews: AdminReview[];
}

export type NotificationAudience = "all" | "customers" | "riders" | "one";

export interface NotificationItem {
  id: string;
  audience: NotificationAudience;
  targetUserId?: string | null;
  targetPhone?: string | null;
  title: string;
  body: string;
  sentCount: number;
  createdAt: string;
}

export interface AdminCoupon {
  code: string;
  discountType: "percentage" | "fixed";
  discountValue: number;
  maxDiscountPaise: number;
  minOrderPaise: number;
  maxRedemptions: number;
  redeemedCount: number;
  expiresAt: string;
  active: boolean;
}

export interface PopupCampaign {
  id: string;
  tag: string;
  title: string;
  description: string;
  buttonText: string;
  imageUrl: string;
  active: boolean;
  createdAt: string;
}

export interface AdminPayment {
  id: string;
  orderId: string;
  amountPaise: number;
  createdAt: string;
  refundId: string | null;
  refundedAt: string | null;
  orderStatus: OrderStatus;
  orderTotalPaise: number;
  refundDue: boolean;
  mismatch: boolean;
}

export interface PaymentsResponse {
  gatewayConfigured: boolean;
  payments: AdminPayment[];
}

export interface StaffMember {
  id: string;
  name: string;
  email?: string;
  role: UserRole;
  phone: string;
  blocked: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  detail: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
  actorName: string | null;
  actorRole: string | null;
}

export interface RestaurantSettings {
  restaurantOpen: boolean;
  autoAcceptOrders: boolean;
  orderSoundEnabled: boolean;
  restaurantName: string;
  restaurantPhone: string;
  restaurantAddress: string;
}

export type TrainDeliveryStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface TrainDelivery {
  id: string;
  userId: string | null;
  customerName: string;
  customerPhone: string;
  pnr: string;
  trainNumberOrName: string;
  stationName: string;
  arrivalDate: string;
  arrivalTime: string;
  arrival: string;
  coach: string;
  seat: string;
  status: TrainDeliveryStatus;
  riderId: string | null;
  riderName: string | null;
  riderPhone: string | null;
  adminNote: string;
  createdAt: string;
  updatedAt: string | null;
}

export type TiffinPlanId = "lunch" | "dinner" | "combo";
export type TiffinFoodType = "Veg" | "Non-Veg";
export type TiffinPaymentStatus = "PENDING" | "PAID" | "REFUNDED";
export type TiffinStatus = "PENDING" | "ACTIVE" | "PAUSED" | "COMPLETED" | "CANCELLED";

export interface TiffinSubscription {
  id: string;
  userId: string | null;
  customerName: string;
  customerPhone: string;
  address: string;
  planId: TiffinPlanId;
  planName: string;
  foodType: TiffinFoodType;
  startDate: string;
  months: number;
  pricePerMonthPaise: number;
  totalPaise: number;
  totalRupees: number;
  paid: boolean;
  paymentStatus: TiffinPaymentStatus;
  status: TiffinStatus;
  note: string;
  adminNote: string;
  createdAt: string;
  updatedAt: string | null;
}

export type ScheduledDayLabel = "today" | "tomorrow";
export type ScheduledPaymentMethod = "UPI" | "Card" | "Wallet";
export type ScheduledDeliveryStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface ScheduledDelivery {
  id: string;
  userId: string | null;
  customerName: string;
  customerPhone: string;
  address: string;
  scheduledDate: string;
  dayLabel: ScheduledDayLabel;
  scheduledTime: string;
  itemsSummary: string;
  paymentMethod: ScheduledPaymentMethod;
  paid: boolean;
  paymentStatus: TiffinPaymentStatus;
  status: ScheduledDeliveryStatus;
  riderId: string | null;
  riderName: string | null;
  riderPhone: string | null;
  note: string;
  adminNote: string;
  createdAt: string;
  updatedAt: string | null;
}

export type ReferralStatus =
  | "LINKED_PENDING_ORDER"
  | "ORDER_IN_PROGRESS"
  | "CREDITED"
  | "CANCELLED";

export interface ReferralRecord {
  id: string;
  referralCode: string;
  referrerUserId: string | null;
  referrerName: string;
  referredUserId: string;
  referredUserName: string;
  referredPhoneMasked: string;
  status: ReferralStatus;
  rewardPaise: number;
  qualifyingOrderId: string | null;
  qualifyingOrderNumber: string | null;
  creditedAt: string | null;
  createdAt: string;
  updatedAt: string | null;
}

export interface ReferralSettings {
  active: boolean;
  rewardPaise: number;
  minFirstOrderPaise: number;
  maxReferralsPerUser: number;
}

