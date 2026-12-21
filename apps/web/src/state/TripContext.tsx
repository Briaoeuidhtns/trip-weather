import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  buildFallbackLinkPreview,
  buildRouteLinkPreview,
  clampStopIndex,
  currentDateTimeLocal,
  fetchRouteBase,
  formatDateTimeLocal,
  isSameDepartureMinute,
  localTimeZone,
  msUntilNextMinute,
  parseDateTimeLocal,
  resolveEvaluatedRoute,
  resolvePreviewDepartAt,
  ROUTE_WEATHER_STALE_TIME_MS,
  routeWeatherQueryKey,
  type MapLayer,
  type RouteWeather,
  type TripSearchParams,
  type UnitSystem,
  type WeatherPoint,
} from '@trip-weather/core';

export type UserCoord = {
  lat: number;
  lon: number;
  label: string;
};

export type SubmittedWebRoute = {
  from: string;
  to: string;
  departAt: string;
  tz?: string;
  autoDepartAt: boolean;
};

export type TripContextValue = {
  search: TripSearchParams;
  submittedRoute: SubmittedWebRoute | null;
  autoDepartAtValue: string;
  committedDepartAt: Date;
  previewDepartAt: Date | null;
  isPreviewing: boolean;
  setPreviewDepartAt: (next: Date | null, options?: { navigateTo?: '/map' | '/departures' | '/' }) => void;
  activeRoute: RouteWeather | null;
  selectedIndex: number;
  selectedPoint: WeatherPoint | null;
  setSelectedIndex: (index: number) => void;
  mapLayer: MapLayer;
  setMapLayer: (layer: MapLayer) => void;
  units: UnitSystem;
  setUnits: (units: UnitSystem) => void;
  planTrip: (
    nextFrom: string,
    nextTo: string,
    nextDepartAt?: string,
    nextUnits?: UnitSystem,
  ) => void;
  commitPreviewDeparture: () => void;
  commitDepartureDate: (departAt: Date, returnHome?: boolean) => void;
  error: string;
  isPlanning: boolean;
  isAutoRefresh: boolean;
  showSkeleton: boolean;
  isFetching: boolean;
  userCoord: UserCoord | null;
  setUserCoord: (coord: UserCoord | null) => void;
  hasResolvedInitialLocation: boolean;
};

const TripContext = createContext<TripContextValue | null>(null);

