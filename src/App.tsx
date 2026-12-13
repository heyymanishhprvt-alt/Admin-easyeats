import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Bike,
  CalendarClock,
  CreditCard,
  Gift,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Package,
  QrCode,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Star,
  TrainFront,
  Users,
  UtensilsCrossed,
  Volume2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import { auth, googleProvider, OWNER_EMAIL } from "./firebase";
import {
  resolveStaffProfile,
  setCurrentActor,
  subscribeOrders,
  subscribeUpiReviewOrders,
  type StaffResolution,
} from "./lib/firestoreStore";
import { audioReady, enablePush, unlockAudio } from "./alerts";
import IncomingOrderModal from "./components/IncomingOrderModal";
import CataloguePage from "./pages/CataloguePage";
import CustomersPage from "./pages/CustomersPage";
import DashboardPage from "./pages/DashboardPage";
import MarketingPage from "./pages/MarketingPage";
import NotificationsPage from "./pages/NotificationsPage";
import OrdersPage from "./pages/OrdersPage";
import PaymentsPage from "./pages/PaymentsPage";
import ReferEarnPage from "./pages/ReferEarnPage";
import ReviewsPage from "./pages/ReviewsPage";
import RidersPage from "./pages/RidersPage";
import ScheduleDeliveryPage from "./pages/ScheduleDeliveryPage";
import SettingsPage from "./pages/SettingsPage";
import StaffPage from "./pages/StaffPage";
import TiffinServicePage from "./pages/TiffinServicePage";
import TrainDeliveryPage from "./pages/TrainDeliveryPage";
import UpiReviewPage from "./pages/UpiReviewPage";
import type { AuthUser, OrderDetail, StaffRole } from "./types";
import { ROLE_LABEL, cn } from "./utils";

type ViewId =
  | "dashboard"
  | "upi-review"
  | "orders"
  | "train"
  | "tiffin"
  | "schedule"
  | "catalogue"
  | "riders"
  | "customers"
  | "referrals"
  | "marketing"
  | "reviews"
  | "payments"
  | "staff"
  | "notifications"
  | "settings";

const ALL_STAFF: StaffRole[] = ["super_admin", "restaurant_manager", "marketing_lead", "customer_support"];
const KITCHEN: StaffRole[] = ["super_admin", "restaurant_manager"];

interface NavItem {
  id: ViewId;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  roles: StaffRole[];
  section?: "main" | "footer";
}

const NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ALL_STAFF, section: "main" },
  { id: "upi-review", label: "UPI Review", icon: QrCode, roles: [...KITCHEN, "customer_support"], section: "main" },
  { id: "orders", label: "Orders", icon: ShoppingBag, roles: [...KITCHEN, "customer_support"], section: "main" },
  { id: "train", label: "Train Delivery", icon: TrainFront, roles: [...KITCHEN, "customer_support"], section: "main" },
  { id: "tiffin", label: "Tiffin Service", icon: UtensilsCrossed, roles: [...KITCHEN, "customer_support"], section: "main" },
  { id: "schedule", label: "Schedule Delivery", icon: CalendarClock, roles: [...KITCHEN, "customer_support"], section: "main" },
  { id: "catalogue", label: "Catalogue", icon: Package, roles: KITCHEN, section: "main" },
  { id: "riders", label: "Riders", icon: Bike, roles: KITCHEN, section: "main" },
  { id: "customers", label: "Customers", icon: Users, roles: ["super_admin", "customer_support"], section: "main" },
  { id: "referrals", label: "Refer & Earn", icon: Gift, roles: ["super_admin", "marketing_lead", "customer_support"], section: "main" },
  { id: "marketing", label: "Marketing", icon: Megaphone, roles: ["super_admin", "marketing_lead"], section: "main" },
  { id: "reviews", label: "Reviews", icon: Star, roles: [...KITCHEN, "customer_support"], section: "main" },
  { id: "payments", label: "Payments", icon: CreditCard, roles: ["super_admin"], section: "main" },
  { id: "staff", label: "Staff", icon: ShieldCheck, roles: ["super_admin"], section: "main" },
  { id: "notifications", label: "Notifications", icon: Bell, roles: ALL_STAFF, section: "footer" },
  { id: "settings", label: "Settings", icon: Settings, roles: ALL_STAFF, section: "footer" },
];

const BRAND_LOGO = "/assets/aistudio/3_20261120_104527_0002_61f06ce0.png";

