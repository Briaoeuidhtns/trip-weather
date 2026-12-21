import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { NativeModules, Platform } from 'react-native';
import {
  buildHeadingCorridorWeather,
  detectUpcomingAlerts,
  distanceMetersCoords,
  evaluateRouteAtDeparture,
  locateOnRoute,
  metersToMiles,
  type Coordinate,
  type CopilotAlert,
  type CopilotProgress,
  type RouteWeather,
  type UnitSystem,
} from '@trip-weather/core';
import {
  clearActiveCopilotRouteBase,
  loadActiveCopilotRouteBase,
  loadCopilotState,
  loadDrivePreferences,
  saveActiveCopilotRouteBase,
  saveCopilotState,
  saveDrivePreferences,
  type CopilotMode,
  type CopilotTrackingMode,
  type PersistedCopilotState,
} from './storage';
import {
  buildOverlayPayload,
  canDrawOverlays,
  hideWeatherOverlay,
  isOverlaySupported,
  showWeatherOverlay,
  subscribeOverlayCancelled,
} from './overlay';
import { speakText, stopSpeaking } from './voice';

export const COPILOT_LOCATION_TASK = 'trip-weather-copilot-location';
const COPILOT_ALERT_CHANNEL_ID = 'copilot-alerts';
const COPILOT_ALERT_NOTIFICATION_ID = 'trip-weather-copilot-alert';

const FREE_DRIVE_REFRESH_MILES = 6;
const FREE_DRIVE_REFRESH_MS = 15 * 60_000;
const FREE_DRIVE_HEADING_DELTA_DEG = 35;

let isRefreshingFreeDrive = false;

// If user taps "Cancel" on the Android notification or "×" on the floating pill, stop Co-Pilot cleanly
subscribeOverlayCancelled(() => {
  void stopCopilotSession();
});

// Keep alerts unobtrusive when the app itself is already open on screen
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: false,
    shouldShowList: true,
  }),
});

type ProgressListener = (progress: CopilotProgress, alerts: CopilotAlert[]) => void;
const listeners = new Set<ProgressListener>();

type SessionListener = (state: PersistedCopilotState | null) => void;
const sessionListeners = new Set<SessionListener>();

export function subscribeCopilotProgress(listener: ProgressListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function subscribeCopilotSession(listener: SessionListener): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

function notifySessionListeners(state: PersistedCopilotState | null): void {
  sessionListeners.forEach((listener) => listener(state));
}

function syncNativeAutoStarted(autoStarted: boolean): void {
  if (Platform.OS !== 'android') return;
  try {
    void NativeModules.MapsAutoDetect?.setAutoStartedSession?.(autoStarted);
  } catch {
    // ignore if native module unavailable
  }
}

function angularDifferenceDeg(a: number, b: number): number {
  const diff = Math.abs(((a - b + 540) % 360) - 180);
  return diff;
}

/**
 * Background GPS task invoked by iOS / Android even while Google Maps is in the foreground.
 */
TaskManager.defineTask(COPILOT_LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return;

  const locations = (data as { locations?: Location.LocationObject[] }).locations;
  const latest = locations?.[locations.length - 1];
  if (!latest) return;

  const heading =
    typeof latest.coords.heading === 'number' && Number.isFinite(latest.coords.heading) && latest.coords.heading >= 0
      ? latest.coords.heading
      : null;
  const speedMph =
    typeof latest.coords.speed === 'number' && Number.isFinite(latest.coords.speed) && latest.coords.speed >= 0
      ? latest.coords.speed * 2.23694
      : null;

  await handleLocationSample(
    { lat: latest.coords.latitude, lon: latest.coords.longitude },
    new Date(latest.timestamp || Date.now()),
    { heading, speedMph },
  );
});

export type LocationSampleMeta = {
  heading?: number | null;
  speedMph?: number | null;
};

