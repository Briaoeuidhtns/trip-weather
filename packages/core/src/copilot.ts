import { formatDistance, formatSpeed, formatTemp, toCelsius } from './format';
import type { Coordinate, RouteWeather, UnitSystem, WeatherPoint } from './types';
import { distanceMetersCoords, evaluateRouteAtDeparture } from './weather';

const METERS_PER_MILE = 1609.344;
const METERS_PER_DEG_LAT = 111_320;
const OFF_ROUTE_THRESHOLD_METERS = 1500;
export const DEFAULT_ALERT_LOOKAHEAD_MILES = 35;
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
 * Projects a GPS coordinate orthogonally onto a polyline to obtain continuous
 * along-route progress and exact cross-track distance to the nearest segment.
 */
function projectOntoPolyline(
  position: Coordinate,
  polyline: Coordinate[],
): { progressRatio: number; offRouteMeters: number } {
  if (polyline.length === 0) {
    return { progressRatio: 0, offRouteMeters: 0 };
  }
  if (polyline.length === 1) {
    return { progressRatio: 0, offRouteMeters: distanceMetersCoords(position, polyline[0]) };
  }

  const cosLat = Math.max(0.01, Math.cos((position.lat * Math.PI) / 180));
  const metersPerDegLon = METERS_PER_DEG_LAT * cosLat;

  const segmentLengths: number[] = [];
  let totalMeters = 0;
  for (let i = 0; i < polyline.length - 1; i += 1) {
    const len = distanceMetersCoords(polyline[i], polyline[i + 1]);
    segmentLengths.push(len);
    totalMeters += len;
  }

  if (totalMeters <= 0) {
    return { progressRatio: 0, offRouteMeters: distanceMetersCoords(position, polyline[0]) };
  }

  let bestOffRouteMeters = Number.POSITIVE_INFINITY;
  let bestAlongMeters = 0;
  let cumulativeMeters = 0;

  for (let i = 0; i < polyline.length - 1; i += 1) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const segLen = segmentLengths[i];

    const ax = (a.lon - position.lon) * metersPerDegLon;
    const ay = (a.lat - position.lat) * METERS_PER_DEG_LAT;
    const bx = (b.lon - position.lon) * metersPerDegLon;
    const by = (b.lat - position.lat) * METERS_PER_DEG_LAT;

    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;

    // Project origin (position) onto segment AB
    const t = abLenSq > 0 ? Math.max(0, Math.min(1, -(ax * abx + ay * aby) / abLenSq)) : 0;
    const projLat = a.lat + (b.lat - a.lat) * t;
    const projLon = a.lon + (b.lon - a.lon) * t;
    const distMeters = distanceMetersCoords(position, { lat: projLat, lon: projLon });

    if (distMeters < bestOffRouteMeters) {
      bestOffRouteMeters = distMeters;
      bestAlongMeters = cumulativeMeters + segLen * t;
    }

    cumulativeMeters += segLen;
  }

  return {
    progressRatio: Math.max(0, Math.min(1, bestAlongMeters / totalMeters)),
    offRouteMeters: bestOffRouteMeters,
  };
}

/**
 * Returns the effective lookahead distance (in miles) for alert scanning.
 * Expands above 35 mi on long routes whose 24 weather samples are spaced farther apart,
 * so the next upcoming sample point never falls into a blind spot.
 */
export function getAlertLookaheadMiles(points: readonly WeatherPoint[]): number {
  let maxIntervalMiles = 0;
  for (let i = 1; i < points.length; i += 1) {
    const gap = points[i].distanceMiles - points[i - 1].distanceMiles;
    if (gap > maxIntervalMiles) maxIntervalMiles = gap;
  }
  return Math.max(DEFAULT_ALERT_LOOKAHEAD_MILES, Math.ceil(maxIntervalMiles) + 2);
}

/**
 * Projects a live GPS coordinate continuously onto the planned route segments,
 * estimates smooth progress & dynamic ETA shift, and re-evaluates the forecast ahead locally.
 */
