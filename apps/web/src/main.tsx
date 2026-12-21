import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router';
import { validateTripSearch } from '@trip-weather/core';
import App from './App';
import DeparturesPage from './pages/DeparturesPage';
import MapPage from './pages/MapPage';
import StopsPage from './pages/StopsPage';
import { TripProvider } from './state/TripContext';
import './styles.css';

const ChartsPage = lazy(() => import('./pages/ChartsPage'));

const queryClient = new QueryClient();

function RootLayout() {
  return (
    <TripProvider>
      <Outlet />
    </TripProvider>
  );
}

function ChartsRouteView() {
  return (
    <Suspense fallback={<div className="page-shell"><div className="card chart-fallback">Loading forecast curves...</div></div>}>
      <ChartsPage />
    </Suspense>
  );
}

const rootRoute = createRootRoute({
  validateSearch: validateTripSearch,
  component: RootLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: App,
});

const departuresRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/departures',
  component: DeparturesPage,
});

const mapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/map',
  component: MapPage,
});

const chartsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/charts',
  component: ChartsRouteView,
});

const stopsIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/stops',
  component: StopsPage,
});

const stopDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/stops/$index',
  component: StopsPage,
});

const router = createRouter({
  routeTree: rootRoute.addChildren([
    indexRoute,
    departuresRoute,
    mapRoute,
    chartsRoute,
    stopsIndexRoute,
    stopDetailRoute,
  ]),
  basepath: import.meta.env.BASE_URL.replace(/\/$/, '') || '/',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
