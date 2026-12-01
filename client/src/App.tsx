import { useEffect, useSyncExternalStore } from "react";
import { Switch, Route, Router, Redirect, Link, useLocation } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BookmarkProvider } from "@/lib/bookmarks";
import { SubscriptionProvider } from "@/hooks/use-subscription";
import { AuthProvider, useAuth } from "@/lib/auth";
import { PaywallModal } from "@/components/PaywallModal";
import AppSidebar from "@/components/AppSidebar";
import MobileNav from "@/components/MobileNav";
import GlobalSearch from "@/components/GlobalSearch";
import OverviewPage from "@/pages/overview";
import VideosPage from "@/pages/videos";
import CreatorsPage from "@/pages/creators";
import CreatorProfilePage from "@/pages/creator-profile";
import BrandProfilePage from "@/pages/brand-profile";
import ProductDetailPage from "@/pages/product-detail";
import ProductsPage from "@/pages/products";
import SavedPage from "@/pages/saved";
import PlansPage from "@/pages/plans";
import BillingPage from "@/pages/billing";
import SettingsPage from "@/pages/settings";
import LandingPage from "@/pages/landing";
import LoginPage from "@/pages/login";
import SignupPage from "@/pages/signup";
import ForgotPasswordPage from "@/pages/forgot-password";
import ResetPasswordPage from "@/pages/reset-password";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import SubscriptionSuccessPage from "@/pages/subscription-success";
import NotFound from "@/pages/not-found";
import { MaintenanceScreen } from "@/components/MaintenanceScreen";
import DataFreshness from "@/components/DataFreshness";
import { getServiceState, subscribeServiceState, startServiceWatch } from "@/lib/service-health";

function ProtectedRoute({ component: Component }: { component: React.ComponentType }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Redirect to="/login" />;
  return <Component />;
}

function DashboardLayout() {
  const [location] = useLocation();
  return (
    <div className="flex min-h-screen bg-background">
      <AppSidebar />
      {/* min-w-0 at every width: a flex item defaults to min-width:auto, which
          lets a wide table push the whole document wider instead of scrolling
          inside its own overflow-x-auto wrapper. It used to be lifted at md,
          and the products table then widened the page itself at 768 and 1280
          (scrollWidth 1457). The bottom padding clears the phone tab bar. */}
      <main className="flex-1 min-w-0 md:ml-[220px] min-h-screen pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
        {/* Top bar. Carries the global search at every width, so search is always
            one tap away and stays pinned while a list scrolls. The wordmark is
            phone-only; the desktop sidebar already has it. */}
        <header className="sticky top-0 z-30 h-14 flex items-center gap-3 px-4 border-b border-border bg-sidebar">
          <Link href="/dashboard" className="md:hidden flex items-center justify-center h-11 w-11 -ml-1.5 no-underline flex-shrink-0" aria-label="TikBase home">
            <div
              className="w-8 h-8 rounded-md flex items-center justify-center font-mono font-bold text-xs bg-primary text-primary-foreground"
            >
              TB
            </div>
          </Link>
          <GlobalSearch />
        </header>
        <DataFreshness tone="app" />

        {/* Routes take the page as a CHILD, not as `component={() => ...}`.
            The inline arrow was a new component type on every render of this
            layout, so opening the phone menu (a state change here) unmounted
            and remounted the page underneath: filters, page number and scroll
            position reset, and the data was fetched again. */}
        {/* Keyed on the route: a page that throws shows a message in place
            of itself, and navigating away clears it. */}
        <ErrorBoundary resetKey={location}>
        <Switch>
          <Route path="/dashboard"><ProtectedRoute component={VideosPage} /></Route>
          <Route path="/dashboard/overview"><ProtectedRoute component={OverviewPage} /></Route>
          <Route path="/dashboard/products"><ProtectedRoute component={ProductsPage} /></Route>
          <Route path="/dashboard/creators"><ProtectedRoute component={CreatorsPage} /></Route>
          {/* Before nothing else — :key is URL-encoded ('id%3A<digits>' for the
              numeric half of the creator universe). */}
          <Route path="/dashboard/creator/:key"><ProtectedRoute component={CreatorProfilePage} /></Route>
          <Route path="/dashboard/product/:id"><ProtectedRoute component={ProductDetailPage} /></Route>
          {/* :sellerId is URL-encoded — it is either a numeric seller id or
              'name:<shop>', and shop names contain spaces and slashes. */}
          <Route path="/dashboard/brand/:sellerId"><ProtectedRoute component={BrandProfilePage} /></Route>
          <Route path="/dashboard/saved"><ProtectedRoute component={SavedPage} /></Route>
          <Route path="/dashboard/plans"><ProtectedRoute component={PlansPage} /></Route>
          <Route path="/dashboard/billing"><ProtectedRoute component={BillingPage} /></Route>
          <Route path="/dashboard/settings"><ProtectedRoute component={SettingsPage} /></Route>
          <Route component={NotFound} />
        </Switch>
        </ErrorBoundary>
      </main>
      <MobileNav />
    </div>
  );
}

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (user) return <Redirect to="/dashboard" />;
  return <LandingPage />;
}

function PublicRoute({ component: Component }: { component: React.ComponentType }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (user) return <Redirect to="/dashboard" />;
  return <Component />;
}

function AppRouter() {
  // A reset email returns to `/#access_token=...&type=recovery`. The hash
  // router would read that as a path and show the 404, so recovery is decided
  // above the router, from the auth state, and replaces it until it is done.
  const { recovering } = useAuth();
  if (recovering) return <ResetPasswordPage />;

  return (
    <Switch>
      <Route path="/" component={RootRedirect} />
      <Route path="/login"><PublicRoute component={LoginPage} /></Route>
      <Route path="/signup"><PublicRoute component={SignupPage} /></Route>
      <Route path="/forgot-password"><PublicRoute component={ForgotPasswordPage} /></Route>
      <Route path="/subscription-success" component={SubscriptionSuccessPage} />
      {/* '/dashboard/*', not '/dashboard/:rest*': the named-param form matches a
          SINGLE trailing segment, which was invisible while every dashboard page
          was exactly two segments deep. /dashboard/creator/:key is the first
          three-segment route and fell through to the 404 without this. */}
      <Route path="/dashboard/*" component={DashboardLayout} />
      <Route path="/dashboard" component={DashboardLayout} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  // Outside every provider on purpose. AuthProvider, SubscriptionProvider and
  // BookmarkProvider all reach for the network as they mount, and while the
  // project is restricted those calls either fail or — worse — succeed with an
  // empty body that reads as real data. Nothing below this line mounts until
  // the backend is known to be there.
  const service = useSyncExternalStore(subscribeServiceState, getServiceState, getServiceState);
  useEffect(() => { startServiceWatch(); }, []);
  if (service === 'restricted') return <MaintenanceScreen />;

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <BookmarkProvider>
            <SubscriptionProvider>
              <Toaster />
              <PaywallModal />
              <Router hook={useHashLocation}>
                {/* Last resort for anything outside the dashboard shell. */}
                <ErrorBoundary>
                  <AppRouter />
                </ErrorBoundary>
              </Router>
            </SubscriptionProvider>
          </BookmarkProvider>
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