export function locateOnRoute(
  position: Coordinate,
  route: RouteWeather,
  now: Date = new Date(),
  units: UnitSystem = 'imperial',
): CopilotProgress {
  const polyline = route.geometry.length >= 2 ? route.geometry : route.points;
  const { progressRatio, offRouteMeters } = projectOntoPolyline(position, polyline);

  const distanceTraveledMiles = route.totalMiles * progressRatio;
  const distanceRemainingMiles = Math.max(0, route.totalMiles - distanceTraveledMiles);
  const elapsedMinutes = route.totalMinutes * progressRatio;
  const minutesRemaining = Math.max(0, route.totalMinutes - elapsedMinutes);

  let bestPointIndex = 0;
  let bestDeltaMiles = Number.POSITIVE_INFINITY;
  for (let i = 0; i < route.points.length; i += 1) {
    const delta = Math.abs(route.points[i].distanceMiles - distanceTraveledMiles);
    if (delta < bestDeltaMiles) {
      bestDeltaMiles = delta;
      bestPointIndex = i;
    }
  }

  // Compute an effective departure time so the driver's continuous route position equals `now`
  const effectiveDepartAt = new Date(now.getTime() - elapsedMinutes * 60_000);
  const shiftedRoute = evaluateRouteAtDeparture(route.base, effectiveDepartAt, units);
  const currentWeather = shiftedRoute.points[bestPointIndex] ?? shiftedRoute.points[0];
  const nextUpcomingPoint =
    shiftedRoute.points.find((p) => p.distanceMiles > distanceTraveledMiles) ??
    shiftedRoute.points[shiftedRoute.points.length - 1] ??
    null;

  return {
    nearestPointIndex: bestPointIndex,
    distanceTraveledMiles,
    distanceRemainingMiles,
    minutesRemaining,
    offRouteMeters,
    isOffRoute: offRouteMeters > OFF_ROUTE_THRESHOLD_METERS,
    shiftedRoute,
    currentWeather,
    nextUpcomingPoint,
  };
}

function formatSpokenDistance(miles: number, units: UnitSystem): string {
  if (units === 'metric') {
    const km = Math.max(1, Math.round(miles * 1.60934));
    return km === 1 ? '1 kilometer' : `${km} kilometers`;
  }
  const rounded = Math.max(1, Math.round(miles));
  return rounded === 1 ? '1 mile' : `${rounded} miles`;
}

function formatSpokenMinutes(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes));
  return rounded === 1 ? '1 minute' : `${rounded} minutes`;
}

function formatSpokenTemp(tempF: number, units: UnitSystem): string {
  const value = units === 'metric' ? Math.round(toCelsius(tempF)) : Math.round(tempF);
  return `${value} degrees`;
}

function findHazardSegmentStart(
  points: WeatherPoint[],
  index: number,
  matches: (point: WeatherPoint) => boolean,
): number {
  let start = index;
  while (start > 0 && matches(points[start - 1])) {
    start -= 1;
  }
  return start;
}

/**
 * Scans ahead along the live shifted forecast for notable weather transitions
 * and produces concise, segment-deduplicated alert + hands-free voice payloads.
 */
