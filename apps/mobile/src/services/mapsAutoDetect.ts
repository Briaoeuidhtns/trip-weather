import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { AppRegistry, DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import {
  buildHeadingCorridorWeather,
  buildRouteWeather,
  distanceFromStartMiles,
  distanceMetersCoords,
  evaluateRouteAtDeparture,
  FAR_FROM_START_MILES,
  headingLabel,
  locateOnRoute,
  metersToMiles,
  type CachedRouteBase,
  type Coordinate,
  type RouteWeather,
  type UnitSystem,
} from '@trip-weather/core';
import { BackgroundPermissionRequiredError, startCopilotSession, stopCopilotSession } from './copilotTask';
import { hideWeatherOverlay } from './overlay';
import { loadCopilotState, loadDrivePreferences, loadLastRouteBase, loadUnits } from './storage';

const HEADLESS_TASK_NAME = 'TripWeatherMapsAutoDetect';
const STATUS_EVENT_NAME = 'MapsAutoDetectStatusChanged';
const PLANNED_ROUTE_REUSE_MAX_AGE_MS = 4 * 60 * 60_000;
const MAX_PLAUSIBLE_DRIVE_MILES = 3500;

export type MapsAutoDetectStatus = {
  enabled: boolean;
  notificationAccess: boolean;
  navActive: boolean;
  autoStartedSession: boolean;
  lastDestination: string | null;
  lastDestinationSource: string | null;
  lastDestinationTimestampMs: number;
  lastNavSubtext: string | null;
  lastStatusNote: string | null;
};

type NativeMapsAutoDetect = {
  isNotificationAccessGranted: () => Promise<boolean>;
  openNotificationAccessSettings: () => Promise<void>;
  openAppDetailsSettings: () => Promise<void>;
  getStatus: () => Promise<MapsAutoDetectStatus>;
  setAutoDetectEnabled: (enabled: boolean) => Promise<void>;
  setAutoStartedSession: (autoStarted: boolean) => Promise<void>;
  setStatusNote: (note: string | null) => Promise<void>;
  clearCapturedDestination: () => Promise<void>;
};

type AutoDetectEventPayload = {
  type?: 'NAV_STARTED' | 'NAV_STOPPED' | 'DESTINATION_UPDATED' | 'OVERLAY_CANCELLED';
  destination?: string;
  navSubtext?: string;
  destinationSource?: string;
  timestampMs?: number;
};

const nativeAutoDetect: NativeMapsAutoDetect | undefined =
  Platform.OS === 'android' ? NativeModules.MapsAutoDetect : undefined;

const DEFAULT_STATUS: MapsAutoDetectStatus = {
  enabled: false,
  notificationAccess: false,
  navActive: false,
  autoStartedSession: false,
  lastDestination: null,
  lastDestinationSource: null,
  lastDestinationTimestampMs: 0,
  lastNavSubtext: null,
  lastStatusNote: null,
};

export function isMapsAutoDetectSupported(): boolean {
  return Platform.OS === 'android' && Boolean(nativeAutoDetect);
}

export async function getMapsAutoDetectStatus(): Promise<MapsAutoDetectStatus> {
  if (!nativeAutoDetect) return DEFAULT_STATUS;
  try {
    return await nativeAutoDetect.getStatus();
  } catch {
    return DEFAULT_STATUS;
  }
}

export async function setMapsAutoDetectEnabled(enabled: boolean): Promise<void> {
  if (!nativeAutoDetect) return;
  await nativeAutoDetect.setAutoDetectEnabled(enabled);
}

export async function openNotificationAccessSettings(): Promise<void> {
  if (!nativeAutoDetect) return;
  await nativeAutoDetect.openNotificationAccessSettings();
}

export async function openAppDetailsSettings(): Promise<void> {
  if (!nativeAutoDetect) return;
  await nativeAutoDetect.openAppDetailsSettings();
}

export function subscribeMapsAutoDetectStatus(listener: () => void): () => void {
  if (Platform.OS !== 'android') return () => {};
  const sub = DeviceEventEmitter.addListener(STATUS_EVENT_NAME, listener);
  return () => sub.remove();
}

async function setNativeStatusNote(note: string): Promise<void> {
  if (!nativeAutoDetect) return;
  try {
    await nativeAutoDetect.setStatusNote(note);
  } catch {
    // ignore
  }
}

async function getFastCurrentPosition(): Promise<Location.LocationObject | null> {
  try {
    const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: 120_000 });
    if (lastKnown) return lastKnown;
  } catch {
    // fall through to live fix
  }

  try {
    const current = await Promise.race<Location.LocationObject | null>([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
    ]);
    if (current) return current;
  } catch {
    // fall through
  }

  try {
    return await Location.getLastKnownPositionAsync();
  } catch {
    return null;
  }
}