function LoginScreen() {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const handleGoogle = async () => {
    unlockAudio();
    setBusy(true);
    setErr("");
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (e: any) {
      if (e?.code === "auth/popup-closed-by-user") {
        setErr("Sign-in popup was closed before completing.");
      } else {
        setErr(e?.message || "Google sign-in failed");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F5F5] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-black/5 shadow-xl p-8 space-y-6">
        <div className="text-center space-y-2.5">
          <img
            src={BRAND_LOGO}
            alt="EasyEats"
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-2xl object-cover mx-auto shadow-lg shadow-red-600/20"
          />
          <h1 className="text-2xl font-black tracking-tight text-red-600">Easy Admin</h1>
          <p className="text-xs text-zinc-500">Verified Admin Google Sign-In · Shared real-time operations</p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleGoogle}
          className="w-full py-3.5 px-4 rounded-xl bg-zinc-900 text-white font-bold text-sm hover:bg-zinc-800 transition-all shadow-md flex items-center justify-center gap-2.5 disabled:opacity-50"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.8-5.5 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.7-2.6C16.9 3.2 14.7 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12S6.6 21.8 12 21.8c6.9 0 9.6-4.9 9.6-7.4 0-.5-.1-.9-.1-1.2H12z"
            />
          </svg>
          {busy ? "Signing in..." : "Sign in with Google"}
        </button>

        {err && (
          <div className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle size={14} className="flex-shrink-0" />
            <span>{err}</span>
          </div>
        )}

        <p className="text-[11px] text-center text-zinc-400 leading-relaxed">
          Access is restricted strictly to verified Admin accounts authorized for EasyEats operations.
        </p>
      </div>
    </div>
  );
}

