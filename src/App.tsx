import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout, LoadingScreen } from './components/Layout';
import { NewYearCelebrationToasts } from './components/NewYearCelebrationToasts';
import { NewYearFireworks } from './components/NewYearFireworks';
import { NewYearScenery } from './components/NewYearScenery';
import { ScrollToTop } from './components/ScrollToTop';
import { SeasonalSnowfall } from './components/SeasonalSnowfall';
import { WatermarkShield } from './components/WatermarkShield';
import { AppProvider, useApp } from './context/AppContext';
import { type SeasonalThemeMode, useSeasonalTheme } from './lib/seasonalWinter';
import { AccountPage } from './pages/AccountPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { CakesPage } from './pages/CakesPage';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { ContactPage } from './pages/ContactPage';
import { FoodLicencePage } from './pages/FoodLicencePage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { MenuPage } from './pages/MenuPage';
import { OrdersPage } from './pages/OrdersPage';
import { PixelCraftStudioPage } from './pages/PixelCraftStudioPage';
import { RefundPolicyPage } from './pages/RefundPolicyPage';
import { SecurityCentrePage } from './pages/SecurityCentrePage';
import { TermsAndConditionsPage } from './pages/TermsAndConditionsPage';
import { TrackOrderPage } from './pages/TrackOrderPage';

function AppRoutes({ seasonalTheme }: { seasonalTheme: SeasonalThemeMode }) {
  const { initialLoading, authReady } = useApp();
  const { pathname } = useLocation();
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);

  const isAdminRoute = pathname.startsWith('/admin');
  const isQuietRoute = pathname.startsWith('/checkout') || pathname.startsWith('/cart');
  const showNewYearLayers = seasonalTheme === 'new-year' && !isAdminRoute;

  useEffect(() => {
    if (initialLoading) {
      setWelcomeDismissed(false);
      return;
    }
    // Brief smooth CSS fade transition without blocking startup
    const timer = window.setTimeout(() => {
      setWelcomeDismissed(true);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [initialLoading]);

  const progressPercent = initialLoading ? (authReady ? 78 : 44) : 100;
  // During the welcome screen, sit above z-50 backdrop and strictly below the z-[55] loading card.
  // Once dismissed, stay strictly above NewYearScenery (z-0) and behind <main>/<header>/<footer> (z-20/40).
  const fireworksZClass = !welcomeDismissed ? 'z-[51]' : 'z-[12]';

  return (
    <>
      {showNewYearLayers && (
        <>
          <NewYearScenery variant={!welcomeDismissed ? 'loading' : 'page'} />
          <SeasonalSnowfall
            zClass={!welcomeDismissed ? 'z-[50]' : 'z-[11]'}
            densityScale={!welcomeDismissed ? 0.45 : isQuietRoute ? 0.22 : 0.38}
          />
          <NewYearFireworks subtle={isQuietRoute} zClass={fireworksZClass} />
          <NewYearCelebrationToasts />
        </>
      )}
      {!welcomeDismissed && (
        <LoadingScreen
          progressPercent={progressPercent}
          fadingOut={!initialLoading}
          seasonalTheme={seasonalTheme}
        />
      )}
      {!initialLoading && (
        <Layout seasonalTheme={seasonalTheme}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/menu" element={<MenuPage />} />
            <Route path="/cakes" element={<CakesPage />} />
            <Route path="/cart" element={<CartPage />} />
            <Route path="/checkout" element={<CheckoutPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/orders" element={<OrdersPage />} />
            <Route path="/track" element={<TrackOrderPage />} />
            <Route path="/track/:orderId" element={<TrackOrderPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/terms" element={<TermsAndConditionsPage />} />
            <Route path="/terms-and-conditions" element={<TermsAndConditionsPage />} />
            <Route path="/refund-policy" element={<RefundPolicyPage />} />
            <Route path="/cancellation-policy" element={<RefundPolicyPage />} />
            <Route path="/food-licence" element={<FoodLicencePage />} />
            <Route path="/crafted-by-pixel-craft-studio" element={<PixelCraftStudioPage />} />
            <Route path="/admin" element={<AdminDashboardPage />} />
            <Route path="/admin/security" element={<SecurityCentrePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      )}
    </>
  );
}

export default function App() {
  const seasonalTheme = useSeasonalTheme();

  useEffect(() => {
    document.documentElement.lang = 'en';
    document.documentElement.dir = 'ltr';
    try {
      window.localStorage.removeItem('zk_preferred_language');
    } catch {
      // Ignore storage access restrictions
    }
  }, []);

  return (
    <ErrorBoundary>
      <WatermarkShield />
      <AppProvider>
        <BrowserRouter>
          <ScrollToTop />
          <AppRoutes seasonalTheme={seasonalTheme} />
        </BrowserRouter>
      </AppProvider>
    </ErrorBoundary>
  );
}