export async function handleLocationSample(
  coord: Coordinate,
  now: Date = new Date(),
  meta?: LocationSampleMeta,
): Promise<{ progress: CopilotProgress; newAlerts: CopilotAlert[] } | null> {
  // Always read the isolated active Live Drive route base so planning another trip never overwrites it
  let [base, state] = await Promise.all([loadActiveCopilotRouteBase(), loadCopilotState()]);
  if (!base || !state?.active) return null;

  // In Free-Drive mode, refresh the 30-mile forward heading corridor without touching planner storage
  if (state.mode === 'free-drive' && !isRefreshingFreeDrive) {
    const heading =
      typeof meta?.heading === 'number' && Number.isFinite(meta.heading) && meta.heading >= 0
        ? meta.heading
        : null;
    const speedMph =
      typeof meta?.speedMph === 'number' && Number.isFinite(meta.speedMph) && meta.speedMph >= 0
        ? meta.speedMph
        : null;

    const movedMiles = state.freeDriveOrigin
      ? metersToMiles(distanceMetersCoords(coord, state.freeDriveOrigin))
      : FREE_DRIVE_REFRESH_MILES + 1;
    const ageMs = now.getTime() - (state.freeDriveUpdatedAtMs ?? 0);
    const isMoving = speedMph !== null && speedMph >= 12;
    const headingChanged =
      isMoving &&
      heading !== null &&
      (state.freeDriveHeading == null ||
        angularDifferenceDeg(heading, state.freeDriveHeading) >= FREE_DRIVE_HEADING_DELTA_DEG);

    if (movedMiles >= FREE_DRIVE_REFRESH_MILES || ageMs >= FREE_DRIVE_REFRESH_MS || headingChanged) {
      isRefreshingFreeDrive = true;
      try {
        const refreshed = await buildHeadingCorridorWeather(
          coord,
          heading ?? state.freeDriveHeading ?? null,
          speedMph,
          now,
          state.units,
        );
        base = refreshed.base;
        const nextState: PersistedCopilotState = {
          ...state,
          routeToLabel: refreshed.toLabel,
          departAtMs: now.getTime(),
          freeDriveOrigin: coord,
          freeDriveHeading: heading ?? state.freeDriveHeading ?? null,
          freeDriveUpdatedAtMs: now.getTime(),
          notifiedAlertIds: [],
        };
        await Promise.all([saveActiveCopilotRouteBase(base), saveCopilotState(nextState)]);
        state = nextState;
        notifySessionListeners(nextState);
      } catch {
        // Keep using existing corridor if offline / dead zone
      } finally {
        isRefreshingFreeDrive = false;
      }
    }
  }

  const route = evaluateRouteAtDeparture(base, new Date(state.departAtMs), state.units);
  const progress = locateOnRoute(coord, route, now, state.units);
  const notified = new Set(state.notifiedAlertIds);
  const newAlerts = detectUpcomingAlerts(progress, notified, state.units);

  if (newAlerts.length > 0) {
    for (const alert of newAlerts) {
      notified.add(alert.id);
      if (state.voiceEnabled) {
        await speakText(alert.speechText);
      }
    }

    // On Android, the ongoing WeatherOverlayService notification already reflects the top alert.
    // Only post a separate replaceable notification when voice is muted or on platforms without
    // the ongoing Android notification (iOS).
    const topNewAlert = newAlerts[0];
    if (topNewAlert && (!isOverlaySupported() || !state.voiceEnabled)) {
      try {
        await Notifications.scheduleNotificationAsync({
          identifier: COPILOT_ALERT_NOTIFICATION_ID,
          content: {
            title: topNewAlert.title,
            body: topNewAlert.body,
            sound: !state.voiceEnabled,
          },
          trigger: Platform.OS === 'android' ? { channelId: COPILOT_ALERT_CHANNEL_ID } : null,
        });
      } catch {
        // Ignore if notification permission wasn't granted
      }
    }

    const updatedState: PersistedCopilotState = {
      ...state,
      notifiedAlertIds: Array.from(notified),
    };
    await saveCopilotState(updatedState);
  }

  const allUpcoming = detectUpcomingAlerts(progress, new Set(), state.units);
  if (allUpcoming.length === 0) {
    void Notifications.dismissNotificationAsync(COPILOT_ALERT_NOTIFICATION_ID).catch(() => {});
  }

  if (isOverlaySupported() && state.trackingMode !== 'foreground-only') {
    const canShowPill = state.overlayEnabled !== false && (await canDrawOverlays());
    await showWeatherOverlay(
      buildOverlayPayload(progress.currentWeather, allUpcoming, state.units),
      { showPill: canShowPill },
    );
  }

  listeners.forEach((listener) => listener(progress, newAlerts));
  return { progress, newAlerts };
}

