import { isValidTimeZone } from './format';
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
  offset?: number;
  stop?: number;
  layer?: MapLayer;
};

export type RouteWeatherKeyInput = {
  from: string;
  to: string;
  departKey: string | number;
  waypoints?: readonly string[];
};

export function routeWeatherQueryKey(input: RouteWeatherKeyInput | null): readonly unknown[] {
  if (!input) return ['route-weather', 'idle'] as const;
  const waypointsKey = input.waypoints && input.waypoints.length > 0 ? input.waypoints.join('|') : '';
  return ['route-weather', input.from, input.to, waypointsKey, input.departKey] as const;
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
  const offset = integerParam(search.offset, -48, 168);
  const stop = integerParam(search.stop, 0, 100);
  const layer = isMapLayer(search.layer) ? search.layer : undefined;

  return {
    from,
    to,
    departAt,
    tz,
    units,
    offset: offset === 0 ? undefined : offset,
    stop: stop === 0 ? undefined : stop,
    layer: layer === 'temp' ? undefined : layer,
  };
}

export function clampStopIndex(index: number | undefined, pointCount: number): number {
  if (pointCount <= 0 || typeof index !== 'number' || !Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(pointCount - 1, Math.trunc(index)));
}

export function resolveEvaluatedRoute(
  base: CachedRouteBase | null,
  baseDepartAt: Date,
  previewOffsetHours: number,
  units: UnitSystem,
): RouteWeather | null {
  if (!base) return null;
  const targetDepart =
    previewOffsetHours === 0
      ? baseDepartAt
      : new Date(baseDepartAt.getTime() + previewOffsetHours * 3_600_000);
  return evaluateRouteAtDeparture(base, targetDepart, units);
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
