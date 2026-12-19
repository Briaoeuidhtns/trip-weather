import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import {
  formatSpeed,
  formatTemp,
  type CopilotAlert,
  type UnitSystem,
  type WeatherKind,
  type WeatherPoint,
} from '@trip-weather/core';

type NativeWeatherOverlay = {
  canDrawOverlays: () => Promise<boolean>;
  requestOverlayPermission: () => Promise<void>;
  showOverlay: (
    emoji: string,
    headline: string,
    subtext: string,
    accentHex: string,
    showPill: boolean,
  ) => Promise<void>;
  hideOverlay: () => Promise<void>;
  isOverlayVisible: () => Promise<boolean>;
};

const nativeOverlay: NativeWeatherOverlay | undefined =
  Platform.OS === 'android' ? NativeModules.WeatherOverlay : undefined;

export type OverlayPayload = {
  emoji: string;
  headline: string;
  subtext: string;
  accentHex: string;
};

export function isOverlaySupported(): boolean {
  return Platform.OS === 'android' && Boolean(nativeOverlay);
}

export async function canDrawOverlays(): Promise<boolean> {
  if (!nativeOverlay) return false;
  try {
    return await nativeOverlay.canDrawOverlays();
  } catch {
    return false;
  }
}

export async function requestOverlayPermission(): Promise<void> {
  if (!nativeOverlay) return;
  await nativeOverlay.requestOverlayPermission();
}

export async function showWeatherOverlay(
  payload: OverlayPayload,
  options?: { showPill?: boolean },
): Promise<boolean> {
  if (!nativeOverlay) return false;
  const showPill = options?.showPill ?? true;
  try {
    if (showPill) {
      const allowed = await nativeOverlay.canDrawOverlays();
      if (!allowed) return false;
    }
    await nativeOverlay.showOverlay(
      payload.emoji,
      payload.headline,
      payload.subtext,
      payload.accentHex,
      showPill,
    );
    return showPill;
  } catch {
    return false;
  }
}

export async function hideWeatherOverlay(): Promise<void> {
  if (!nativeOverlay) return;
  try {
    await nativeOverlay.hideOverlay();
  } catch {
    // ignore
  }
}

export async function isOverlayVisible(): Promise<boolean> {
  if (!nativeOverlay) return false;
  try {
    return await nativeOverlay.isOverlayVisible();
  } catch {
    return false;
  }
}

export function subscribeOverlayCancelled(listener: () => void): () => void {
  if (Platform.OS !== 'android') return () => {};
  const sub = DeviceEventEmitter.addListener('WeatherOverlayCancelled', listener);
  return () => sub.remove();
}

function emojiForWeather(kind: WeatherKind, isDay: boolean): string {
  if (kind === 'clear') return isDay ? '☀' : '☾';
  if (kind === 'partly-cloudy') return isDay ? '⛅' : '☁';
  if (kind === 'overcast') return '☁';
  if (kind === 'fog') return '🌫';
  if (kind === 'drizzle' || kind === 'rain') return '🌧';
  if (kind === 'snow') return '❄';
  if (kind === 'storm') return '⚡';
  return '☀';
}

export function buildOverlayPayload(
  point: WeatherPoint,
  upcomingAlerts: CopilotAlert[],
  units: UnitSystem,
): OverlayPayload {
  const topAlert = upcomingAlerts[0];
  const tempText = formatTemp(point.temperature, units);
  const notableParts: string[] = [];

  if (point.isDay && point.glareRisk >= 40) {
    notableParts.push(`Glare ${point.glareRisk}%`);
  }
  if (point.windGusts >= 20) {
    notableParts.push(`Gusts ${formatSpeed(point.windGusts, units)}`);
  }

  if (topAlert) {
    const accentHex =
      topAlert.severity === 'alert'
        ? '#DC2626'
        : topAlert.severity === 'caution'
          ? '#D97706'
          : '#1D7FE2';
    const alertSubParts = [`~${topAlert.minutesAhead}m ahead`, ...notableParts];
    return {
      emoji: topAlert.severity === 'alert' ? '⚠' : emojiForWeather(point.weatherKind, point.isDay),
      headline: `${tempText} · ${topAlert.title}`,
      subtext: alertSubParts.join(' · '),
      accentHex,
    };
  }

  const clearParts: string[] = [];
  if (point.precipitationProbability >= 20) {
    clearParts.push(`${point.precipitationProbability}% rain`);
  }
  clearParts.push(...notableParts);

  return {
    emoji: emojiForWeather(point.weatherKind, point.isDay),
    headline: `${tempText} · ${point.weatherLabel}`,
    subtext: clearParts.length > 0 ? clearParts.join(' · ') : 'Clear ahead',
    accentHex: point.skyColors[0],
  };
}