export function detectUpcomingAlerts(
  progress: CopilotProgress,
  alreadyNotifiedIds: ReadonlySet<string>,
  units: UnitSystem = 'imperial',
): CopilotAlert[] {
  const alerts: CopilotAlert[] = [];
  const points = progress.shiftedRoute.points;
  const seenKinds = new Set<string>();
  const maxLookaheadMiles = getAlertLookaheadMiles(points);
  const elapsedMinutes = progress.shiftedRoute.totalMinutes - progress.minutesRemaining;

  const isFreeze = (p: WeatherPoint) => p.freezingRisk || p.weatherKind === 'snow';
  const isPrecip = (p: WeatherPoint) => p.weatherKind === 'storm' || p.precipitationProbability >= 55;
  const isGlare = (p: WeatherPoint) => p.glareRisk >= 55;
  const isWind = (p: WeatherPoint) => p.crosswindSpeed >= 24;
  const isFog = (p: WeatherPoint) => p.weatherKind === 'fog' || p.visibilityMeters < 2400;

  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    if (p.distanceMiles <= progress.distanceTraveledMiles) continue;

    const milesAhead = p.distanceMiles - progress.distanceTraveledMiles;
    const minutesAhead = Math.max(1, Math.round(p.durationMinutes - elapsedMinutes));

    if (milesAhead < 3 || milesAhead > maxLookaheadMiles) continue;

    const distText = formatDistance(milesAhead, units);
    const spokenDist = formatSpokenDistance(milesAhead, units);
    const spokenMins = formatSpokenMinutes(minutesAhead);

    // 1. Snow or freezing road risk
    if (!seenKinds.has('freeze') && isFreeze(p)) {
      const start = findHazardSegmentStart(points, i, isFreeze);
      if (points[start].distanceMiles > progress.distanceTraveledMiles) {
        seenKinds.add('freeze');
        const id = `freeze-${start}`;
        if (!alreadyNotifiedIds.has(id)) {
          const label = p.weatherKind === 'snow' ? 'Snow' : 'Freezing temperatures';
          alerts.push({
            id,
            severity: 'alert',
            title: `${label} in ${distText}`,
            body: `${formatTemp(p.temperature, units)} near ${p.label} (~${minutesAhead} min ahead). Watch for slick roads.`,
            speechText: `Heads up: ${label.toLowerCase()} in ${spokenDist}, about ${spokenMins} ahead. Temperature ${formatSpokenTemp(p.temperature, units)}.`,
            milesAhead,
            minutesAhead,
          });
        }
      }
    }

    // 2. Storms or heavy rain
    if (!seenKinds.has('precip') && isPrecip(p)) {
      const start = findHazardSegmentStart(points, i, isPrecip);
      if (points[start].distanceMiles > progress.distanceTraveledMiles) {
        seenKinds.add('precip');
        const id = `precip-${start}`;
        if (!alreadyNotifiedIds.has(id)) {
          const label = p.weatherKind === 'storm' ? 'Thunderstorms' : 'Rain';
          alerts.push({
            id,
            severity: p.weatherKind === 'storm' ? 'alert' : 'caution',
            title: `${label} in ${distText}`,
            body: `${p.precipitationProbability}% chance near ${p.label} (~${minutesAhead} min ahead).`,
            speechText: `${label} ahead in ${spokenDist}, about ${spokenMins} out.`,
            milesAhead,
            minutesAhead,
          });
        }
      }
    }

    // 3. Forward sun glare
    if (!seenKinds.has('glare') && isGlare(p)) {
      const start = findHazardSegmentStart(points, i, isGlare);
      if (points[start].distanceMiles > progress.distanceTraveledMiles) {
        seenKinds.add('glare');
        const id = `glare-${start}`;
        if (!alreadyNotifiedIds.has(id)) {
          alerts.push({
            id,
            severity: 'info',
            title: `Strong forward glare in ${distText}`,
            body: `Low sun directly ahead (${p.glareRisk}%) near ${p.label}.`,
            speechText: `Low sun glare directly ahead in ${spokenDist}.`,
            milesAhead,
            minutesAhead,
          });
        }
      }
    }

    // 4. Strong crosswind
    if (!seenKinds.has('wind') && isWind(p)) {
      const start = findHazardSegmentStart(points, i, isWind);
      if (points[start].distanceMiles > progress.distanceTraveledMiles) {
        seenKinds.add('wind');
        const id = `wind-${start}`;
        if (!alreadyNotifiedIds.has(id)) {
          alerts.push({
            id,
            severity: 'caution',
            title: `Strong crosswind in ${distText}`,
            body: `${p.windRelation} with gusts near ${formatSpeed(p.windGusts, units)}.`,
            speechText: `Strong ${p.windRelation.toLowerCase()} in ${spokenDist}.`,
            milesAhead,
            minutesAhead,
          });
        }
      }
    }

    // 5. Fog
    if (!seenKinds.has('fog') && isFog(p)) {
      const start = findHazardSegmentStart(points, i, isFog);
      if (points[start].distanceMiles > progress.distanceTraveledMiles) {
        seenKinds.add('fog');
        const id = `fog-${start}`;
        if (!alreadyNotifiedIds.has(id)) {
          alerts.push({
            id,
            severity: 'caution',
            title: `Fog ahead in ${distText}`,
            body: `Reduced visibility near ${p.label} (~${minutesAhead} min ahead).`,
            speechText: `Fog and reduced visibility in ${spokenDist}.`,
            milesAhead,
            minutesAhead,
          });
        }
      }
    }
  }

  return alerts.sort((a, b) => a.milesAhead - b.milesAhead).slice(0, 2);
}

export function metersToMiles(meters: number): number {
  return meters / METERS_PER_MILE;
}
