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
  buildRouteWeather,
  clampStopIndex,
  currentDateTimeLocal,
  formatDateTimeLocal,
  localTimeZone,
  msUntilNextMinute,
  parseDateTimeLocal,
  resolveEvaluatedRoute,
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
  activeRoute: RouteWeather | null;
  selectedIndex: number;
  selectedPoint: WeatherPoint | null;
  setSelectedIndex: (index: number) => void;
  previewOffsetHours: number;
  setPreviewOffsetHours: (offsetHours: number) => void;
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
  const [previewOffsetHours, setPreviewOffsetHoursState] = useState<number>(search.offset ?? 0);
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
    setPreviewOffsetHoursState(search.offset ?? 0);
  }, [search.offset]);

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

  const queryKey = useMemo(
    () =>
      routeWeatherQueryKey(
        submittedRoute
          ? {
              from: submittedRoute.from,
              to: submittedRoute.to,
              departKey: submittedRoute.autoDepartAt
                ? 'auto'
                : `${submittedRoute.departAt}@${submittedRoute.tz ?? ''}`,
            }
          : null,
      ),
    [submittedRoute],
  );

  const routeWeatherQuery = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      if (!submittedRoute) throw new Error('Route search is missing.');
      return buildRouteWeather(
        submittedRoute.from,
        submittedRoute.to,
        parseDateTimeLocal(submittedRoute.departAt, submittedRoute.tz),
        units,
        [],
        signal,
      );
    },
    enabled: submittedRoute !== null,
    placeholderData: keepPreviousData,
    staleTime: ROUTE_WEATHER_STALE_TIME_MS,
  });

  // Locally re-evaluate when previewing departure offsets or switching units (zero network calls)
  const activeRoute = useMemo(() => {
    const raw = routeWeatherQuery.data;
    if (!raw) return null;
    return resolveEvaluatedRoute(raw.base, raw.departAt, previewOffsetHours, units);
  }, [previewOffsetHours, routeWeatherQuery.data, units]);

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

  const setPreviewOffsetHours = useCallback(
    (offsetHours: number) => {
      const next = Math.trunc(offsetHours);
      setPreviewOffsetHoursState(next);
      void navigate({
        to: '.',
        search: (prev) => ({
          ...prev,
          offset: next === 0 ? undefined : next,
        }),
        replace: true,
      });
    },
    [navigate],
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
      setPreviewOffsetHoursState(0);
      setSelectedIndexState(0);
      void navigate({
        to: '/',
        search: {
          from: nextFrom.trim(),
          to: nextTo.trim(),
          departAt: nextDepartAt,
          tz: nextDepartAt ? localTimeZone() : undefined,
          units: nextUnits === 'metric' ? 'metric' : undefined,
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
      setPreviewOffsetHoursState(0);
      void navigate({
        to: returnHome ? '/' : '.',
        search: (prev) => ({
          ...prev,
          from: submittedRoute.from,
          to: submittedRoute.to,
          departAt: committed,
          tz: localTimeZone(),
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

  const error = routeWeatherQuery.error instanceof Error ? routeWeatherQuery.error.message : '';
  const isAutoRefresh = Boolean(
    submittedRoute?.autoDepartAt &&
      activeRoute &&
      routeWeatherQuery.isFetching &&
      !routeWeatherQuery.isPlaceholderData,
  );
  const isPlanning = routeWeatherQuery.isFetching && !isAutoRefresh;
  const showSkeleton = routeWeatherQuery.isPlaceholderData && routeWeatherQuery.isFetching;

  const value = useMemo<TripContextValue>(
    () => ({
      search,
      submittedRoute,
      autoDepartAtValue,
      activeRoute,
      selectedIndex: clampedSelectedIndex,
      selectedPoint,
      setSelectedIndex,
      previewOffsetHours,
      setPreviewOffsetHours,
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
      isFetching: routeWeatherQuery.isFetching,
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
      error,
      hasResolvedInitialLocation,
      isAutoRefresh,
      isPlanning,
      mapLayer,
      planTrip,
      previewOffsetHours,
      routeWeatherQuery.isFetching,
      search,
      selectedPoint,
      setMapLayer,
      setPreviewOffsetHours,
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
