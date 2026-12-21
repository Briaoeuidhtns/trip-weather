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
import { AppState } from 'react-native';
import {
  buildRouteWeather,
  clampStopIndex,
  resolveEvaluatedRoute,
  ROUTE_WEATHER_STALE_TIME_MS,
  routeWeatherQueryKey,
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
  loadSavedTrips,
  loadUnits,
  saveLastRouteBase,
  saveTripsList,
  saveUnits,
  type PersistedCopilotState,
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
  submitTrip: (trip: SubmittedTrip) => void;
  activeRoute: RouteWeather | null;
  offlineBase: CachedRouteBase | null;
  isUsingOfflineCache: boolean;
  isFetching: boolean;
  error: Error | null;
  selectedIndex: number;
  selectedPoint: WeatherPoint | null;
  setSelectedIndex: (index: number) => void;
  previewOffsetHours: number;
  setPreviewOffsetHours: (offsetHours: number) => void;
  commitPreviewDeparture: (fallbackFrom?: string, fallbackTo?: string, fallbackWaypoints?: string[]) => void;
  commitDepartureDate: (departAt: Date, fallbackFrom?: string, fallbackTo?: string, fallbackWaypoints?: string[]) => void;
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
  const [offlineBase, setOfflineBase] = useState<CachedRouteBase | null>(null);
  const [savedTrips, setSavedTrips] = useState<SavedTrip[]>([]);
  const [selectedIndex, setSelectedIndexState] = useState(0);
  const [mapLayer, setMapLayer] = useState<MapLayer>('temp');
  const [previewOffsetHours, setPreviewOffsetHours] = useState(0);
  const [activeSession, setActiveSession] = useState<PersistedCopilotState | null>(null);

  // Restore saved preferences, offline last trip, and active Live Drive state once at root
  useEffect(() => {
    let isMounted = true;
    void (async () => {
      const [storedUnits, storedTrips, cachedBase, sessionState] = await Promise.all([
        loadUnits(),
        loadSavedTrips(),
        loadLastRouteBase(),
        loadCopilotState(),
      ]);
      if (!isMounted) return;
      setUnitsState(storedUnits);
      setSavedTrips(storedTrips);
      setActiveSession(sessionState);
      if (cachedBase) {
        setOfflineBase(cachedBase);
      }
    })();

    const syncLiveState = () => {
      void Promise.all([loadLastRouteBase(), loadCopilotState()]).then(([nextBase, nextSession]) => {
        if (!isMounted) return;
        if (nextBase) setOfflineBase(nextBase);
        setActiveSession(nextSession);
      });
    };

    const unsubSession = subscribeCopilotSession((nextState) => {
      if (!isMounted) return;
      setActiveSession(nextState);
      void loadLastRouteBase().then((nextBase) => {
        if (isMounted && nextBase) setOfflineBase(nextBase);
      });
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

  const queryKey = useMemo(
    () =>
      routeWeatherQueryKey(
        submitted
          ? {
              from: submitted.from,
              to: submitted.to,
              waypoints: submitted.waypoints,
              departKey: submitted.departAtMs,
            }
          : null,
      ),
    [submitted],
  );

  const routeQuery = useQuery({
    queryKey,
    queryFn: async () => {
      if (!submitted) throw new Error('Missing route');
      const result = await buildRouteWeather(
        submitted.from,
        submitted.to,
        new Date(submitted.departAtMs),
        units,
        submitted.waypoints,
      );
      await saveLastRouteBase(result.base);
      setOfflineBase(result.base);
      return result;
    },
    enabled: submitted !== null,
    staleTime: ROUTE_WEATHER_STALE_TIME_MS,
  });

  // Active route: live query result, or offline cached fallback if user opens app in a dead zone
  const activeRoute = useMemo(() => {
    const base = routeQuery.data?.base ?? (submitted ? null : offlineBase);
    const baseDepart = routeQuery.data?.departAt ?? departAt;
    return resolveEvaluatedRoute(base, baseDepart, previewOffsetHours, units);
  }, [departAt, offlineBase, previewOffsetHours, routeQuery.data, submitted, units]);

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
  const isUsingOfflineCache = Boolean(!routeQuery.data && offlineBase && activeRoute);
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

  const submitTrip = useCallback((trip: SubmittedTrip) => {
    setPreviewOffsetHours(0);
    setSelectedIndexState(0);
    setDepartAt(new Date(trip.departAtMs));
    setSubmitted(trip);
  }, []);

  const commitDepartureDate = useCallback(
    (
      committed: Date,
      fallbackFrom?: string,
      fallbackTo?: string,
      fallbackWaypoints: string[] = [],
    ) => {
      if (!activeRoute) return;
      const nextDate = new Date(committed.getTime());
      setDepartAt(nextDate);
      setPreviewOffsetHours(0);
      setSubmitted((prev) =>
        prev
          ? { ...prev, departAtMs: nextDate.getTime() }
          : {
              from: fallbackFrom?.trim() || activeRoute.fromLabel,
              to: fallbackTo?.trim() || activeRoute.toLabel,
              waypoints: fallbackWaypoints,
              departAtMs: nextDate.getTime(),
            },
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
    [activeRoute],
  );

  const commitPreviewDeparture = useCallback(
    (fallbackFrom?: string, fallbackTo?: string, fallbackWaypoints: string[] = []) => {
      if (!activeRoute) return;
      commitDepartureDate(activeRoute.departAt, fallbackFrom, fallbackTo, fallbackWaypoints);
    },
    [activeRoute, commitDepartureDate],
  );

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

  const error = routeQuery.error instanceof Error ? routeQuery.error : null;

  const value = useMemo<TripContextValue>(
    () => ({
      units,
      setUnits,
      toggleUnits,
      departAt,
      setDepartAt,
      submitted,
      submitTrip,
      activeRoute,
      offlineBase,
      isUsingOfflineCache,
      isFetching: routeQuery.isFetching,
      error,
      selectedIndex: clampedSelectedIndex,
      selectedPoint,
      setSelectedIndex,
      previewOffsetHours,
      setPreviewOffsetHours,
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
      isSaved,
      isUsingOfflineCache,
      mapLayer,
      offlineBase,
      previewOffsetHours,
      removeSavedTrip,
      routeQuery.isFetching,
      savedTrips,
      selectedPoint,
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