export class BackgroundPermissionRequiredError extends Error {
  constructor() {
    super(
      'Background location ("Allow all the time") is required for Live Drive weather alerts while navigating in Google Maps.',
    );
    this.name = 'BackgroundPermissionRequiredError';
  }
}

export type StartCopilotOptions = {
  voiceEnabled: boolean;
  overlayEnabled?: boolean;
  units: UnitSystem;
  mode?: CopilotMode;
  autoStarted?: boolean;
  detectedDestination?: string | null;
  freeDriveHeading?: number | null;
  freeDriveOrigin?: Coordinate | null;
  skipPermissionPrompts?: boolean;
  /** When true, abort startup instead of running a silent/frozen overlay if background GPS is denied. */
  requireBackground?: boolean;
  announceStart?: boolean;
};

export async function startCopilotSession(
  route: RouteWeather,
  options: StartCopilotOptions,
): Promise<{ backgroundGranted: boolean; trackingMode: CopilotTrackingMode; overlayShown: boolean }> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(COPILOT_ALERT_CHANNEL_ID, {
      name: 'Weather alerts',
      importance: Notifications.AndroidImportance.DEFAULT,
      enableVibrate: false,
      showBadge: false,
    });
  }

  let fgGranted: boolean;
  let backgroundGranted: boolean;

  if (options.skipPermissionPrompts) {
    const [fg, bg] = await Promise.all([
      Location.getForegroundPermissionsAsync(),
      Location.getBackgroundPermissionsAsync(),
    ]);
    fgGranted = fg.status === 'granted';
    backgroundGranted = bg.status === 'granted';
    if (!fgGranted) {
      throw new Error('Location permission is needed to track weather along your drive.');
    }
  } else {
    await Notifications.requestPermissionsAsync();
    const fg = await Location.requestForegroundPermissionsAsync();
    fgGranted = fg.status === 'granted';
    if (!fgGranted) {
      throw new Error('Location permission is needed to track weather along your drive.');
    }
    const bg = await Location.requestBackgroundPermissionsAsync();
    backgroundGranted = bg.status === 'granted';
  }

  if (options.requireBackground && !backgroundGranted) {
    throw new BackgroundPermissionRequiredError();
  }

  const trackingMode: CopilotTrackingMode = backgroundGranted ? 'background' : 'foreground-only';
  const overlayEnabled = options.overlayEnabled ?? true;
  const mode: CopilotMode = options.mode ?? 'route';
  const autoStarted = Boolean(options.autoStarted);

  const nextState: PersistedCopilotState = {
    active: true,
    mode,
    trackingMode,
    autoStarted,
    routeToLabel: route.toLabel,
    detectedDestination: options.detectedDestination ?? null,
    freeDriveHeading: mode === 'free-drive' ? (options.freeDriveHeading ?? null) : null,
    freeDriveOrigin: mode === 'free-drive' ? (options.freeDriveOrigin ?? route.fromCoord) : null,
    freeDriveUpdatedAtMs: mode === 'free-drive' ? Date.now() : undefined,
    voiceEnabled: options.voiceEnabled,
    overlayEnabled,
    units: options.units,
    departAtMs: route.departAt.getTime(),
    notifiedAlertIds: [],
  };

  await saveActiveCopilotRouteBase(route.base);
  await saveCopilotState(nextState);
  syncNativeAutoStarted(autoStarted);
  notifySessionListeners(nextState);

  let overlayShown = false;
  const nativeOverlayActive = isOverlaySupported();

  try {
    // Only show the system-wide overlay over other apps when background GPS is actually granted
    if (backgroundGranted && nativeOverlayActive && route.points[0]) {
      const canShowPill = overlayEnabled && (await canDrawOverlays());
      const initialProgress = locateOnRoute(route.fromCoord, route, new Date(), options.units);
      const initialAlerts = detectUpcomingAlerts(initialProgress, new Set(), options.units);
      overlayShown = await showWeatherOverlay(
        buildOverlayPayload(route.points[0], initialAlerts, options.units),
        { showPill: canShowPill },
      );
    }

    if (backgroundGranted) {
      const isStarted = await Location.hasStartedLocationUpdatesAsync(COPILOT_LOCATION_TASK);
      if (isStarted) {
        await Location.stopLocationUpdatesAsync(COPILOT_LOCATION_TASK);
      }

      await Location.startLocationUpdatesAsync(COPILOT_LOCATION_TASK, {
        accuracy: Location.Accuracy.Balanced,
        distanceInterval: 800, // update every ~0.5 miles
        timeInterval: 30_000,
        deferredUpdatesDistance: 1200,
        showsBackgroundLocationIndicator: true,
        ...(nativeOverlayActive
          ? {}
          : {
              foregroundService: {
                notificationTitle: 'Trip Weather',
                notificationBody: route.toLabel,
                notificationColor: '#1D7FE2',
              },
            }),
      });
    }
  } catch (err) {
    // Roll back persisted state and overlay if background tracking registration fails
    await hideWeatherOverlay().catch(() => {});
    await clearActiveCopilotRouteBase().catch(() => {});
    const rolledBack: PersistedCopilotState = {
      ...nextState,
      active: false,
      autoStarted: false,
    };
    await saveCopilotState(rolledBack).catch(() => {});
    syncNativeAutoStarted(false);
    notifySessionListeners(rolledBack);
    throw err;
  }

  return { backgroundGranted, trackingMode, overlayShown };
}