function isRealPlannedRoute(base: CachedRouteBase | null): base is CachedRouteBase {
  if (!base) return false;
  if (base.toLabel.startsWith('Free-Drive')) return false;
  return Date.now() - base.fetchedAtMs <= PLANNED_ROUTE_REUSE_MAX_AGE_MS;
}

function isNearRoute(coord: Coordinate, base: CachedRouteBase, units: UnitSystem): boolean {
  const evaluated = evaluateRouteAtDeparture(base, new Date(), units);
  if (distanceFromStartMiles(coord, evaluated) <= FAR_FROM_START_MILES) {
    return true;
  }
  const progress = locateOnRoute(coord, evaluated, new Date(), units);
  return metersToMiles(progress.offRouteMeters) <= 2.5;
}

function destinationsMatch(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

/**
 * Resolves a scraped Google Maps destination string to a RouteWeather using:
 * 1) Android native Geocoder (`Location.geocodeAsync`, backed by Google Play Services when available)
 * 2) `@trip-weather/core` `buildRouteWeather` (Open-Meteo + Nominatim fallback)
 */
async function buildRouteForScrapedDestination(
  originCoord: Coordinate,
  destinationText: string,
  now: Date,
  units: UnitSystem,
): Promise<RouteWeather | null> {
  const originQuery = `Current location (${originCoord.lat.toFixed(5)}, ${originCoord.lon.toFixed(5)})`;

  // Attempt 1: Native Android Geocoder (handles street addresses, businesses, landmarks, cities)
  try {
    const nativeMatches = await Location.geocodeAsync(destinationText);
    const plausible = nativeMatches
      .map((m) => ({
        coord: { lat: m.latitude, lon: m.longitude },
        miles: metersToMiles(distanceMetersCoords(originCoord, { lat: m.latitude, lon: m.longitude })),
      }))
      .filter((item) => item.miles >= 0.3 && item.miles <= MAX_PLAUSIBLE_DRIVE_MILES)
      .sort((a, b) => a.miles - b.miles);

    if (plausible[0]) {
      const target = plausible[0].coord;
      const cleanLabel = destinationText.replace(/[()]/g, '').trim();
      const destQuery = `${cleanLabel} (${target.lat.toFixed(5)}, ${target.lon.toFixed(5)})`;
      return await buildRouteWeather(originQuery, destQuery, now, units);
    }
  } catch {
    // Fall through to core geocoder (Open-Meteo + Nominatim)
  }

  // Attempt 2: Core geocoder (Open-Meteo + Nominatim)
  try {
    return await buildRouteWeather(originQuery, destinationText, now, units);
  } catch {
    return null;
  }
}

async function handleNavStarted(event: AutoDetectEventPayload): Promise<void> {
  const [existingState, units, lastBase, nativeStatus, drivePrefs] = await Promise.all([
    loadCopilotState(),
    loadUnits(),
    loadLastRouteBase(),
    getMapsAutoDetectStatus(),
    loadDrivePreferences(),
  ]);

  // Respect an already-running manually started Co-Pilot session
  if (existingState?.active && !existingState.autoStarted) {
    return;
  }

  const [fg, bg] = await Promise.all([
    Location.getForegroundPermissionsAsync(),
    Location.getBackgroundPermissionsAsync(),
  ]);
  if (fg.status !== 'granted' || bg.status !== 'granted') {
    await hideWeatherOverlay();
    await setNativeStatusNote(
      fg.status !== 'granted'
        ? 'Location permission needed for auto-start'
        : 'Allow background location for Maps auto-start',
    );
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title:
            fg.status !== 'granted'
              ? 'Trip Weather needs Location access'
              : 'Trip Weather needs Background Location',
          body:
            fg.status !== 'granted'
              ? 'Open Trip Weather and grant Location permission to auto-start with Google Maps.'
              : 'Allow "All the time" location access so Live Drive can update while Google Maps is on screen.',
        },
        trigger: null,
      });
    } catch {
      // ignore
    }
    return;
  }

  const loc = await getFastCurrentPosition();
  if (!loc) {
    await setNativeStatusNote('Waiting for GPS fix');
    return;
  }

  const originCoord: Coordinate = {
    lat: loc.coords.latitude,
    lon: loc.coords.longitude,
  };
  const heading =
    typeof loc.coords.heading === 'number' && Number.isFinite(loc.coords.heading) && loc.coords.heading >= 0
      ? loc.coords.heading
      : null;
  const speedMph =
    typeof loc.coords.speed === 'number' && Number.isFinite(loc.coords.speed) && loc.coords.speed >= 0
      ? loc.coords.speed * 2.23694
      : null;

  const voiceEnabled = existingState?.voiceEnabled ?? drivePrefs.voiceEnabled;
  const overlayEnabled = existingState?.overlayEnabled ?? drivePrefs.overlayEnabled;
  const now = new Date();
  const capturedDest = event.destination?.trim() || nativeStatus.lastDestination?.trim() || null;

  const tryStart = async (
    route: RouteWeather,
    opts: Parameters<typeof startCopilotSession>[1],
  ): Promise<boolean> => {
    try {
      await startCopilotSession(route, { ...opts, requireBackground: true });
      return true;
    } catch (err) {
      await hideWeatherOverlay().catch(() => {});
      if (err instanceof BackgroundPermissionRequiredError) {
        await setNativeStatusNote('Allow background location for Maps auto-start');
      } else {
        await setNativeStatusNote('Could not start Live Drive tracking');
      }
      return false;
    }
  };

  // Option 2: Try captured destination from notification first
  if (capturedDest) {
    // Reuse recent planned route if it already matches the captured destination
    if (
      isRealPlannedRoute(lastBase) &&
      destinationsMatch(capturedDest, lastBase.toLabel) &&
      isNearRoute(originCoord, lastBase, units)
    ) {
      const reusedRoute = evaluateRouteAtDeparture(lastBase, now, units);
      const started = await tryStart(reusedRoute, {
        mode: 'route',
        autoStarted: true,
        detectedDestination: capturedDest,
        voiceEnabled,
        overlayEnabled,
        units,
        skipPermissionPrompts: true,
      });
      if (started) {
        await setNativeStatusNote(`Route to ${reusedRoute.toLabel}`);
      }
      return;
    }

    const builtRoute = await buildRouteForScrapedDestination(originCoord, capturedDest, now, units);
    if (builtRoute) {
      const started = await tryStart(builtRoute, {
        mode: 'route',
        autoStarted: true,
        detectedDestination: capturedDest,
        voiceEnabled,
        overlayEnabled,
        units,
        skipPermissionPrompts: true,
      });
      if (started) {
        await setNativeStatusNote(`Auto-routed to ${builtRoute.toLabel}`);
      }
      return;
    }
  }

  // Secondary check: Resume a recently planned nearby route if no new destination was captured
  if (!capturedDest && isRealPlannedRoute(lastBase) && isNearRoute(originCoord, lastBase, units)) {
    const resumedRoute = evaluateRouteAtDeparture(lastBase, now, units);
    const started = await tryStart(resumedRoute, {
      mode: 'route',
      autoStarted: true,
      detectedDestination: resumedRoute.toLabel,
      voiceEnabled,
      overlayEnabled,
      units,
      skipPermissionPrompts: true,
    });
    if (started) {
      await setNativeStatusNote(`Resumed planned route to ${resumedRoute.toLabel}`);
    }
    return;
  }

  // Option 1 Fallback: Heading-based Free-Drive corridor weather
  try {
    const freeDriveRoute = await buildHeadingCorridorWeather(originCoord, heading, speedMph, now, units);
    const started = await tryStart(freeDriveRoute, {
      mode: 'free-drive',
      autoStarted: true,
      detectedDestination: null,
      freeDriveHeading: heading,
      freeDriveOrigin: originCoord,
      voiceEnabled,
      overlayEnabled,
      units,
      skipPermissionPrompts: true,
    });
    if (started) {
      const label = heading !== null ? `Free-Drive (${headingLabel(heading)})` : 'Free-Drive (local sky)';
      await setNativeStatusNote(
        capturedDest ? `${label} · couldn't geocode "${capturedDest}"` : label,
      );
    }
  } catch {
    await hideWeatherOverlay().catch(() => {});
    await setNativeStatusNote('Weather fetch failed while starting');
  }
}

