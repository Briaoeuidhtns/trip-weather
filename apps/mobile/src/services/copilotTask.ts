import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as Speech from 'expo-speech';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import {
  detectUpcomingAlerts,
  evaluateRouteAtDeparture,
  locateOnRoute,
  type CopilotAlert,
  type CopilotProgress,
  type RouteWeather,
  type UnitSystem,
} from '@trip-weather/core';
import {
  loadCopilotState,
  loadLastRouteBase,
  saveCopilotState,
  saveLastRouteBase,
} from './storage';
import {
  buildOverlayPayload,
  canDrawOverlays,
  hideWeatherOverlay,
  isOverlaySupported,
  showWeatherOverlay,
  subscribeOverlayCancelled,
} from './overlay';

export const COPILOT_LOCATION_TASK = 'trip-weather-copilot-location';

// If user taps "Cancel" on the Android notification or "×" on the floating pill, stop Co-Pilot cleanly
subscribeOverlayCancelled(() => {
  void stopCopilotSession();
});

// Show notifications even when the app is foregrounded
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

type ProgressListener = (progress: CopilotProgress, alerts: CopilotAlert[]) => void;
const listeners = new Set<ProgressListener>();

export function subscribeCopilotProgress(listener: ProgressListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Background GPS task invoked by iOS / Android even while Google Maps is in the foreground.
 */
TaskManager.defineTask(COPILOT_LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return;

  const locations = (data as { locations?: Location.LocationObject[] }).locations;
  const latest = locations?.[locations.length - 1];
  if (!latest) return;

  await handleLocationSample(
    { lat: latest.coords.latitude, lon: latest.coords.longitude },
    new Date(latest.timestamp || Date.now()),
  );
});

export async function handleLocationSample(
  coord: { lat: number; lon: number },
  now: Date = new Date(),
): Promise<{ progress: CopilotProgress; newAlerts: CopilotAlert[] } | null> {
  const [base, state] = await Promise.all([loadLastRouteBase(), loadCopilotState()]);
  if (!base || !state?.active) return null;

  const route = evaluateRouteAtDeparture(base, new Date(state.departAtMs), state.units);
  const progress = locateOnRoute(coord, route, now, state.units);
  const notified = new Set(state.notifiedAlertIds);
  const newAlerts = detectUpcomingAlerts(progress, notified, state.units);

  if (newAlerts.length > 0) {
    for (const alert of newAlerts) {
      notified.add(alert.id);
      await Notifications.scheduleNotificationAsync({
        content: {
          title: alert.title,
          body: alert.body,
          sound: true,
        },
        trigger: null,
      });

      if (state.voiceEnabled) {
        Speech.speak(alert.speechText, { rate: 0.98 });
      }
    }

    await saveCopilotState({
      ...state,
      notifiedAlertIds: Array.from(notified),
    });
  }

  const allUpcoming = detectUpcomingAlerts(progress, new Set(), state.units);
  if (isOverlaySupported()) {
    const canShowPill = state.overlayEnabled !== false && (await canDrawOverlays());
    await showWeatherOverlay(
      buildOverlayPayload(progress.currentWeather, allUpcoming, state.units),
      { showPill: canShowPill },
    );
  }

  listeners.forEach((listener) => listener(progress, newAlerts));
  return { progress, newAlerts };
}

export async function startCopilotSession(
  route: RouteWeather,
  options: { voiceEnabled: boolean; overlayEnabled?: boolean; units: UnitSystem },
): Promise<{ backgroundGranted: boolean; overlayShown: boolean }> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('copilot-alerts', {
      name: 'Co-Pilot Weather Alerts',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 180, 100, 180],
    });
  }

  await Notifications.requestPermissionsAsync();
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    throw new Error('Location permission is needed for Co-Pilot route tracking.');
  }

  const bg = await Location.requestBackgroundPermissionsAsync();
  const backgroundGranted = bg.status === 'granted';
  const overlayEnabled = options.overlayEnabled ?? true;

  await saveLastRouteBase(route.base);
  await saveCopilotState({
    active: true,
    voiceEnabled: options.voiceEnabled,
    overlayEnabled,
    units: options.units,
    departAtMs: route.departAt.getTime(),
    notifiedAlertIds: [],
  });

  // Start WeatherOverlayService first on Android so it owns the single foreground notification
  // with a "Cancel" button (which removes both the pill and Co-Pilot).
  let overlayShown = false;
  const nativeOverlayActive = isOverlaySupported();
  if (nativeOverlayActive && route.points[0]) {
    const canShowPill = overlayEnabled && (await canDrawOverlays());
    overlayShown = await showWeatherOverlay(
      buildOverlayPayload(route.points[0], [], options.units),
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
              notificationTitle: 'Trip Weather Co-Pilot active',
              notificationBody: `Watching skies ahead toward ${route.toLabel}`,
              notificationColor: '#1D7FE2',
            },
          }),
    });
  }

  if (options.voiceEnabled) {
    Speech.speak(`Co-Pilot started for ${route.toLabel}. I will call out weather changes ahead.`, {
      rate: 0.98,
    });
  }

  return { backgroundGranted, overlayShown };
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

  Speech.stop();
  await hideWeatherOverlay();

  const existing = await loadCopilotState();
  if (existing) {
    await saveCopilotState({ ...existing, active: false });
  }
}

export async function setCopilotVoiceEnabled(voiceEnabled: boolean): Promise<void> {
  const existing = await loadCopilotState();
  if (existing) {
    await saveCopilotState({ ...existing, voiceEnabled });
  }
}

export async function setCopilotOverlayEnabled(overlayEnabled: boolean): Promise<void> {
  const existing = await loadCopilotState();
  if (existing) {
    await saveCopilotState({ ...existing, overlayEnabled });
  }
  if (!overlayEnabled) {
    await hideWeatherOverlay();
  }
}
