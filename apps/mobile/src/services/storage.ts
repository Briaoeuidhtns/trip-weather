import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CachedRouteBase, SavedTrip, UnitSystem } from '@trip-weather/core';

const KEYS = {
  LAST_ROUTE_BASE: 'tripweather.lastRouteBase.v1',
  SAVED_TRIPS: 'tripweather.savedTrips.v1',
  UNITS: 'tripweather.units.v1',
  COPILOT_STATE: 'tripweather.copilotState.v1',
} as const;

export type PersistedCopilotState = {
  active: boolean;
  voiceEnabled: boolean;
  overlayEnabled?: boolean;
  units: UnitSystem;
  departAtMs: number;
  notifiedAlertIds: string[];
};

export async function saveLastRouteBase(base: CachedRouteBase): Promise<void> {
  await AsyncStorage.setItem(KEYS.LAST_ROUTE_BASE, JSON.stringify(base));
}

export async function loadLastRouteBase(): Promise<CachedRouteBase | null> {
  const raw = await AsyncStorage.getItem(KEYS.LAST_ROUTE_BASE);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CachedRouteBase;
  } catch {
    return null;
  }
}

export async function loadSavedTrips(): Promise<SavedTrip[]> {
  const raw = await AsyncStorage.getItem(KEYS.SAVED_TRIPS);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as SavedTrip[];
  } catch {
    return [];
  }
}

export async function saveTripsList(trips: SavedTrip[]): Promise<void> {
  await AsyncStorage.setItem(KEYS.SAVED_TRIPS, JSON.stringify(trips));
}

export async function loadUnits(): Promise<UnitSystem> {
  const raw = await AsyncStorage.getItem(KEYS.UNITS);
  return raw === 'metric' ? 'metric' : 'imperial';
}

export async function saveUnits(units: UnitSystem): Promise<void> {
  await AsyncStorage.setItem(KEYS.UNITS, units);
}

export async function saveCopilotState(state: PersistedCopilotState): Promise<void> {
  await AsyncStorage.setItem(KEYS.COPILOT_STATE, JSON.stringify(state));
}

export async function loadCopilotState(): Promise<PersistedCopilotState | null> {
  const raw = await AsyncStorage.getItem(KEYS.COPILOT_STATE);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PersistedCopilotState;
  } catch {
    return null;
  }
}
