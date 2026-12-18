import { formatDistance, formatTemp } from './format';
import type { Coordinate, RouteWeather, UnitSystem, WeatherPoint } from './types';
import { distanceMetersCoords, evaluateRouteAtDeparture } from './weather';

const METERS_PER_MILE = 1609.344;
const OFF_ROUTE_THRESHOLD_METERS = 1500;
export const FAR_FROM_START_MILES = 15;

export function distanceFromStartMiles(
  position: Coordinate,
  route: Pick<RouteWeather, 'fromCoord'>,
): number {
  return distanceMetersCoords(position, route.fromCoord) / METERS_PER_MILE;
}

export type CopilotProgress = {
  nearestPointIndex: number;
  distanceTraveledMiles: number;
  distanceRemainingMiles: number;
  minutesRemaining: number;
  offRouteMeters: number;
  isOffRoute: boolean;
  shiftedRoute: RouteWeather;
  currentWeather: WeatherPoint;
  nextUpcomingPoint: WeatherPoint | null;
};

export type CopilotAlert = {
  id: string;
  severity: 'info' | 'caution' | 'alert';
  title: string;
  body: string;
  speechText: string;
  milesAhead: number;
  minutesAhead: number;
};

/**
 * Projects a live GPS coordinate onto the planned route, estimates progress & dynamic ETA shift,
 * and re-evaluates the forecast ahead locally from the cached 7-day forecast array.
 */
export function locateOnRoute(
  position: Coordinate,
  route: RouteWeather,
  now: Date = new Date(),
  units: UnitSystem = 'imperial',
): CopilotProgress {
  let bestPointIndex = 0;
  let bestDistMeters = Number.POSITIVE_INFINITY;

  for (let i = 0; i < route.points.length; i += 1) {
    const d = distanceMetersCoords(position, route.points[i]);
    if (d < bestDistMeters) {
      bestDistMeters = d;
      bestPointIndex = i;
    }
  }

  // Refine off-route check against full polyline geometry so curves between sample points don't trigger false off-route
  let minPolylineMeters = bestDistMeters;
  for (let i = 0; i < route.geometry.length; i += 1) {
    const d = distanceMetersCoords(position, route.geometry[i]);
    if (d < minPolylineMeters) minPolylineMeters = d;
  }

  const matchedPoint = route.points[bestPointIndex];
  const distanceTraveledMiles = matchedPoint.distanceMiles;
  const distanceRemainingMiles = Math.max(0, route.totalMiles - distanceTraveledMiles);
  const minutesRemaining = Math.max(0, route.totalMinutes - matchedPoint.durationMinutes);

  // Compute an effective departure time so that the matched point's ETA equals `now`
  const effectiveDepartAt = new Date(now.getTime() - matchedPoint.durationMinutes * 60_000);
  const shiftedRoute = evaluateRouteAtDeparture(route.base, effectiveDepartAt, units);
  const currentWeather = shiftedRoute.points[bestPointIndex] ?? shiftedRoute.points[0];
  const nextUpcomingPoint = shiftedRoute.points[Math.min(shiftedRoute.points.length - 1, bestPointIndex + 1)] ?? null;

  return {
    nearestPointIndex: bestPointIndex,
    distanceTraveledMiles,
    distanceRemainingMiles,
    minutesRemaining,
    offRouteMeters: minPolylineMeters,
    isOffRoute: minPolylineMeters > OFF_ROUTE_THRESHOLD_METERS,
    shiftedRoute,
    currentWeather,
    nextUpcomingPoint,
  };
}

/**
 * Scans 3 to 35 miles ahead along the live shifted forecast for notable weather transitions
 * and produces concise notification + hands-free voice alert payloads.
 */
export function detectUpcomingAlerts(
  progress: CopilotProgress,
  alreadyNotifiedIds: ReadonlySet<string>,
  units: UnitSystem = 'imperial',
): CopilotAlert[] {
  const alerts: CopilotAlert[] = [];
  const points = progress.shiftedRoute.points;

  for (let i = progress.nearestPointIndex + 1; i < points.length; i += 1) {
    const p = points[i];
    const milesAhead = Math.max(1, p.distanceMiles - progress.distanceTraveledMiles);
    const minutesAhead = Math.max(1, Math.round(p.durationMinutes - (progress.shiftedRoute.totalMinutes - progress.minutesRemaining)));

    if (milesAhead < 3 || milesAhead > 35) continue;

    const distText = formatDistance(milesAhead, units);

    // 1. Snow or freezing road risk
    if (p.freezingRisk || p.weatherKind === 'snow') {
      const id = `freeze-${i}`;
      if (!alreadyNotifiedIds.has(id)) {
        const label = p.weatherKind === 'snow' ? 'Snow' : 'Freezing temperatures';
        alerts.push({
          id,
          severity: 'alert',
          title: `${label} in ${distText}`,
          body: `${formatTemp(p.temperature, units)} near ${p.label} (~${minutesAhead} min ahead). Watch for slick roads.`,
          speechText: `Heads up: ${label.toLowerCase()} in ${distText}, about ${minutesAhead} minutes ahead. Temperature ${formatTemp(p.temperature, units, false)}.`,
          milesAhead,
          minutesAhead,
        });
      }
    }

    // 2. Storms or heavy rain
    if (p.weatherKind === 'storm' || p.precipitationProbability >= 55) {
      const id = `precip-${i}`;
      if (!alreadyNotifiedIds.has(id)) {
        const label = p.weatherKind === 'storm' ? 'Thunderstorms' : 'Rain';
        alerts.push({
          id,
          severity: p.weatherKind === 'storm' ? 'alert' : 'caution',
          title: `${label} in ${distText}`,
          body: `${p.precipitationProbability}% chance near ${p.label} (~${minutesAhead} min ahead).`,
          speechText: `${label} ahead in ${distText}, about ${minutesAhead} minutes out.`,
          milesAhead,
          minutesAhead,
        });
      }
    }

    // 3. Forward sun glare
    if (p.glareRisk >= 55) {
      const id = `glare-${i}`;
      if (!alreadyNotifiedIds.has(id)) {
        alerts.push({
          id,
          severity: 'info',
          title: `Strong forward glare in ${distText}`,
          body: `Low sun directly ahead (${p.glareRisk}%) near ${p.label}.`,
          speechText: `Low sun glare directly ahead in ${distText}.`,
          milesAhead,
          minutesAhead,
        });
      }
    }

    // 4. Strong crosswind
    if (p.crosswindSpeed >= 24) {
      const id = `wind-${i}`;
      if (!alreadyNotifiedIds.has(id)) {
        alerts.push({
          id,
          severity: 'caution',
          title: `Strong crosswind in ${distText}`,
          body: `${p.windRelation} with gusts near ${Math.round(p.windGusts)} mph.`,
          speechText: `Strong ${p.windRelation.toLowerCase()} in ${distText}.`,
          milesAhead,
          minutesAhead,
        });
      }
    }

    // 5. Fog
    if (p.weatherKind === 'fog' || p.visibilityMeters < 2400) {
      const id = `fog-${i}`;
      if (!alreadyNotifiedIds.has(id)) {
        alerts.push({
          id,
          severity: 'caution',
          title: `Fog ahead in ${distText}`,
          body: `Reduced visibility near ${p.label} (~${minutesAhead} min ahead).`,
          speechText: `Fog and reduced visibility in ${distText}.`,
          milesAhead,
          minutesAhead,
        });
      }
    }
  }

  return alerts.sort((a, b) => a.milesAhead - b.milesAhead).slice(0, 2);
}

export function metersToMiles(meters: number): number {
  return meters / METERS_PER_MILE;
}