async function handleDestinationUpdated(event: AutoDetectEventPayload): Promise<void> {
  const capturedDest = event.destination?.trim();
  if (!capturedDest) return;

  const [existingState, units] = await Promise.all([loadCopilotState(), loadUnits()]);
  if (!existingState?.active || !existingState.autoStarted) return;

  // Skip if we already routed to this exact destination
  if (
    existingState.mode === 'route' &&
    existingState.detectedDestination &&
    destinationsMatch(existingState.detectedDestination, capturedDest)
  ) {
    return;
  }

  const loc = await getFastCurrentPosition();
  if (!loc) return;

  const originCoord: Coordinate = {
    lat: loc.coords.latitude,
    lon: loc.coords.longitude,
  };

  const builtRoute = await buildRouteForScrapedDestination(originCoord, capturedDest, new Date(), units);
  if (!builtRoute) return;

  try {
    await startCopilotSession(builtRoute, {
      mode: 'route',
      autoStarted: true,
      detectedDestination: capturedDest,
      voiceEnabled: existingState.voiceEnabled,
      overlayEnabled: existingState.overlayEnabled ?? true,
      units,
      skipPermissionPrompts: true,
      requireBackground: true,
      announceStart: false,
    });
    await setNativeStatusNote(`Upgraded to route: ${builtRoute.toLabel}`);
  } catch {
    await hideWeatherOverlay().catch(() => {});
  }
}

async function handleNavStopped(): Promise<void> {
  const state = await loadCopilotState();
  if (state?.active && state.autoStarted) {
    await stopCopilotSession();
    await setNativeStatusNote('Stopped with Google Maps');
  } else {
    await hideWeatherOverlay();
  }
}

// Serialize incoming headless events so rapid start + destination events don't race
let eventQueue: Promise<void> = Promise.resolve();

export function handleMapsAutoDetectTask(rawData: AutoDetectEventPayload): Promise<void> {
  const next = eventQueue
    .catch(() => undefined)
    .then(async () => {
      switch (rawData?.type) {
        case 'NAV_STARTED':
          await handleNavStarted(rawData);
          break;
        case 'DESTINATION_UPDATED':
          await handleDestinationUpdated(rawData);
          break;
        case 'NAV_STOPPED':
          await handleNavStopped();
          break;
        case 'OVERLAY_CANCELLED':
          await stopCopilotSession();
          break;
        default:
          break;
      }
    });
  eventQueue = next;
  return next;
}

if (Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask(HEADLESS_TASK_NAME, () => handleMapsAutoDetectTask);
}
