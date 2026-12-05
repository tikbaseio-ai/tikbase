import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
import { ThemeProvider } from "@/lib/theme";
import { MotionRoot } from "@/components/Reveal";
import { rememberNext, peekNext, clearNext } from "@/lib/login-next";
import { APP_ALIASES } from "@/lib/route-aliases";
import { TermsPage, PrivacyPage, ContactPage } from "@/pages/legal";
import AppSidebar, { LogoMark } from "@/components/AppSidebar";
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
import ScriptsPage from "@/pages/scripts";
import PlansPage from "@/pages/plans";
import BillingPage from "@/pages/billing";
import SettingsPage from "@/pages/settings";
import { shouldResetScroll } from "@/lib/scroll-reset";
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

// A logged-out visitor on an app page goes to the login page, which says why
// ("Log in to view this page") and sends them back here afterwards.
function ProtectedRoute({ component: Component }: { component: React.ComponentType }) {
  const { user, loading } = useAuth();
  const [location] = useLocation();
  if (loading) return <PageSplash />;
  if (!user) {
    rememberNext(location);
    return <Redirect to="/login" />;
  }
  return <Component />;
}

function PageSplash() {
  return <div className="min-h-[100dvh] bg-background" aria-busy="true" />;
}

/** Signed-in destination: where they were headed if we remember, else the dashboard. */
function SignedInRedirect() {
  const [dest] = useState(() => peekNext() ?? '/dashboard');
  useEffect(() => { clearNext(); }, []);
  return <Redirect to={dest} />;
}

/** /overview, /videos, ... -> the real dashboard route. Logged-out visitors are then sent to login. */
function AliasRoute({ to }: { to: string }) {
  return <Redirect to={to} />;
}

function DashboardLayout() {
  const [location] = useLocation();
  // Each tab opens at its top, not wherever the previous one was scrolled to.
  const lastLocation = useRef<string | null>(null);
  useEffect(() => {
    if (shouldResetScroll(lastLocation.current, location)) window.scrollTo(0, 0);
    lastLocation.current = location;
  }, [location]);
  return (
    <div className="flex min-h-[100dvh] bg-background">
      <AppSidebar />
      {/* min-w-0 at every width: a flex item defaults to min-width:auto, which
          lets a wide table push the whole document wider instead of scrolling
          inside its own overflow-x-auto wrapper. The bottom padding clears the
          phone tab bar. */}
      <main className="flex-1 min-w-0 md:ml-[232px] min-h-[100dvh] flex flex-col pb-[calc(4.25rem+env(safe-area-inset-bottom))] md:pb-0">
        {/* Top bar: translucent and blurred, with the global search always one
            tap away and pinned while a list scrolls. The wordmark is phone-only;
            the desktop sidebar already has it. */}
        <header className="sticky top-0 z-30 h-16 flex items-center gap-3 px-4 md:px-8 border-b glass glass-hairline pt-[env(safe-area-inset-top)] box-content">
          <Link href="/dashboard" className="md:hidden flex items-center justify-center h-11 w-11 -ml-1.5 no-underline flex-shrink-0" aria-label="TikBase home">
            <LogoMark />
          </Link>
          <GlobalSearch />
        </header>

        {/* Routes take the page as a CHILD, not as `component={() => ...}`.
            The inline arrow was a new component type on every render of this
            layout, so opening the phone menu (a state change here) unmounted
            and remounted the page underneath: filters, page number and scroll
            position reset, and the data was fetched again. Keyed on the route:
            a page that throws shows a message in place of itself, and
            navigating away clears it. The layout as a whole is gated in
            AppRouter, so nothing in here renders for a logged-out visitor. */}
        <div className="flex-1">
          <ErrorBoundary resetKey={location}>
            <Switch>
              <Route path="/dashboard" component={VideosPage} />
              <Route path="/dashboard/videos" component={VideosPage} />
              <Route path="/dashboard/overview" component={OverviewPage} />
              <Route path="/dashboard/products" component={ProductsPage} />
              <Route path="/dashboard/creators" component={CreatorsPage} />
              {/* :key is URL-encoded ('id%3A<digits>' for the numeric half of
                  the creator universe). */}
              <Route path="/dashboard/creator/:key" component={CreatorProfilePage} />
              <Route path="/dashboard/product/:id" component={ProductDetailPage} />
              {/* :sellerId is URL-encoded: a numeric seller id or
                  'name:<shop>', and shop names contain spaces and slashes. */}
              <Route path="/dashboard/brand/:sellerId" component={BrandProfilePage} />
              <Route path="/dashboard/saved" component={SavedPage} />
              <Route path="/dashboard/scripts" component={ScriptsPage} />
              <Route path="/dashboard/scripts/:productId" component={ScriptsPage} />
              <Route path="/dashboard/plans" component={PlansPage} />
              <Route path="/dashboard/billing" component={BillingPage} />
              <Route path="/dashboard/settings" component={SettingsPage} />
              <Route component={NotFound} />
            </Switch>
          </ErrorBoundary>
        </div>

        <footer className="px-5 md:px-8 py-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <DataFreshness tone="app" />
          <nav aria-label="Legal" className="flex items-center gap-1 text-xs text-muted-foreground md:hidden">
            <Link href="/terms" className="inline-flex min-h-11 items-center px-2 no-underline hover:text-foreground">Terms</Link>
            <Link href="/privacy" className="inline-flex min-h-11 items-center px-2 no-underline hover:text-foreground">Privacy</Link>
            <Link href="/contact" className="inline-flex min-h-11 items-center px-2 no-underline hover:text-foreground">Contact</Link>
          </nav>
        </footer>
      </main>
      <MobileNav />
    </div>
  );
}

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <PageSplash />;
  if (user) return <SignedInRedirect />;
  return <LandingPage />;
}

