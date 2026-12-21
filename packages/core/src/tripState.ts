import { formatDayTime, isValidTimeZone, parseDateTimeLocal } from './format';
import type { CachedRouteBase, MapLayer, RouteWeather, UnitSystem } from './types';
import { evaluateRouteAtDeparture } from './weather';

export const ROUTE_WEATHER_STALE_TIME_MS = 10 * 60_000;

export const MAP_LAYERS: readonly MapLayer[] = ['temp', 'precip', 'glare', 'wind'] as const;

export type TripSearchParams = {
  from?: string;
  to?: string;
  departAt?: string;
  tz?: string;
  units?: UnitSystem;
  previewAt?: string;
  /** Legacy integer-hour preview offset (supported for backward-compatible shared links). */
  offset?: number;
  stop?: number;
  layer?: MapLayer;
};

export type RouteWeatherKeyInput = {
  from: string;
  to: string;
  waypoints?: readonly string[];
};

export function routeWeatherQueryKey(input: RouteWeatherKeyInput | null): readonly unknown[] {
  if (!input) return ['route-base', 'idle'] as const;
  const waypointsKey = input.waypoints && input.waypoints.length > 0 ? input.waypoints.join('|') : '';
  return ['route-base', input.from, input.to, waypointsKey] as const;
}

export function isMapLayer(value: unknown): value is MapLayer {
  return typeof value === 'string' && (MAP_LAYERS as readonly string[]).includes(value);
}

export function validateTripSearch(search: Record<string, unknown>): TripSearchParams {
  const from = stringParam(search.from);
  const to = stringParam(search.to);
  const departAt = stringParam(search.departAt);
  const rawTz = stringParam(search.tz);
  const tz = rawTz && isValidTimeZone(rawTz) ? rawTz : undefined;
  const units: UnitSystem | undefined =
    search.units === 'metric' ? 'metric' : search.units === 'imperial' ? 'imperial' : undefined;
  const previewAt = stringParam(search.previewAt);
  const offset = integerParam(search.offset, -48, 168);
  const stop = integerParam(search.stop, 0, 100);
  const layer = isMapLayer(search.layer) ? search.layer : undefined;

  return {
    from,
    to,
    departAt,
    tz,
    units,
    previewAt,
    offset: previewAt || offset === 0 ? undefined : offset,
    stop: stop === 0 ? undefined : stop,
    layer: layer === 'temp' ? undefined : layer,
  };
}

export function clampStopIndex(index: number | undefined, pointCount: number): number {
  if (pointCount <= 0 || typeof index !== 'number' || !Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(pointCount - 1, Math.trunc(index)));
}

export function isSameDepartureMinute(a: Date, b: Date): boolean {
  return Math.abs(a.getTime() - b.getTime()) < 60_000;
}

export function resolvePreviewDepartAt(
  baseDepartAt: Date,
  previewAt?: string,
  tz?: string,
  legacyOffsetHours?: number,
): Date | null {
  if (previewAt) {
    const parsed = parseDateTimeLocal(previewAt, tz);
    if (!Number.isNaN(parsed.getTime()) && !isSameDepartureMinute(parsed, baseDepartAt)) {
      return parsed;
    }
    return null;
  }
  if (typeof legacyOffsetHours === 'number' && Number.isFinite(legacyOffsetHours) && legacyOffsetHours !== 0) {
    return new Date(baseDepartAt.getTime() + Math.trunc(legacyOffsetHours) * 3_600_000);
  }
  return null;
}

export function formatPreviewDeltaLabel(baseDepartAt: Date, previewDepartAt: Date): string {
  const diffMinutes = Math.round((previewDepartAt.getTime() - baseDepartAt.getTime()) / 60_000);
  if (diffMinutes === 0) return 'Selected';
  if (Math.abs(diffMinutes) <= 12 * 60) {
    const sign = diffMinutes > 0 ? '+' : '-';
    const absMins = Math.abs(diffMinutes);
    const hours = Math.floor(absMins / 60);
    const mins = absMins % 60;
    if (hours === 0) return `${sign}${mins}m`;
    if (mins === 0) return `${sign}${hours}h`;
    return `${sign}${hours}h ${mins}m`;
  }
  return formatDayTime(previewDepartAt);
}

export function resolveEvaluatedRoute(
  base: CachedRouteBase | null,
  baseDepartAt: Date,
  previewDepartAt: Date | null,
  units: UnitSystem,
): RouteWeather | null {
  if (!base) return null;
  const targetDepart =
    previewDepartAt && !isSameDepartureMinute(previewDepartAt, baseDepartAt)
      ? previewDepartAt
      : baseDepartAt;
  return evaluateRouteAtDeparture(base, targetDepart, units, baseDepartAt);
}

function stringParam(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function integerParam(value: unknown, min: number, max: number): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const truncated = Math.trunc(value);
    return truncated >= min && truncated <= max ? truncated : undefined;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      const truncated = Math.trunc(parsed);
      return truncated >= min && truncated <= max ? truncated : undefined;
    }
  }
  return undefined;
}
