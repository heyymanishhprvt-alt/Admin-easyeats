// Types for the rider operations screens (kept separate so src/types.ts stays untouched).
export interface RiderApplication {
  id: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  vehicle: { type: string; model: string; number: string; license: string };
  zones: string[];
  status: "pending" | "approved" | "rejected";
  rejectReason: string;
  appliedAt: string;
  reviewedAt: string | null;
  blocked: boolean;
}

export interface FleetRider {
  id: string;
  name: string;
  phone: string;
  city: string;
  vehicle: string;
  blocked: boolean;
  online: boolean;
  lat?: number | null;
  lng?: number | null;
  lastSeenAt: string | null;
  ratePaise: number;
  active: number;
  delivered: number;
  failed: number;
  earnedPaise: number;
  codCollectedPaise: number;
  collectionPaise: number;
  onlineMinutes: number;
  offered: number;
  accepted: number;
  declined: number;
  expired: number;
  rating: number | null;
  ratingCount: number;
  balanceDuePaise: number;
  cashInHandPaise: number;
}

export interface FleetAnalytics {
  from: string;
  to: string;
  totals: {
    riders: number;
    online: number;
    delivered: number;
    earnedPaise: number;
    collectionPaise: number;
    cashInHandPaise: number;
    balanceDuePaise: number;
    onlineMinutes: number;
    pendingApplications: number;
    openIssues: number;
  };
  riders: FleetRider[];
}

export interface RiderDetail {
  from: string;
  to: string;
  rider: {
    id: string;
    name: string;
    phone: string;
    email: string;
    city: string;
    vehicle: { type: string; model: string; number: string; license: string };
    zones: string[];
    status: string;
    blocked: boolean;
    online: boolean;
    lat?: number | null;
    lng?: number | null;
    lastSeenAt: string | null;
    joinedAt: string;
    ratePaise: number;
    rating: number | null;
    ratingCount: number;
  };
  range: { delivered: number; earnedPaise: number; codCollectedPaise: number; onlineMinutes: number };
  balances: {
    earnedPaise: number;
    paidPaise: number;
    balanceDuePaise: number;
    codCollectedPaise: number;
    depositedPaise: number;
    cashInHandPaise: number;
  };
  series: { day: string; delivered: number; earnedPaise: number; codPaise: number; onlineMinutes: number }[];
  recentDeliveries: {
    orderId: string;
    shortId: string;
    deliveredAt: string;
    totalPaise: number;
    earningPaise: number;
    codCollectedPaise: number;
    paymentType: string;
  }[];
  assignments: { orderId: string; shortId: string; status: string; riderAmountPaise: number; declineReason: string; offeredAt: string }[];
  sessions: { startedAt: string; endedAt: string | null; lastPingAt: string }[];
  payouts: { id: string | number; amountPaise: number; note: string; at: string }[];
  deposits: { id: string | number; amountPaise: number; note: string; at: string }[];
  paymentMethods: { id: string; type: string; value: string; ifsc: string; holder: string; label: string }[];
  issues: { id: string; category: string; description: string; status: string; resolutionNote: string; createdAt: string; resolvedAt: string | null }[];
}

export interface OrderAssignmentInfo {
  orderStatus: string;
  canAssign: boolean;
  current: AssignmentRow | null;
  history: AssignmentRow[];
  riders: { id: string; name: string; phone?: string; online: boolean; active: number; ratePaise: number }[];
}

export interface AssignmentRow {
  id: string | number;
  orderId?: string;
  status: "offered" | "accepted" | "declined" | "expired" | "cancelled" | "completed";
  riderId: string;
  riderName: string;
  riderAmountPaise: number;
  declineReason: string;
  offeredAt: string;
  expiresAt: string;
  respondedAt: string | null;
}

export interface RiderIssueRow {
  id: string;
  riderId: string;
  riderName: string;
  category: string;
  description: string;
  status: "open" | "resolved";
  resolutionNote: string;
  createdAt: string;
  resolvedAt: string | null;
}