/** /pricing: the public pricing section for visitors, the in-app plans page for members. */
function PricingRoute() {
  const { user, loading } = useAuth();
  if (loading) return <PageSplash />;
  if (user) return <Redirect to="/dashboard/plans" />;
  return <LandingPage scrollToId="pricing" />;
}

function PublicRoute({ component: Component }: { component: React.ComponentType }) {
  const { user, loading } = useAuth();
  if (loading) return <PageSplash />;
  if (user) return <SignedInRedirect />;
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
      <Route path="/pricing" component={PricingRoute} />
      <Route path="/terms" component={TermsPage} />
      <Route path="/privacy" component={PrivacyPage} />
      <Route path="/contact" component={ContactPage} />
      {/* Short app paths. Plans stays behind login like the rest of the app:
          checkout needs an account, so there is nothing to show a visitor who
          is not signed in. */}
      {Object.entries(APP_ALIASES).map(([from, to]) => (
        <Route key={from} path={from}><AliasRoute to={to} /></Route>
      ))}
      {/* '/dashboard/*', not '/dashboard/:rest*': the named-param form matches a
          SINGLE trailing segment, which was invisible while every dashboard page
          was exactly two segments deep. /dashboard/creator/:key is the first
          three-segment route and fell through to the 404 without this. */}
      <Route path="/dashboard/*"><ProtectedRoute component={DashboardLayout} /></Route>
      <Route path="/dashboard"><ProtectedRoute component={DashboardLayout} /></Route>
      <Route path="/product/:id">{(p) => <AliasRoute to={`/dashboard/product/${p.id}`} />}</Route>
      <Route path="/creator/:key">{(p) => <AliasRoute to={`/dashboard/creator/${p.key}`} />}</Route>
      <Route path="/brand/:sellerId">{(p) => <AliasRoute to={`/dashboard/brand/${p.sellerId}`} />}</Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  // Outside every provider on purpose. AuthProvider, SubscriptionProvider and
  // BookmarkProvider all reach for the network as they mount, and while the
  // project is restricted those calls either fail or, worse, succeed with an
  // empty body that reads as real data. Nothing below this line mounts until
  // the backend is known to be there.
  const service = useSyncExternalStore(subscribeServiceState, getServiceState, getServiceState);
  useEffect(() => { startServiceWatch(); }, []);
  if (service === 'restricted') return <MaintenanceScreen />;

  return (
    <ThemeProvider>
      <MotionRoot>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider delayDuration={150}>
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
      </MotionRoot>
    </ThemeProvider>
  );
}

export default App;