export async function stopCopilotSession(): Promise<void> {
  try {
    const isStarted = await Location.hasStartedLocationUpdatesAsync(COPILOT_LOCATION_TASK);
    if (isStarted) {
      await Location.stopLocationUpdatesAsync(COPILOT_LOCATION_TASK);
    }
  } catch {
    // Ignore if task wasn't registered on current platform
  }

  await stopSpeaking();
  await hideWeatherOverlay();
  void Notifications.dismissNotificationAsync(COPILOT_ALERT_NOTIFICATION_ID).catch(() => {});
  syncNativeAutoStarted(false);
  await clearActiveCopilotRouteBase();

  const existing = await loadCopilotState();
  if (existing) {
    const stopped: PersistedCopilotState = {
      ...existing,
      active: false,
      autoStarted: false,
    };
    await saveCopilotState(stopped);
    notifySessionListeners(stopped);
  }
}

export async function setCopilotVoiceEnabled(voiceEnabled: boolean): Promise<void> {
  const [existing, prefs] = await Promise.all([loadCopilotState(), loadDrivePreferences()]);
  await saveDrivePreferences({ ...prefs, voiceEnabled });
  if (existing) {
    const updated = { ...existing, voiceEnabled };
    await saveCopilotState(updated);
    notifySessionListeners(updated);
  }
}

export async function setCopilotOverlayEnabled(overlayEnabled: boolean): Promise<void> {
  const [existing, prefs] = await Promise.all([loadCopilotState(), loadDrivePreferences()]);
  await saveDrivePreferences({ ...prefs, overlayEnabled });
  if (existing) {
    const updated = { ...existing, overlayEnabled };
    await saveCopilotState(updated);
    notifySessionListeners(updated);
  }
  if (!overlayEnabled) {
    await hideWeatherOverlay();
  }
}
