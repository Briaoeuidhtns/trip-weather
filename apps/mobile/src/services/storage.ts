import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CachedRouteBase, Coordinate, SavedTrip, UnitSystem } from '@trip-weather/core';

const KEYS = {
  LAST_ROUTE_BASE: 'tripweather.lastRouteBase.v1',
  LAST_ROUTE_INPUT: 'tripweather.lastRouteInput.v1',
  ACTIVE_COPILOT_ROUTE_BASE: 'tripweather.activeCopilotRouteBase.v1',
  SAVED_TRIPS: 'tripweather.savedTrips.v1',
  UNITS: 'tripweather.units.v1',
  COPILOT_STATE: 'tripweather.copilotState.v1',
  VOICE_ID: 'tripweather.voiceId.v1',
  DRIVE_PREFS: 'tripweather.drivePrefs.v1',
} as const;

export type StoredRouteInput = {
  from: string;
  to: string;
  waypoints: string[];
};

export type DrivePreferences = {
  voiceEnabled: boolean;
  overlayEnabled: boolean;
};

const DEFAULT_DRIVE_PREFS: DrivePreferences = {
  voiceEnabled: true,
  overlayEnabled: true,
};

export type CopilotMode = 'route' | 'free-drive';
export type CopilotTrackingMode = 'background' | 'foreground-only';

export type PersistedCopilotState = {
  active: boolean;
  mode?: CopilotMode;
  trackingMode?: CopilotTrackingMode;
  autoStarted?: boolean;
  routeToLabel?: string | null;
  detectedDestination?: string | null;
  freeDriveHeading?: number | null;
  freeDriveOrigin?: Coordinate | null;
  freeDriveUpdatedAtMs?: number;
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

export async function saveLastRouteInput(input: StoredRouteInput): Promise<void> {
  await AsyncStorage.setItem(KEYS.LAST_ROUTE_INPUT, JSON.stringify(input));
}

export async function loadLastRouteInput(): Promise<StoredRouteInput | null> {
  const raw = await AsyncStorage.getItem(KEYS.LAST_ROUTE_INPUT);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredRouteInput>;
    if (typeof parsed.from !== 'string' || typeof parsed.to !== 'string') return null;
    return {
      from: parsed.from,
      to: parsed.to,
      waypoints: Array.isArray(parsed.waypoints)
        ? parsed.waypoints.filter((w): w is string => typeof w === 'string')
        : [],
    };
  } catch {
    return null;
  }
}

export async function saveActiveCopilotRouteBase(base: CachedRouteBase): Promise<void> {
  await AsyncStorage.setItem(KEYS.ACTIVE_COPILOT_ROUTE_BASE, JSON.stringify(base));
}

export async function loadActiveCopilotRouteBase(): Promise<CachedRouteBase | null> {
  const raw = await AsyncStorage.getItem(KEYS.ACTIVE_COPILOT_ROUTE_BASE);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CachedRouteBase;
  } catch {
    return null;
  }
}

export async function clearActiveCopilotRouteBase(): Promise<void> {
  await AsyncStorage.removeItem(KEYS.ACTIVE_COPILOT_ROUTE_BASE);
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

export async function loadVoiceId(): Promise<string | null> {
  const raw = await AsyncStorage.getItem(KEYS.VOICE_ID);
  return raw && raw.trim().length > 0 ? raw : null;
}

export async function saveVoiceId(voiceId: string | null): Promise<void> {
  if (!voiceId) {
    await AsyncStorage.removeItem(KEYS.VOICE_ID);
    return;
  }
  await AsyncStorage.setItem(KEYS.VOICE_ID, voiceId);
}

export async function loadDrivePreferences(): Promise<DrivePreferences> {
  const raw = await AsyncStorage.getItem(KEYS.DRIVE_PREFS);
  if (!raw) return DEFAULT_DRIVE_PREFS;
  try {
    const parsed = JSON.parse(raw) as Partial<DrivePreferences>;
    return {
      voiceEnabled: parsed.voiceEnabled ?? DEFAULT_DRIVE_PREFS.voiceEnabled,
      overlayEnabled: parsed.overlayEnabled ?? DEFAULT_DRIVE_PREFS.overlayEnabled,
    };
  } catch {
    return DEFAULT_DRIVE_PREFS;
  }
}

export async function saveDrivePreferences(prefs: DrivePreferences): Promise<void> {
  await AsyncStorage.setItem(KEYS.DRIVE_PREFS, JSON.stringify(prefs));
}