export function TripProvider({ children }: { children: ReactNode }) {
  const search = useSearch({ from: '__root__' });
  const navigate = useNavigate();

  const [autoDepartAtValue, setAutoDepartAtValue] = useState<string>(() => currentDateTimeLocal());
  const [units, setUnitsState] = useState<UnitSystem>(search.units ?? 'imperial');
  const [selectedIndex, setSelectedIndexState] = useState<number>(search.stop ?? 0);
  const [mapLayer, setMapLayerState] = useState<MapLayer>(search.layer ?? 'temp');
  const [userCoord, setUserCoord] = useState<UserCoord | null>(null);
  const [hasResolvedInitialLocation, setHasResolvedInitialLocation] = useState(false);

  // Sync local view state when URL search params change (e.g., browser back/forward or deep link)
  useEffect(() => {
    setUnitsState(search.units ?? 'imperial');
  }, [search.units]);

  useEffect(() => {
    setSelectedIndexState(search.stop ?? 0);
  }, [search.stop]);

  useEffect(() => {
    setMapLayerState(search.layer ?? 'temp');
  }, [search.layer]);

  // Keep auto departure timestamp aligned to the current minute
  useEffect(() => {
    const updateDepartAt = () => setAutoDepartAtValue(currentDateTimeLocal());
    updateDepartAt();
    let interval: number | undefined;
    const timeout = window.setTimeout(() => {
      updateDepartAt();
      interval = window.setInterval(updateDepartAt, 60_000);
    }, msUntilNextMinute());

    return () => {
      window.clearTimeout(timeout);
      if (interval !== undefined) window.clearInterval(interval);
    };
  }, []);

  // Resolve browser geolocation once at root so all views share it
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setHasResolvedInitialLocation(true);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        const label = `Current location (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`;
        setUserCoord({ lat: latitude, lon: longitude, label });
        setHasResolvedInitialLocation(true);
      },
      () => {
        setHasResolvedInitialLocation(true);
      },
      { timeout: 6000 },
    );
  }, []);

  const submittedRoute = useMemo<SubmittedWebRoute | null>(() => {
    if (!search.from || !search.to) return null;
    return {
      from: search.from,
      to: search.to,
      departAt: search.departAt ?? autoDepartAtValue,
      tz: search.departAt ? search.tz : undefined,
      autoDepartAt: search.departAt === undefined,
    };
  }, [autoDepartAtValue, search.departAt, search.from, search.to, search.tz]);

  // Committed departure stays synced to the ticking minute when autoDepartAt is active
  const committedDepartAt = useMemo(() => {
    if (!submittedRoute || submittedRoute.autoDepartAt) {
      return parseDateTimeLocal(autoDepartAtValue);
    }
    return parseDateTimeLocal(submittedRoute.departAt, submittedRoute.tz);
  }, [autoDepartAtValue, submittedRoute]);

  // Preview departure derived directly from URL search params (absolute previewAt or legacy offset)
  const previewDepartAt = useMemo(
    () => resolvePreviewDepartAt(committedDepartAt, search.previewAt, search.tz, search.offset),
    [committedDepartAt, search.offset, search.previewAt, search.tz],
  );
  const isPreviewing = previewDepartAt !== null;

  // Query key depends ONLY on route geometry/origin/destination (not departure time)
  const queryKey = useMemo(
    () =>
      routeWeatherQueryKey(
        submittedRoute
          ? {
              from: submittedRoute.from,
              to: submittedRoute.to,
            }
          : null,
      ),
    [submittedRoute?.from, submittedRoute?.to],
  );

  const routeBaseQuery = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      if (!submittedRoute) throw new Error('Route search is missing.');
      return fetchRouteBase(submittedRoute.from, submittedRoute.to, [], signal);
    },
    enabled: submittedRoute !== null,
    placeholderData: keepPreviousData,
    staleTime: ROUTE_WEATHER_STALE_TIME_MS,
  });

  // Locally re-evaluate whenever committed departure, preview timestamp, or units change (zero network calls)
  const activeRoute = useMemo(() => {
    const base = routeBaseQuery.data ?? null;
    return resolveEvaluatedRoute(base, committedDepartAt, previewDepartAt, units);
  }, [committedDepartAt, previewDepartAt, routeBaseQuery.data, units]);

  // Keep browser tab title synced with the active route
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (activeRoute) {
      document.title = buildRouteLinkPreview(activeRoute, { units }).pageTitle;
    } else if (submittedRoute) {
      document.title = buildFallbackLinkPreview(submittedRoute.from, submittedRoute.to).pageTitle;
    } else {
      document.title = 'Trip Weather';
    }
  }, [activeRoute, submittedRoute, units]);

  const clampedSelectedIndex = useMemo(
    () => clampStopIndex(selectedIndex, activeRoute?.points.length ?? 0),
    [activeRoute?.points.length, selectedIndex],
  );

  useEffect(() => {
    if (activeRoute && clampedSelectedIndex !== selectedIndex) {
      setSelectedIndexState(clampedSelectedIndex);
    }
  }, [activeRoute, clampedSelectedIndex, selectedIndex]);

  const selectedPoint = activeRoute ? activeRoute.points[clampedSelectedIndex] ?? activeRoute.points[0] : null;

  const setSelectedIndex = useCallback(
    (index: number) => {
      const next = activeRoute ? clampStopIndex(index, activeRoute.points.length) : Math.max(0, Math.trunc(index));
      setSelectedIndexState(next);
      void navigate({
        to: '.',
        search: (prev) => ({
          ...prev,
          stop: next === 0 ? undefined : next,
        }),
        replace: true,
      });
    },
    [activeRoute, navigate],
  );

  const setPreviewDepartAt = useCallback(
    (next: Date | null, options?: { navigateTo?: '/map' | '/departures' | '/' }) => {
      const clearPreview = !next || isSameDepartureMinute(next, committedDepartAt);
      const nextPreviewAt = clearPreview ? undefined : formatDateTimeLocal(next);
      const tz = nextPreviewAt ? localTimeZone() : undefined;
      void navigate({
        to: options?.navigateTo ?? '.',
        search: (prev) => ({
          ...prev,
          previewAt: nextPreviewAt,
          tz: prev.departAt ? prev.tz : tz,
          offset: undefined,
        }),
        replace: !options?.navigateTo,
      });
    },
    [committedDepartAt, navigate],
  );

  const setMapLayer = useCallback(
    (layer: MapLayer) => {
      setMapLayerState(layer);
      void navigate({
        to: '.',
        search: (prev) => ({
          ...prev,
          layer: layer === 'temp' ? undefined : layer,
        }),
        replace: true,
      });
    },
    [navigate],
  );

  const setUnits = useCallback(
    (next: UnitSystem) => {
      setUnitsState(next);
      if (submittedRoute || search.units !== undefined) {
        void navigate({
          to: '.',
          search: (prev) => ({
            ...prev,
            units: next === 'metric' ? 'metric' : undefined,
          }),
          replace: true,
        });
      }
    },
    [navigate, search.units, submittedRoute],
  );

  const planTrip = useCallback(
    (
      nextFrom: string,
      nextTo: string,
      nextDepartAt?: string,
      nextUnits: UnitSystem = units,
    ) => {
      setSelectedIndexState(0);
      void navigate({
        to: '/',
        search: {
          from: nextFrom.trim(),
          to: nextTo.trim(),
          departAt: nextDepartAt,
          tz: nextDepartAt ? localTimeZone() : undefined,
          units: nextUnits === 'metric' ? 'metric' : undefined,
          previewAt: undefined,
          offset: undefined,
          stop: undefined,
          layer: mapLayer === 'temp' ? undefined : mapLayer,
        },
      });
    },
    [mapLayer, navigate, units],
  );

  const commitDepartureDate = useCallback(
    (departAt: Date, returnHome = false) => {
      if (!activeRoute || !submittedRoute) return;
      const committed = formatDateTimeLocal(departAt);
      void navigate({
        to: returnHome ? '/' : '.',
        search: (prev) => ({
          ...prev,
          from: submittedRoute.from,
          to: submittedRoute.to,
          departAt: committed,
          tz: localTimeZone(),
          previewAt: undefined,
          offset: undefined,
        }),
      });
    },
    [activeRoute, navigate, submittedRoute],
  );

  const commitPreviewDeparture = useCallback(() => {
    if (!activeRoute) return;
    commitDepartureDate(activeRoute.departAt, false);
  }, [activeRoute, commitDepartureDate]);

  const error = routeBaseQuery.error instanceof Error ? routeBaseQuery.error.message : '';
  const isAutoRefresh = Boolean(
    submittedRoute?.autoDepartAt &&
      activeRoute &&
      routeBaseQuery.isFetching &&
      !routeBaseQuery.isPlaceholderData,
  );
  const isPlanning = routeBaseQuery.isFetching && !isAutoRefresh;
  const showSkeleton = routeBaseQuery.isPlaceholderData && routeBaseQuery.isFetching;

  const value = useMemo<TripContextValue>(
    () => ({
      search,
      submittedRoute,
      autoDepartAtValue,
      committedDepartAt,
      previewDepartAt,
      isPreviewing,
      setPreviewDepartAt,
      activeRoute,
      selectedIndex: clampedSelectedIndex,
      selectedPoint,
      setSelectedIndex,
      mapLayer,
      setMapLayer,
      units,
      setUnits,
      planTrip,
      commitPreviewDeparture,
      commitDepartureDate,
      error,
      isPlanning,
      isAutoRefresh,
      showSkeleton,
      isFetching: routeBaseQuery.isFetching,
      userCoord,
      setUserCoord,
      hasResolvedInitialLocation,
    }),
    [
      activeRoute,
      autoDepartAtValue,
      clampedSelectedIndex,
      commitDepartureDate,
      commitPreviewDeparture,
      committedDepartAt,
      error,
      hasResolvedInitialLocation,
      isAutoRefresh,
      isPlanning,
      isPreviewing,
      mapLayer,
      planTrip,
      previewDepartAt,
      routeBaseQuery.isFetching,
      search,
      selectedPoint,
      setMapLayer,
      setPreviewDepartAt,
      setSelectedIndex,
      setUnits,
      showSkeleton,
      submittedRoute,
      units,
      userCoord,
    ],
  );

  return <TripContext.Provider value={value}>{children}</TripContext.Provider>;
}

export function useTrip(): TripContextValue {
  const ctx = useContext(TripContext);
  if (!ctx) {
    throw new Error('useTrip must be used within a TripProvider.');
  }
  return ctx;
}
