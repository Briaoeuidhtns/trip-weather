import React, {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { AppState } from 'react-native';
import {
  clampStopIndex,
  fetchRouteBase,
  isSameDepartureMinute,
  parseDateTimeLocal,
  resolveEvaluatedRoute,
  resolvePreviewDepartAt,
  ROUTE_WEATHER_STALE_TIME_MS,
  routeWeatherQueryKey,
  validateTripSearch,
  type CachedRouteBase,
  type MapLayer,
  type RouteWeather,
  type SavedTrip,
  type UnitSystem,
  type WeatherPoint,
} from '@trip-weather/core';
import { subscribeCopilotSession } from '../services/copilotTask';
import {
  loadCopilotState,
  loadLastRouteBase,
  loadLastRouteInput,
  loadSavedTrips,
  loadUnits,
  saveLastRouteBase,
  saveLastRouteInput,
  saveTripsList,
  saveUnits,
  type PersistedCopilotState,
  type StoredRouteInput,
} from '../services/storage';

export type SubmittedTrip = {
  from: string;
  to: string;
  waypoints: string[];
  departAtMs: number;
};

export type TripContextValue = {
  units: UnitSystem;
  setUnits: (next: UnitSystem) => Promise<void>;
  toggleUnits: () => Promise<void>;
  departAt: Date;
  setDepartAt: (next: Date) => void;
  submitted: SubmittedTrip | null;
  lastRouteInput: StoredRouteInput | null;
  submitTrip: (trip: SubmittedTrip) => void;
  activeRoute: RouteWeather | null;
  offlineBase: CachedRouteBase | null;
  isUsingOfflineCache: boolean;
  isFetching: boolean;
  error: Error | null;
  selectedIndex: number;
  selectedPoint: WeatherPoint | null;
  setSelectedIndex: (index: number) => void;
  previewDepartAt: Date | null;
  isPreviewing: boolean;
  setPreviewDepartAt: (next: Date | null) => void;
  commitPreviewDeparture: () => void;
  commitDepartureDate: (departAt: Date) => void;
  mapLayer: MapLayer;
  setMapLayer: (layer: MapLayer) => void;
  savedTrips: SavedTrip[];
  isSaved: boolean;
  toggleSaveTrip: () => Promise<void>;
  removeSavedTrip: (tripId: string) => Promise<void>;
  activeSession: PersistedCopilotState | null;
};

const TripContext = createContext<TripContextValue | null>(null);

export function TripProvider({ children }: { children: ReactNode }) {
  const [units, setUnitsState] = useState<UnitSystem>('imperial');
  const [departAt, setDepartAt] = useState<Date>(() => new Date());
  const [submitted, setSubmitted] = useState<SubmittedTrip | null>(null);
  const [lastRouteInput, setLastRouteInput] = useState<StoredRouteInput | null>(null);
  const [offlineBase, setOfflineBase] = useState<CachedRouteBase | null>(null);
  const [savedTrips, setSavedTrips] = useState<SavedTrip[]>([]);
  const [selectedIndex, setSelectedIndexState] = useState(0);
  const [mapLayer, setMapLayer] = useState<MapLayer>('temp');
  const [previewDepartAt, setPreviewDepartAtState] = useState<Date | null>(null);
  const [activeSession, setActiveSession] = useState<PersistedCopilotState | null>(null);

  const submitTrip = useCallback((trip: SubmittedTrip) => {
    setPreviewDepartAtState(null);
    setSelectedIndexState(0);
    setDepartAt(new Date(trip.departAtMs));
    setSubmitted(trip);
    const input: StoredRouteInput = {
      from: trip.from,
      to: trip.to,
      waypoints: trip.waypoints,
    };
    setLastRouteInput(input);
    void saveLastRouteInput(input);
  }, []);

  // Restore saved preferences, offline last trip + inputs, and active Live Drive state once at root
  useEffect(() => {
    let isMounted = true;
    void (async () => {
      const [storedUnits, storedTrips, cachedBase, storedInput, sessionState] = await Promise.all([
        loadUnits(),
        loadSavedTrips(),
        loadLastRouteBase(),
        loadLastRouteInput(),
        loadCopilotState(),
      ]);
      if (!isMounted) return;
      setUnitsState(storedUnits);
      setSavedTrips(storedTrips);
      setActiveSession(sessionState);
      if (storedInput) {
        setLastRouteInput(storedInput);
      }
      if (cachedBase) {
        setOfflineBase(cachedBase);
      }
    })();

    const syncLiveState = () => {
      void loadCopilotState().then((nextSession) => {
        if (!isMounted) return;
        setActiveSession(nextSession);
      });
    };

    const unsubSession = subscribeCopilotSession((nextState) => {
      if (!isMounted) return;
      setActiveSession(nextState);
    });

    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncLiveState();
      }
    });

    return () => {
      isMounted = false;
      unsubSession();
      appSub.remove();
    };
  }, []);

  // Handle trip deep links at root so direct navigation to /map, /departures, /charts, or /stops works
  useEffect(() => {
    const handleUrl = (url: string) => {
      const parsed = Linking.parse(url);
      if (!parsed.queryParams) return;
      const search = validateTripSearch(parsed.queryParams as Record<string, unknown>);
      if (!search.from || !search.to) return;

      const baseDepart = search.departAt
        ? parseDateTimeLocal(search.departAt, search.tz)
        : new Date();
      const preview = resolvePreviewDepartAt(baseDepart, search.previewAt, search.tz, search.offset);

      if (search.units) {
        setUnitsState(search.units);
        void saveUnits(search.units);
      }
      if (search.layer) {
        setMapLayer(search.layer);
      }
      submitTrip({
        from: search.from,
        to: search.to,
        waypoints: [],
        departAtMs: baseDepart.getTime(),
      });
      if (preview) {
        setPreviewDepartAtState(preview);
      }
      if (typeof search.stop === 'number') {
        setSelectedIndexState(search.stop);
      }
    };

    void Linking.getInitialURL().then((url) => {
      if (url) handleUrl(url);
    });
    const sub = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    return () => sub.remove();
  }, [submitTrip]);

  // Query key depends ONLY on route inputs (origin, destination, waypoints), NOT departure time
  const queryKey = useMemo(
    () =>
      routeWeatherQueryKey(
        submitted
          ? {
              from: submitted.from,
              to: submitted.to,
              waypoints: submitted.waypoints,
            }
          : null,
      ),
    [submitted?.from, submitted?.to, submitted?.waypoints],
  );

  const routeBaseQuery = useQuery({
    queryKey,
    queryFn: async () => {
      if (!submitted) throw new Error('Missing route');
      const base = await fetchRouteBase(submitted.from, submitted.to, submitted.waypoints);
      await Promise.all([
        saveLastRouteBase(base),
        saveLastRouteInput({
          from: submitted.from,
          to: submitted.to,
          waypoints: submitted.waypoints,
        }),
      ]);
      setOfflineBase(base);
      return base;
    },
    enabled: submitted !== null,
    staleTime: ROUTE_WEATHER_STALE_TIME_MS,
  });

  // Active route: live fetched base, or offline cached fallback when no live query has completed
  const activeRoute = useMemo(() => {
    const base = routeBaseQuery.data ?? (submitted ? null : offlineBase);
    return resolveEvaluatedRoute(base, departAt, previewDepartAt, units);
  }, [departAt, offlineBase, previewDepartAt, routeBaseQuery.data, submitted, units]);

  const isPreviewing = Boolean(previewDepartAt && !isSameDepartureMinute(previewDepartAt, departAt));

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
  const isUsingOfflineCache = Boolean(!routeBaseQuery.data && offlineBase && activeRoute);
  const isSaved = Boolean(
    activeRoute &&
      savedTrips.some((t) => t.from === activeRoute.fromLabel && t.to === activeRoute.toLabel),
  );

  const setSelectedIndex = useCallback(
    (index: number) => {
      const next = activeRoute ? clampStopIndex(index, activeRoute.points.length) : Math.max(0, Math.trunc(index));
      setSelectedIndexState(next);
    },
    [activeRoute],
  );

  const setPreviewDepartAt = useCallback(
    (next: Date | null) => {
      if (!next || isSameDepartureMinute(next, departAt)) {
        setPreviewDepartAtState(null);
      } else {
        setPreviewDepartAtState(new Date(next.getTime()));
      }
    },
    [departAt],
  );

  const setUnits = useCallback(async (next: UnitSystem) => {
    setUnitsState(next);
    await saveUnits(next);
  }, []);

  const toggleUnits = useCallback(async () => {
    const next: UnitSystem = units === 'imperial' ? 'metric' : 'imperial';
    setUnitsState(next);
    await saveUnits(next);
    void Haptics.selectionAsync();
  }, [units]);

  // Committing a departure time re-evaluates locally without discarding offline cache or rebuilding the route
  const commitDepartureDate = useCallback(
    (committed: Date) => {
      if (!activeRoute) return;
      const nextDate = new Date(committed.getTime());
      setDepartAt(nextDate);
      setPreviewDepartAtState(null);
      setSubmitted((prev) => (prev ? { ...prev, departAtMs: nextDate.getTime() } : null));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
    [activeRoute],
  );

  const commitPreviewDeparture = useCallback(() => {
    if (!activeRoute) return;
    commitDepartureDate(activeRoute.departAt);
  }, [activeRoute, commitDepartureDate]);

  const toggleSaveTrip = useCallback(async () => {
    if (!activeRoute) return;
    let next: SavedTrip[];
    if (isSaved) {
      next = savedTrips.filter(
        (t) => !(t.from === activeRoute.fromLabel && t.to === activeRoute.toLabel),
      );
    } else {
      const newTrip: SavedTrip = {
        id: `${Date.now()}`,
        name: `${activeRoute.fromLabel.split(',')[0]} → ${activeRoute.toLabel.split(',')[0]}`,
        from: activeRoute.fromLabel,
        to: activeRoute.toLabel,
        createdAtMs: Date.now(),
      };
      next = [newTrip, ...savedTrips].slice(0, 8);
    }
    setSavedTrips(next);
    await saveTripsList(next);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, [activeRoute, isSaved, savedTrips]);

  const removeSavedTrip = useCallback(
    async (tripId: string) => {
      const next = savedTrips.filter((t) => t.id !== tripId);
      setSavedTrips(next);
      await saveTripsList(next);
      void Haptics.selectionAsync();
    },
    [savedTrips],
  );

  const error = routeBaseQuery.error instanceof Error ? routeBaseQuery.error : null;

  const value = useMemo<TripContextValue>(
    () => ({
      units,
      setUnits,
      toggleUnits,
      departAt,
      setDepartAt,
      submitted,
      lastRouteInput,
      submitTrip,
      activeRoute,
      offlineBase,
      isUsingOfflineCache,
      isFetching: routeBaseQuery.isFetching,
      error,
      selectedIndex: clampedSelectedIndex,
      selectedPoint,
      setSelectedIndex,
      previewDepartAt,
      isPreviewing,
      setPreviewDepartAt,
      commitPreviewDeparture,
      commitDepartureDate,
      mapLayer,
      setMapLayer,
      savedTrips,
      isSaved,
      toggleSaveTrip,
      removeSavedTrip,
      activeSession,
    }),
    [
      activeRoute,
      activeSession,
      clampedSelectedIndex,
      commitDepartureDate,
      commitPreviewDeparture,
      departAt,
      error,
      isPreviewing,
      isSaved,
      isUsingOfflineCache,
      lastRouteInput,
      mapLayer,
      offlineBase,
      previewDepartAt,
      removeSavedTrip,
      routeBaseQuery.isFetching,
      savedTrips,
      selectedPoint,
      setPreviewDepartAt,
      setSelectedIndex,
      setUnits,
      submitTrip,
      submitted,
      toggleSaveTrip,
      toggleUnits,
      units,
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