function AccessDeniedScreen({
  resolution,
  onSignOut,
}: {
  resolution: Exclude<StaffResolution, { status: "ok" }>;
  onSignOut: () => void;
}) {
  return (
    <div className="min-h-screen bg-[#F5F5F5] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-black/5 shadow-xl p-8 text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <AlertTriangle size={28} />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-black text-zinc-900">
            {resolution.status === "blocked"
              ? "Account Suspended"
              : resolution.status === "error"
                ? "Unable to Verify Access"
                : "Admin Access Required"}
          </h2>
          {resolution.status === "unauthorized" && (
            <p className="text-xs text-zinc-600 leading-relaxed">
              Signed in as <span className="font-bold text-zinc-900">{resolution.email}</span>, which does not have an
              authorized Admin staff role yet. Sign in with the owner account ({OWNER_EMAIL}) or ask a Super Admin to
              authorize your email in the Staff directory.
            </p>
          )}
          {resolution.status === "blocked" && (
            <p className="text-xs text-zinc-600 leading-relaxed">
              Your staff account ({resolution.email}) is currently suspended. Contact the Super Admin to restore access.
            </p>
          )}
          {resolution.status === "error" && (
            <p className="text-xs text-rose-700 bg-rose-50 rounded-xl p-3 text-left">{resolution.message}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full py-3 rounded-xl bg-zinc-900 text-white font-bold text-sm hover:bg-zinc-800 transition-all"
        >
          Sign Out &amp; Switch Account
        </button>
      </div>
    </div>
  );
}

function AdminShell({ me, onLogout }: { me: AuthUser; onLogout: () => void }) {
  const allowedNav = NAV_ITEMS.filter((item) => item.roles.includes(me.role));
  const mainNav = allowedNav.filter((item) => item.section === "main");
  const footerNav = allowedNav.filter((item) => item.section === "footer");

  const [activeView, setActiveView] = useState<ViewId>("dashboard");
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [tick, setTick] = useState(0);
  const [queue, setQueue] = useState<OrderDetail[]>([]);
  const [pendingUpiCount, setPendingUpiCount] = useState(0);
  const [alertsEnabled, setAlertsEnabled] = useState(() => audioReady());

  const canAct = KITCHEN.includes(me.role);
  const currentView = allowedNav.some((n) => n.id === activeView) ? activeView : allowedNav[0].id;

  // Live Firestore subscription for incoming paid/COD "placed" orders (never PENDING_PAYMENT)
  useEffect(() => {
    if (!canAct) return;
    const unsub = subscribeOrders((orders) => {
      const incoming = orders
        .filter((o) => o.status === "placed" && (o.paid || o.paymentMethod === "cod"))
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      setQueue(incoming);
      setTick((n) => n + 1);
    });
    return () => unsub();
  }, [canAct]);

  // Live Firestore subscription for Manual UPI verification queue badge count
  useEffect(() => {
    const unsub = subscribeUpiReviewOrders((orders) => {
      const count = orders.filter(
        (o) =>
          o.manualVerificationStatus === "PENDING_VERIFICATION" ||
          (o.manualVerificationStatus === null && o.status === "pending_payment" && o.uiPaymentMethod === "UPI")
      ).length;
      setPendingUpiCount(count);
    });
    return () => unsub();
  }, []);

  const filteredSearchViews = allowedNav.filter((v) =>
    v.label.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleTurnOnAlerts = async () => {
    await unlockAudio();
    await enablePush().catch(() => {});
    setAlertsEnabled(true);
  };

  return (
    <div className="flex h-screen bg-[#F5F5F5] text-[#1A1A1A] font-sans overflow-hidden">
      {/* Mobile Sidebar Backdrop */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/25 backdrop-blur-sm z-40 lg:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-64 bg-white border-r border-black/5 flex flex-col transition-transform duration-300 lg:relative lg:translate-x-0",
          isMobileMenuOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="p-5 border-b border-black/5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img
              src={BRAND_LOGO}
              alt="EasyEats"
              className="w-10 h-10 rounded-xl object-cover shadow-sm flex-shrink-0"
            />
            <span className="text-lg font-black tracking-tight text-red-600 whitespace-nowrap">Easy Admin</span>
          </div>
          <button
            className="lg:hidden text-zinc-500 hover:text-zinc-900"
            onClick={() => setIsMobileMenuOpen(false)}
          >
            <X size={20} />
          </button>
        </div>

        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {mainNav.map((item) => {
            const Icon = item.icon;
            const showBadge = item.id === "upi-review" && pendingUpiCount > 0;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveView(item.id);
                  setIsMobileMenuOpen(false);
                }}
                className={cn(
                  "w-full flex items-center justify-between gap-2 px-4 py-3 rounded-xl text-sm font-semibold transition-all",
                  currentView === item.id
                    ? "bg-red-50 text-red-600 shadow-sm"
                    : "text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
                )}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon size={18} />
                  <span className="truncate">{item.label}</span>
                </span>
                {showBadge && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[11px] font-black tabular-nums flex-shrink-0">
                    {pendingUpiCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-black/5 space-y-1">
          {footerNav.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveView(item.id);
                  setIsMobileMenuOpen(false);
                }}
                className={cn(
                  "w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold transition-all",
                  currentView === item.id
                    ? "bg-red-50 text-red-600 shadow-sm"
                    : "text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900"
                )}
              >
                <Icon size={18} />
                {item.label}
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto w-full flex flex-col">
        <header className="h-16 bg-white border-b border-black/5 flex items-center justify-between px-4 lg:px-8 sticky top-0 z-20 flex-shrink-0">
          <div className="flex items-center gap-3">
            <button
              className="lg:hidden p-2 -ml-2 text-zinc-500 hover:text-zinc-900"
              onClick={() => setIsMobileMenuOpen(true)}
            >
              <Menu size={20} />
            </button>
            <h2 className="text-lg font-bold capitalize text-zinc-900">
              {allowedNav.find((n) => n.id === currentView)?.label || currentView}
            </h2>
          </div>

          <div className="flex items-center gap-3">
            {/* Search Navigation */}
            <div className="relative hidden sm:block">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" size={15} />
              <input
                type="text"
                placeholder="Jump to section..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowSearchDropdown(true);
                }}
                onFocus={() => setShowSearchDropdown(true)}
                onBlur={() => setTimeout(() => setShowSearchDropdown(false), 180)}
                className="pl-10 pr-4 py-2 bg-zinc-100 border-none rounded-full text-xs w-44 lg:w-60 focus:ring-2 focus:ring-red-500 outline-none transition-all"
              />
              <AnimatePresence>
                {showSearchDropdown && searchQuery && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    className="absolute top-full mt-2 w-full bg-white rounded-2xl shadow-xl border border-black/5 overflow-hidden z-50"
                  >
                    {filteredSearchViews.length > 0 ? (
                      <div className="py-1.5">
                        {filteredSearchViews.map((v) => {
                          const Icon = v.icon;
                          return (
                            <button
                              key={v.id}
                              onClick={() => {
                                setActiveView(v.id);
                                setSearchQuery("");
                                setShowSearchDropdown(false);
                              }}
                              className="w-full flex items-center gap-2.5 px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                            >
                              <Icon size={14} className="text-zinc-400" />
                              {v.label}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="p-3 text-center text-xs text-zinc-400">No matching section</div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Signed-in Staff Pill */}
            <div className="flex items-center gap-2.5 bg-zinc-100 pl-3 pr-2 py-1.5 rounded-full">
              <div className="text-right hidden md:block">
                <p className="text-xs font-bold text-zinc-900 leading-none">{me.name}</p>
                <p className="text-[10px] font-semibold text-red-600 leading-none mt-0.5">{ROLE_LABEL[me.role]}</p>
              </div>
              <button
                onClick={onLogout}
                title="Sign out"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white text-zinc-700 hover:text-red-600 text-xs font-bold shadow-xs transition-all"
              >
                <LogOut size={13} />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          </div>
        </header>

        {canAct && !alertsEnabled && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 lg:px-8 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <Volume2 size={15} className="text-amber-600 flex-shrink-0" />
              <span>Turn on live audio alerts so incoming orders ring like a phone call.</span>
            </div>
            <button
              onClick={handleTurnOnAlerts}
              className="px-3.5 py-1.5 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 flex-shrink-0"
            >
              Turn on
            </button>
          </div>
        )}

        <div className="p-4 lg:p-8 flex-1">
          {currentView === "dashboard" && (
            <DashboardPage tick={tick} onOpenUpiReview={() => setActiveView("upi-review")} />
          )}
          {currentView === "upi-review" && (
            <UpiReviewPage
              adminEmail={me.email}
              canAct={canAct || me.role === "customer_support"}
            />
          )}
          {currentView === "orders" && (
            <OrdersPage
              tick={tick}
              canAct={canAct}
              onOpenUpiReview={() => setActiveView("upi-review")}
            />
          )}
          {currentView === "train" && <TrainDeliveryPage canAct={canAct || me.role === "customer_support"} />}
          {currentView === "tiffin" && <TiffinServicePage canAct={canAct || me.role === "customer_support"} />}
          {currentView === "schedule" && <ScheduleDeliveryPage canAct={canAct || me.role === "customer_support"} />}
          {currentView === "catalogue" && <CataloguePage />}
          {currentView === "riders" && <RidersPage tick={tick} role={me.role} />}
          {currentView === "customers" && <CustomersPage />}
          {currentView === "referrals" && (
            <ReferEarnPage canManage={["super_admin", "marketing_lead"].includes(me.role)} />
          )}
          {currentView === "marketing" && <MarketingPage />}
          {currentView === "reviews" && <ReviewsPage />}
          {currentView === "payments" && (
            <PaymentsPage onOpenUpiReview={() => setActiveView("upi-review")} />
          )}
          {currentView === "staff" && <StaffPage me={me} />}
          {currentView === "notifications" && <NotificationsPage />}
          {currentView === "settings" && <SettingsPage canAct={canAct} />}
        </div>
      </main>

      {canAct && (
        <IncomingOrderModal
          queue={queue}
          onResolved={(id) => {
            setQueue((q) => q.filter((x) => x.id !== id));
            setTick((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  const [me, setMe] = useState<AuthUser | null>(null);
  const [denied, setDenied] = useState<Exclude<StaffResolution, { status: "ok" }> | null>(null);
  const [ready, setReady] = useState<boolean>(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setCurrentActor(null);
        setMe(null);
        setDenied(null);
        setReady(true);
        return;
      }
      setReady(false);
      const res = await resolveStaffProfile(fbUser);
      if (res.status === "ok") {
        setCurrentActor(res.user);
        setMe(res.user);
        setDenied(null);
      } else {
        setCurrentActor(null);
        setMe(null);
        setDenied(res);
      }
      setReady(true);
    });
    return () => unsub();
  }, []);

  const handleLogout = async () => {
    setCurrentActor(null);
    await signOut(auth);
    setMe(null);
    setDenied(null);
  };

  if (!ready) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#F5F5F5]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-red-200 border-t-red-600 rounded-full animate-spin" />
          <p className="text-sm font-medium text-zinc-500">Connecting to Easy Admin...</p>
        </div>
      </div>
    );
  }

  if (denied) {
    return <AccessDeniedScreen resolution={denied} onSignOut={handleLogout} />;
  }

  if (!me) {
    return <LoginScreen />;
  }

  return <AdminShell me={me} onLogout={handleLogout} />;
}
