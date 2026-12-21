import { formatDistance, formatElevation, formatSpeed, formatTemp, labelPlace } from './format';
import type {
  CachedRouteBase,
  Coordinate,
  DepartureOption,
  ForecastCoverage,
  GeocodeResult,
  MapLayer,
  RawHourlySeries,
  RoutePoint,
  RouteWeather,
  SunDirection,
  TripCallout,
  UnitSystem,
  WeatherKind,
  WeatherPoint,
  WindRelation,
} from './types';

type OsrmRoute = {
  distance: number;
  duration: number;
  geometry: { coordinates: [number, number][] };
};

type OpenMeteoForecastResponse = {
  latitude: number;
  longitude: number;
  elevation?: number;
  hourly: {
    time: string[];
    temperature_2m: number[];
    apparent_temperature: number[];
    precipitation_probability: number[];
    precipitation: number[];
    snowfall: number[];
    cloud_cover: number[];
    is_day: number[];
    shortwave_radiation: number[];
    wind_speed_10m: number[];
    wind_gusts_10m: number[];
    wind_direction_10m: number[];
    visibility: number[];
    weather_code: number[];
  };
};

const METERS_PER_MILE = 1609.344;
const FEET_PER_METER = 3.28084;
const MAX_FORECAST_POINTS = 24;
const DEPARTURE_OFFSETS_HOURS = [-2, -1, 0, 1, 2, 3, 4];
export const FORECAST_HORIZON_DAYS = 7;
export const FORECAST_BOUNDARY_TOLERANCE_MS = 30 * 60_000;

export const DRIVING_SCORE_EXPLANATION =
  'Driving score (0–100) rates overall weather comfort across your entire drive at each departure time. Higher is smoother — it factors in rain and storm chance, snow or freezing temps, forward sun glare, and strong wind gusts. The highest-scoring window is marked Best.';

function toQueryString(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

export async function searchLocations(query: string, signal?: AbortSignal): Promise<GeocodeResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const qs = toQueryString({
    name: trimmed,
    count: '5',
    language: 'en',
    format: 'json',
  });
  const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${qs}`, { signal });

  if (!response.ok) {
    throw new Error(`Could not search locations for "${query}".`);
  }

  const data = (await response.json()) as { results?: GeocodeResult[] };
  return data.results ?? [];
}

export async function fetchRouteBase(
  from: string,
  to: string,
  waypoints: readonly string[] = [],
  signal?: AbortSignal,
): Promise<CachedRouteBase> {
  const origin = await geocode(from, undefined, signal);
  const originCoord = toCoordinate(origin);
  const remainingQueries = [...waypoints.filter((w) => w.trim().length > 0), to];
  const remainingPlaces = await Promise.all(remainingQueries.map((q) => geocode(q, originCoord, signal)));
  const places = [origin, ...remainingPlaces];
  const coords = places.map(toCoordinate);
  const route = await fetchRoute(coords, signal);
  const samplePoints = sampleRouteBase(route);
  const forecasts = await fetchBatchedForecasts(samplePoints, signal);

  const geometry: Coordinate[] = downsampleGeometry(route.geometry.coordinates, 220).map(([lon, lat]) => ({
    lat,
    lon,
  }));

  return {
    fromLabel: labelPlace(places[0]),
    toLabel: labelPlace(places[places.length - 1]),
    fromCoord: coords[0],
    toCoord: coords[coords.length - 1],
    originTimeZone: places[0].timezone,
    totalMiles: route.distance / METERS_PER_MILE,
    totalMinutes: route.duration / 60,
    geometry,
    samplePoints,
    forecasts,
    fetchedAtMs: Date.now(),
  };
}

export async function buildRouteWeather(
  from: string,
  to: string,
  departAt: Date,
  units: UnitSystem = 'imperial',
  waypoints: readonly string[] = [],
  signal?: AbortSignal,
): Promise<RouteWeather> {
  const base = await fetchRouteBase(from, to, waypoints, signal);
  return evaluateRouteAtDeparture(base, departAt, units);
}

/**
 * Builds a synthetic 30-mile forward-looking RouteWeather corridor along the driver's current GPS heading
 * (Option 1 Free-Drive fallback when Google Maps destination cannot be read or isn't planned yet).
 */
export async function buildHeadingCorridorWeather(
  origin: Coordinate,
  headingDeg: number | null,
  speedMph: number | null,
  now: Date = new Date(),
  units: UnitSystem = 'imperial',
): Promise<RouteWeather> {
  const hasHeading = typeof headingDeg === 'number' && Number.isFinite(headingDeg) && headingDeg >= 0;
  const bearing = hasHeading ? normalizeDegrees(headingDeg) : 0;
  const effectiveSpeedMph =
    typeof speedMph === 'number' && Number.isFinite(speedMph) && speedMph >= 12
      ? Math.min(80, Math.max(20, speedMph))
      : 45;

  const distancesMiles = hasHeading ? [0, 5, 12, 20, 30] : [0, 5, 12, 20];
  const samplePoints: Array<Omit<RoutePoint, 'eta'>> = distancesMiles.map((distMiles, idx) => {
    const coord = distMiles === 0 ? origin : projectCoordinate(origin, bearing, distMiles);
    return {
      lat: coord.lat,
      lon: coord.lon,
      label: idx === 0 ? 'Now' : `${distMiles} mi ahead`,
      distanceMiles: distMiles,
      durationMinutes: (distMiles / effectiveSpeedMph) * 60,
      bearing,
    };
  });

  const forecasts = await fetchBatchedForecasts(samplePoints);
  const endCoord = samplePoints[samplePoints.length - 1];
  const totalMiles = distancesMiles[distancesMiles.length - 1];
  const totalMinutes = (totalMiles / effectiveSpeedMph) * 60;
  const directionText = hasHeading ? `heading ${headingLabel(bearing)}` : 'local sky';

  const base: CachedRouteBase = {
    fromLabel: 'Current location',
    toLabel: `Free-Drive (${directionText})`,
    fromCoord: origin,
    toCoord: { lat: endCoord.lat, lon: endCoord.lon },
    totalMiles,
    totalMinutes,
    geometry: samplePoints.map((p) => ({ lat: p.lat, lon: p.lon })),
    samplePoints,
    forecasts,
    fetchedAtMs: now.getTime(),
  };

  return evaluateRouteAtDeparture(base, now, units);
}

export type ForecastWindow = {
  minMs: number;
  maxMs: number;
  maxDepartMs: number;
};

export function getForecastWindow(base: CachedRouteBase): ForecastWindow | null {
  const times = base.forecasts[0]?.timeUtcMs;
  if (!times || times.length === 0) return null;
  const minMs = times[0];
  const maxMs = times[times.length - 1];
  return {
    minMs,
    maxMs,
    maxDepartMs: maxMs - base.totalMinutes * 60_000,
  };
}

export function isEtaWithinForecast(
  forecast: RawHourlySeries,
  etaMs: number,
  toleranceMs: number = FORECAST_BOUNDARY_TOLERANCE_MS,
): boolean {
  if (forecast.timeUtcMs.length === 0) return false;
  const minMs = forecast.timeUtcMs[0];
  const maxMs = forecast.timeUtcMs[forecast.timeUtcMs.length - 1];
  return etaMs >= minMs - toleranceMs && etaMs <= maxMs + toleranceMs;
}

export function evaluateForecastCoverage(base: CachedRouteBase, departAt: Date): ForecastCoverage {
  const window = getForecastWindow(base);
  if (!window) return 'out-of-range';
  const startMs = departAt.getTime();
  const endMs = startMs + base.totalMinutes * 60_000;
  const minBound = window.minMs - FORECAST_BOUNDARY_TOLERANCE_MS;
  const maxBound = window.maxMs + FORECAST_BOUNDARY_TOLERANCE_MS;

  if (endMs < minBound || startMs > maxBound) {
    return 'out-of-range';
  }
  if (startMs >= minBound && endMs <= maxBound) {
    return 'full';
  }
  return 'partial';
}

/**
 * Re-evaluates weather, sky colors, departure options, and callouts for a new departure time
 * using the already-fetched 7-day hourly forecast array (zero network calls).
 * Pass `optionsAnchorDepartAt` when previewing a shift so the quick-shift strip stays anchored
 * to the committed departure time instead of drifting on every click.
 */
export function evaluateRouteAtDeparture(
  base: CachedRouteBase,
  departAt: Date,
  units: UnitSystem = 'imperial',
  optionsAnchorDepartAt: Date = departAt,
): RouteWeather {
  const points = buildPointsForDeparture(base, departAt);
  const departureOptions = computeDepartureOptions(base, optionsAnchorDepartAt);
  const forecastCoverage = evaluateForecastCoverage(base, departAt);
  const callouts = generateTripCallouts(points, departureOptions, units, forecastCoverage);

  return {
    fromLabel: base.fromLabel,
    toLabel: base.toLabel,
    fromCoord: base.fromCoord,
    toCoord: base.toCoord,
    departAt,
    totalMiles: base.totalMiles,
    totalMinutes: base.totalMinutes,
    geometry: base.geometry,
    points,
    callouts,
    departureOptions,
    forecastCoverage,
    base,
  };
}

export function buildPointsForDeparture(base: CachedRouteBase, departAt: Date): WeatherPoint[] {
  const routePoints: RoutePoint[] = base.samplePoints.map((sample) => ({
    ...sample,
    eta: new Date(departAt.getTime() + sample.durationMinutes * 60_000),
  }));

  return routePoints.map((point, index) =>
    mergeWeather(point, base.forecasts[index], routePoints[index - 1]?.eta ?? point.eta),
  );
}

export type RouteScoreSummary = {
  score: number;
  peakPrecip: number;
  avgPrecip: number;
  peakGlare: number;
  peakWind: number;
  peakCrosswind: number;
  freezingCount: number;
  snowCount: number;
  thunderstormCount: number;
  freezeOrSnowCount: number;
  /** Number of thunderstorm stretches (separated from snow/freezing stretches). */
  stormCount: number;
  hasNightDriving: boolean;
  minTemp: number;
  maxTemp: number;
  dominantKind: WeatherKind;
  rainPenalty: number;
  glarePenalty: number;
  windPenalty: number;
  freezePenalty: number;
  stormPenalty: number;
};

export function scoreRoutePoints(points: WeatherPoint[]): RouteScoreSummary {
  if (points.length === 0) {
    return {
      score: 100,
      peakPrecip: 0,
      avgPrecip: 0,
      peakGlare: 0,
      peakWind: 0,
      peakCrosswind: 0,
      freezingCount: 0,
      snowCount: 0,
      thunderstormCount: 0,
      freezeOrSnowCount: 0,
      stormCount: 0,
      hasNightDriving: false,
      minTemp: 0,
      maxTemp: 0,
      dominantKind: 'clear',
      rainPenalty: 0,
      glarePenalty: 0,
      windPenalty: 0,
      freezePenalty: 0,
      stormPenalty: 0,
    };
  }

  const peakPrecip = Math.max(...points.map((p) => p.precipitationProbability));
  const avgPrecip = points.reduce((sum, p) => sum + p.precipitationProbability, 0) / points.length;
  const peakGlare = Math.max(...points.map((p) => p.glareRisk));
  const peakWind = Math.max(...points.map((p) => p.windGusts));
  const peakCrosswind = Math.max(...points.map((p) => p.crosswindSpeed));
  const freezingCount = points.filter((p) => p.freezingRisk).length;
  const snowCount = points.filter((p) => p.weatherKind === 'snow').length;
  const thunderstormCount = points.filter((p) => p.weatherKind === 'storm').length;
  const freezeOrSnowCount = points.filter((p) => p.freezingRisk || p.weatherKind === 'snow').length;
  const stormCount = thunderstormCount;
  const hasNightDriving = points.some((p) => !p.isDay);
  const minTemp = Math.min(...points.map((p) => p.temperature));
  const maxTemp = Math.max(...points.map((p) => p.temperature));

  const rainPenalty = avgPrecip * 1.1 + peakPrecip * 0.6;
  const glarePenalty = peakGlare * 0.35;
  const windPenalty = Math.max(0, peakWind - 20) * 1.4;
  const freezePenalty = freezingCount * 18;
  const stormPenalty = (thunderstormCount + snowCount) * 22;

  const penalty = rainPenalty + glarePenalty + windPenalty + freezePenalty + stormPenalty;
  const score = Math.max(0, Math.min(100, Math.round(100 - penalty * 0.65)));

  return {
    score,
    peakPrecip,
    avgPrecip,
    peakGlare,
    peakWind: Math.round(peakWind),
    peakCrosswind: Math.round(peakCrosswind),
    freezingCount,
    snowCount,
    thunderstormCount,
    freezeOrSnowCount,
    stormCount,
    hasNightDriving,
    minTemp: Math.round(minTemp),
    maxTemp: Math.round(maxTemp),
    dominantKind: pickDominantWeatherKind(points),
    rainPenalty,
    glarePenalty,
    windPenalty,
    freezePenalty,
    stormPenalty,
  };
}

function computeDepartureOptions(base: CachedRouteBase, selectedDepartAt: Date): DepartureOption[] {
  const nowMs = Date.now() - 15 * 60_000;
  const maxForecastMs = base.forecasts[0]?.timeUtcMs[base.forecasts[0].timeUtcMs.length - 1] ?? Number.POSITIVE_INFINITY;

  const candidates = DEPARTURE_OFFSETS_HOURS.map((offsetHours) => {
    const candidateDepart = new Date(selectedDepartAt.getTime() + offsetHours * 3_600_000);
    if (offsetHours !== 0 && (candidateDepart.getTime() < nowMs || candidateDepart.getTime() > maxForecastMs - base.totalMinutes * 60_000)) {
      return null;
    }

    const points = buildPointsForDeparture(base, candidateDepart);
    const summary = scoreRoutePoints(points);

    const option: DepartureOption = {
      offsetHours,
      departAt: candidateDepart,
      score: summary.score,
      peakPrecip: summary.peakPrecip,
      peakGlare: summary.peakGlare,
      peakWind: summary.peakWind,
      minTemp: summary.minTemp,
      maxTemp: summary.maxTemp,
      dominantKind: summary.dominantKind,
      isRecommended: false,
    };
    return option;
  }).filter((item): item is DepartureOption => item !== null);

  let bestIndex = 0;
  for (let i = 1; i < candidates.length; i += 1) {
    if (candidates[i].score > candidates[bestIndex].score) {
      bestIndex = i;
    }
  }
  if (candidates[bestIndex]) {
    candidates[bestIndex] = { ...candidates[bestIndex], isRecommended: true };
  }

  return candidates;
}

export function pickDominantWeatherKind(points: WeatherPoint[]): WeatherKind {
  const priority: WeatherKind[] = ['storm', 'snow', 'rain', 'drizzle', 'fog', 'overcast', 'partly-cloudy', 'clear'];
  for (const kind of priority) {
    if (points.some((p) => p.weatherKind === kind)) {
      return kind;
    }
  }
  return 'clear';
}

export function generateTripCallouts(
  points: WeatherPoint[],
  departureOptions: DepartureOption[],
  units: UnitSystem = 'imperial',
  forecastCoverage: ForecastCoverage = 'full',
): TripCallout[] {
  const callouts: TripCallout[] = [];
  if (points.length === 0) return callouts;

  if (forecastCoverage === 'out-of-range') {
    callouts.push({
      id: 'forecast-out-of-range',
      severity: 'alert',
      kind: 'summary',
      title: `Outside ${FORECAST_HORIZON_DAYS}-day forecast window`,
      detail: `Hourly forecasts only cover the next ${FORECAST_HORIZON_DAYS} days. Pick a departure within that window or refresh an expired offline cache.`,
    });
  } else if (forecastCoverage === 'partial') {
    callouts.push({
      id: 'forecast-partial',
      severity: 'caution',
      kind: 'summary',
      title: `Part of this drive passes the ${FORECAST_HORIZON_DAYS}-day horizon`,
      detail: 'Later stretches use the furthest available hourly forecast and may shift as your trip gets closer.',
    });
  }

  // 1. Freeze / Snow risk
  const freezeIndex = points.findIndex((p) => p.freezingRisk || p.weatherKind === 'snow');
  if (freezeIndex !== -1) {
    const p = points[freezeIndex];
    callouts.push({
      id: 'freeze',
      severity: 'alert',
      kind: p.weatherKind === 'snow' ? 'snow' : 'freeze',
      title: p.weatherKind === 'snow' ? `Snow near ${p.label}` : `Freezing temps near ${p.label}`,
      detail: `${formatTemp(p.temperature, units)} at ${formatElevation(p.elevationFeet, units)} — watch for slick roads.`,
      pointIndex: freezeIndex,
    });
  }

  // 2. Rain / Storm stretch
  let worstPrecipIndex = -1;
  let worstPrecip = 0;
  points.forEach((p, idx) => {
    if (p.precipitationProbability > worstPrecip) {
      worstPrecip = p.precipitationProbability;
      worstPrecipIndex = idx;
    }
  });
  if (worstPrecip >= 35 && worstPrecipIndex !== -1) {
    const p = points[worstPrecipIndex];
    const isStorm = p.weatherKind === 'storm';
    callouts.push({
      id: 'precip',
      severity: isStorm || worstPrecip >= 65 ? 'alert' : 'caution',
      kind: 'rain',
      title: isStorm ? `Storm risk around ${p.label}` : `Wet stretch around ${p.label}`,
      detail: `${worstPrecip}% chance of ${p.weatherLabel.toLowerCase()} around ${formatDistance(p.distanceMiles, units)} in.`,
      pointIndex: worstPrecipIndex,
    });
  }

  // 3. Sun glare directly into windshield
  let worstGlareIndex = -1;
  let worstGlare = 0;
  points.forEach((p, idx) => {
    if (p.glareRisk > worstGlare) {
      worstGlare = p.glareRisk;
      worstGlareIndex = idx;
    }
  });
  if (worstGlare >= 45 && worstGlareIndex !== -1) {
    const p = points[worstGlareIndex];
    callouts.push({
      id: 'glare',
      severity: worstGlare >= 70 ? 'caution' : 'info',
      kind: 'glare',
      title: `Sunglasses ready near ${p.label}`,
      detail: `Low sun directly ahead (${worstGlare}% forward glare) along this stretch.`,
      pointIndex: worstGlareIndex,
    });
  }

  // 4. Crosswind / gust callout
  let worstWindIndex = -1;
  let worstCrosswind = 0;
  points.forEach((p, idx) => {
    if (p.crosswindSpeed > worstCrosswind) {
      worstCrosswind = p.crosswindSpeed;
      worstWindIndex = idx;
    }
  });
  if (worstCrosswind >= 18 && worstWindIndex !== -1) {
    const p = points[worstWindIndex];
    const windPrefix = worstCrosswind >= 28 ? 'Strong' : 'Breezy';
    callouts.push({
      id: 'wind',
      severity: worstCrosswind >= 28 ? 'caution' : 'info',
      kind: 'wind',
      title: `${windPrefix} ${p.windRelation.toLowerCase()} near ${p.label}`,
      detail: `Gusts up to ${formatSpeed(p.windGusts, units)} pushing across the road.`,
      pointIndex: worstWindIndex,
    });
  }

  // 5. Fog / Low visibility
  const fogIndex = points.findIndex((p) => p.weatherKind === 'fog' || p.visibilityMeters < 3200);
  if (fogIndex !== -1) {
    const p = points[fogIndex];
    callouts.push({
      id: 'fog',
      severity: 'caution',
      kind: 'fog',
      title: `Reduced visibility near ${p.label}`,
      detail: `Patchy fog expected along this segment.`,
      pointIndex: fogIndex,
    });
  }

  // 6. Better departure time tip
  const currentOption = departureOptions.find((o) => o.offsetHours === 0);
  const bestOption = departureOptions.find((o) => o.isRecommended);
  if (currentOption && bestOption && bestOption.offsetHours !== 0 && bestOption.score - currentOption.score >= 10) {
    const absHours = Math.abs(bestOption.offsetHours);
    const direction = bestOption.offsetHours > 0 ? 'later' : 'earlier';
    const precipDrop = currentOption.peakPrecip - bestOption.peakPrecip;
    const glareDrop = currentOption.peakGlare - bestOption.peakGlare;
    let reason = `raises your driving score from ${currentOption.score} to ${bestOption.score} (out of 100)`;
    if (precipDrop >= 20) {
      reason = `drops peak rain from ${currentOption.peakPrecip}% to ${bestOption.peakPrecip}%`;
    } else if (glareDrop >= 25) {
      reason = `cuts peak glare from ${currentOption.peakGlare}% to ${bestOption.peakGlare}%`;
    }
    callouts.push({
      id: 'timing',
      severity: 'good',
      kind: 'timing',
      title: `Leaving ${absHours}h ${direction} looks smoother`,
      detail: `Shifting departure ${reason}.`,
      recommendedOffsetHours: bestOption.offsetHours,
      recommendedDepartAt: bestOption.departAt,
    });
  }

  // Fallback happy summary when the road looks clean!
  if (callouts.length === 0) {
    const minT = Math.min(...points.map((p) => p.temperature));
    const maxT = Math.max(...points.map((p) => p.temperature));
    callouts.push({
      id: 'smooth',
      severity: 'good',
      kind: 'summary',
      title: 'Smooth skies ahead',
      detail: `Mostly ${points[0].weatherLabel.toLowerCase()} with ${formatTemp(minT, units)} to ${formatTemp(maxT, units)} along the drive.`,
    });
  }

  return callouts.slice(0, 4);
}

function toCoordinate(place: GeocodeResult): Coordinate {
  return { lat: place.latitude, lon: place.longitude };
}

export async function geocode(
  query: string,
  near?: Coordinate,
  signal?: AbortSignal,
): Promise<GeocodeResult> {
  const coordinate = parseCoordinateQuery(query);
  if (coordinate) {
    const labelPrefix = query.split('(')[0]?.trim();
    return {
      id: 0,
      name: labelPrefix && !parseCoordinateQuery(labelPrefix)
        ? labelPrefix
        : `${coordinate.lat.toFixed(4)}, ${coordinate.lon.toFixed(4)}`,
      latitude: coordinate.lat,
      longitude: coordinate.lon,
    };
  }

  const trimmed = query.trim();
  // Street addresses / POIs often contain numbers or commas that Open-Meteo's city geocoder misses.
  // Try Nominatim first when the query looks like a street address, otherwise Open-Meteo first then Nominatim.
  const looksLikeAddress = /^\d+\s+\S/.test(trimmed);
  if (looksLikeAddress) {
    const nominatim = await searchNominatim(trimmed, near, signal);
    if (nominatim) return nominatim;
  }

  const searchTerms = [trimmed, trimmed.split(',')[0]?.trim()].filter(
    (term, index, terms): term is string => Boolean(term) && terms.indexOf(term) === index,
  );

  for (const searchTerm of searchTerms) {
    const results = await searchLocations(searchTerm, signal);
    if (results.length > 0) {
      if (near && results.length > 1) {
        return pickClosestPlace(results, near);
      }
      return results[0];
    }
  }

  if (!looksLikeAddress) {
    const nominatim = await searchNominatim(trimmed, near, signal);
    if (nominatim) return nominatim;
  }

  throw new Error(`No location found for "${query}".`);
}

function pickClosestPlace(results: GeocodeResult[], near: Coordinate): GeocodeResult {
  let best = results[0];
  let bestDist = distanceMetersCoords(near, toCoordinate(best));
  for (let i = 1; i < results.length; i += 1) {
    const d = distanceMetersCoords(near, toCoordinate(results[i]));
    if (d < bestDist) {
      best = results[i];
      bestDist = d;
    }
  }
  return best;
}

type NominatimResult = {
  place_id?: number;
  lat?: string;
  lon?: string;
  display_name?: string;
  name?: string;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    country?: string;
  };
};

async function searchNominatim(
  query: string,
  near?: Coordinate,
  signal?: AbortSignal,
): Promise<GeocodeResult | null> {
  try {
    const params: Record<string, string> = {
      q: query,
      format: 'jsonv2',
      addressdetails: '1',
      limit: '3',
    };
    if (near) {
      // Soft bias within ~3° (~200 mi) box without hard-bounding out distant road trips
      const pad = 3.0;
      params.viewbox = `${(near.lon - pad).toFixed(3)},${(near.lat + pad).toFixed(3)},${(near.lon + pad).toFixed(3)},${(near.lat - pad).toFixed(3)}`;
    }
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${toQueryString(params)}`, {
      signal,
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'en',
        'User-Agent': 'TripWeather/0.2 (https://github.com/trip-weather)',
      },
    });
    if (!response.ok) return null;
    const list = (await response.json()) as NominatimResult[];
    const parsed: GeocodeResult[] = list
      .map((item, idx) => {
        const lat = Number(item.lat);
        const lon = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
        const primary =
          item.name?.trim() ||
          item.address?.city ||
          item.address?.town ||
          item.address?.village ||
          item.display_name?.split(',')[0]?.trim() ||
          query;
        return {
          id: item.place_id ?? idx + 1,
          name: primary,
          latitude: lat,
          longitude: lon,
          admin1: item.address?.state,
          country: item.address?.country,
        } as GeocodeResult;
      })
      .filter((x): x is GeocodeResult => x !== null);

    if (parsed.length === 0) return null;
    return near && parsed.length > 1 ? pickClosestPlace(parsed, near) : parsed[0];
  } catch {
    return null;
  }
}

export function parseCoordinateQuery(query: string): Coordinate | null {
  const match = query.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!match) return null;

  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;

  return { lat, lon };
}

async function fetchRoute(coords: Coordinate[], signal?: AbortSignal): Promise<OsrmRoute> {
  const coordString = coords.map((c) => `${c.lon},${c.lat}`).join(';');
  const qs = toQueryString({ overview: 'full', geometries: 'geojson', steps: 'false' });
  const response = await fetch(`https://router.project-osrm.org/route/v1/driving/${coordString}?${qs}`, {
    signal,
  });

  if (!response.ok) {
    throw new Error('Routing service failed. Try more specific city names.');
  }

  const data = (await response.json()) as { routes?: OsrmRoute[] };
  const route = data.routes?.[0];
  if (!route) {
    throw new Error('No driving route found between those locations.');
  }

  return route;
}

function sampleRouteBase(route: OsrmRoute): Array<Omit<RoutePoint, 'eta'>> {
  const coordinates = route.geometry.coordinates;
  const segmentLengths = coordinates.slice(1).map((coord, index) => distanceMeters(coordinates[index], coord));
  const totalGeometryDistance = segmentLengths.reduce((sum, value) => sum + value, 0);
  const sampleCount = Math.min(MAX_FORECAST_POINTS, Math.max(5, Math.ceil(route.duration / 1200) + 1));

  return Array.from({ length: sampleCount }, (_, index) => {
    const ratio = sampleCount === 1 ? 0 : index / (sampleCount - 1);
    const targetDistance = totalGeometryDistance * ratio;
    const coordinate = coordinateAtDistance(coordinates, segmentLengths, targetDistance);
    const bearingStart = coordinateAtDistance(coordinates, segmentLengths, Math.max(0, targetDistance - 400));
    const bearingEnd = coordinateAtDistance(coordinates, segmentLengths, Math.min(totalGeometryDistance, targetDistance + 400));
    const durationMinutes = (route.duration / 60) * ratio;
    const distanceMiles = (route.distance / METERS_PER_MILE) * ratio;

    return {
      lat: coordinate[1],
      lon: coordinate[0],
      label: index === 0 ? 'Start' : index === sampleCount - 1 ? 'Arrival' : `Mile ${Math.round(distanceMiles)}`,
      distanceMiles,
      durationMinutes,
      bearing: bearingDegrees(bearingStart, bearingEnd),
    };
  });
}

function downsampleGeometry(coords: [number, number][], maxPoints: number): [number, number][] {
  if (coords.length <= maxPoints || maxPoints < 2) return coords;
  const segmentLengths = coords.slice(1).map((coord, index) => distanceMeters(coords[index], coord));
  const totalDist = segmentLengths.reduce((sum, len) => sum + len, 0);
  if (totalDist <= 0) {
    const step = (coords.length - 1) / (maxPoints - 1);
    return Array.from({ length: maxPoints }, (_, i) => coords[Math.min(coords.length - 1, Math.round(i * step))]);
  }
  return Array.from({ length: maxPoints }, (_, i) => {
    if (i === 0) return coords[0];
    if (i === maxPoints - 1) return coords[coords.length - 1];
    const targetDist = (totalDist * i) / (maxPoints - 1);
    return coordinateAtDistance(coords, segmentLengths, targetDist);
  });
}

async function fetchBatchedForecasts(
  points: Array<Omit<RoutePoint, 'eta'>>,
  signal?: AbortSignal,
): Promise<RawHourlySeries[]> {
  const qs = toQueryString({
    latitude: points.map((p) => p.lat.toFixed(4)).join(','),
    longitude: points.map((p) => p.lon.toFixed(4)).join(','),
    hourly: [
      'temperature_2m',
      'apparent_temperature',
      'precipitation_probability',
      'precipitation',
      'snowfall',
      'cloud_cover',
      'is_day',
      'shortwave_radiation',
      'wind_speed_10m',
      'wind_gusts_10m',
      'wind_direction_10m',
      'visibility',
      'weather_code',
    ].join(','),
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    timezone: 'GMT',
    forecast_days: '7',
  });

  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${qs}`, { signal });
  if (!response.ok) {
    throw new Error('Weather service failed while loading route forecasts.');
  }

  const raw = (await response.json()) as OpenMeteoForecastResponse | OpenMeteoForecastResponse[];
  const list = Array.isArray(raw) ? raw : [raw];

  if (list.length !== points.length) {
    throw new Error('Weather service returned an unexpected number of route points.');
  }

  return list.map((item) => ({
    elevationMeters: item.elevation ?? 0,
    timeUtcMs: item.hourly.time.map((t) => Date.parse(t.endsWith('Z') ? t : `${t}Z`)),
    temperatureF: item.hourly.temperature_2m,
    apparentTemperatureF: item.hourly.apparent_temperature,
    precipitationProbability: item.hourly.precipitation_probability,
    precipitationInches: item.hourly.precipitation,
    snowfallInches: item.hourly.snowfall,
    cloudCover: item.hourly.cloud_cover,
    isDay: item.hourly.is_day,
    shortwaveRadiation: item.hourly.shortwave_radiation,
    windSpeedMph: item.hourly.wind_speed_10m,
    windGustsMph: item.hourly.wind_gusts_10m,
    windDirectionDeg: item.hourly.wind_direction_10m,
    visibilityMeters: item.hourly.visibility,
    weatherCode: item.hourly.weather_code,
  }));
}

export function mergeWeather(point: RoutePoint, forecast: RawHourlySeries, segmentStart: Date): WeatherPoint {
  const hourIndex = closestUtcIndex(forecast.timeUtcMs, point.eta.getTime());
  const [segmentLow, segmentHigh] = temperatureRange(forecast, segmentStart, point.eta, hourIndex);
  const sun = solarPosition(point.lat, point.lon, point.eta);
  const isDay = forecast.isDay[hourIndex] === 1;
  const sunExposure = isDay ? forecast.shortwaveRadiation[hourIndex] ?? 0 : 0;
  const sunRelativeAngle = signedAngleDifference(sun.azimuth, point.bearing);
  const sunDirection = relativeSunDirection(sunRelativeAngle);

  const windSpeed = forecast.windSpeedMph[hourIndex] ?? 0;
  const windGusts = forecast.windGustsMph[hourIndex] ?? windSpeed;
  const windDirection = forecast.windDirectionDeg[hourIndex] ?? 0;
  const windRelativeAngle = signedAngleDifference(windDirection, point.bearing);
  const windRelation = relativeWindDirection(windRelativeAngle);
  const crosswindSpeed = Math.abs(Math.sin(toRadians(windRelativeAngle))) * windGusts;

  const weatherCode = forecast.weatherCode[hourIndex] ?? 0;
  const weatherKind = classifyWeatherCode(weatherCode);
  const weatherLabel = describeWeather(weatherCode);
  const temperature = forecast.temperatureF[hourIndex] ?? 0;
  const precipitationProbability = forecast.precipitationProbability[hourIndex] ?? 0;
  const precipitation = forecast.precipitationInches[hourIndex] ?? 0;
  const snowfall = forecast.snowfallInches[hourIndex] ?? 0;
  const cloudCover = forecast.cloudCover[hourIndex] ?? 0;
  const visibilityMeters = forecast.visibilityMeters[hourIndex] ?? 16000;
  const freezingRisk = temperature <= 33 && (precipitationProbability >= 25 || snowfall > 0 || precipitation > 0);

  return {
    ...point,
    temperature,
    apparentTemperature: forecast.apparentTemperatureF[hourIndex] ?? temperature,
    precipitationProbability,
    precipitation,
    snowfall,
    cloudCover,
    isDay,
    shortwaveRadiation: forecast.shortwaveRadiation[hourIndex] ?? 0,
    sunExposure,
    sunAzimuth: sun.azimuth,
    sunElevation: sun.elevation,
    sunDirection,
    sunRelativeAngle,
    glareRisk: computeGlareRisk(sunRelativeAngle, sun.elevation, sunExposure),
    windSpeed,
    windGusts,
    windDirection,
    windRelativeAngle,
    windRelation,
    crosswindSpeed,
    visibilityMeters,
    elevationFeet: forecast.elevationMeters * FEET_PER_METER,
    weatherCode,
    weatherKind,
    weatherLabel,
    skyColors: computeSkyColors(sun.elevation, cloudCover, weatherKind, isDay),
    freezingRisk,
    segmentHigh,
    segmentLow,
  };
}

/**
 * Computes a harmonious top/bottom sky color pair for the Living Sky Ribbon
 * based on actual sun elevation, cloud cover, and weather condition at that ETA.
 */
export function computeSkyColors(
  sunElevation: number,
  cloudCover: number,
  weatherKind: WeatherKind,
  isDay: boolean,
): [string, string] {
  if (!isDay || sunElevation < -8) {
    if (weatherKind === 'storm' || weatherKind === 'rain') return ['#1B263B', '#32455E'];
    return ['#1E2C4F', '#324673'];
  }
  if (sunElevation < 2) {
    // Dawn / Dusk twilight
    return ['#535B96', '#F4A27E'];
  }
  if (sunElevation < 13) {
    // Golden hour
    if (cloudCover > 75 || weatherKind === 'rain') return ['#6B7FA1', '#D8A287'];
    return ['#5A9BD4', '#F8BF77'];
  }
  if (weatherKind === 'storm') return ['#384D63', '#60778C'];
  if (weatherKind === 'rain' || weatherKind === 'drizzle') return ['#4E7599', '#83A7C4'];
  if (weatherKind === 'snow') return ['#8EBCE0', '#D7ECF9'];
  if (weatherKind === 'fog' || weatherKind === 'overcast') return ['#8BA2B8', '#C6D4E1'];
  if (weatherKind === 'partly-cloudy' || cloudCover >= 40) return ['#4FA1E8', '#9BD0FA'];
  return ['#2D92EA', '#79C7FF'];
}

export function colorForMapLayer(point: WeatherPoint, layer: MapLayer): string {
  if (layer === 'precip') {
    if (point.precipitationProbability >= 65) return '#2563EB';
    if (point.precipitationProbability >= 35) return '#38BDF8';
    if (point.precipitationProbability >= 15) return '#7DD3FC';
    return '#10B981';
  }
  if (layer === 'glare') {
    if (point.glareRisk >= 65) return '#EF4444';
    if (point.glareRisk >= 35) return '#F59E0B';
    if (point.glareRisk >= 15) return '#FCD34D';
    return '#64748B';
  }
  if (layer === 'wind') {
    if (point.windGusts >= 35) return '#9333EA';
    if (point.windGusts >= 22) return '#EC4899';
    if (point.windGusts >= 12) return '#38BDF8';
    return '#14B8A6';
  }
  // Default: temperature
  if (point.temperature <= 32) return '#3B82F6';
  if (point.temperature <= 50) return '#0EA5E9';
  if (point.temperature <= 68) return '#10B981';
  if (point.temperature <= 82) return '#F59E0B';
  return '#EF4444';
}

export function classifyWeatherCode(code: number): WeatherKind {
  if (code === 0) return 'clear';
  if (code === 1 || code === 2) return 'partly-cloudy';
  if (code === 3) return 'overcast';
  if (code === 45 || code === 48) return 'fog';
  if ([51, 53, 55, 56, 57].includes(code)) return 'drizzle';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'rain';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow';
  if ([95, 96, 99].includes(code)) return 'storm';
  return 'partly-cloudy';
}

export function describeWeather(code: number): string {
  if (code === 0) return 'Sunny';
  if (code === 1 || code === 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Fog';
  if ([51, 53, 55, 56, 57].includes(code)) return 'Drizzle';
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return 'Rain';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'Snow';
  if ([95, 96, 99].includes(code)) return 'Storms';
  return 'Mixed';
}

export function headingLabel(bearingDeg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = normalizeDegrees(bearingDeg);
  return dirs[Math.round(normalized / 45) % 8];
}

export function bearingBetweenCoords(a: Coordinate, b: Coordinate): number {
  return bearingDegrees([a.lon, a.lat], [b.lon, b.lat]);
}

export function projectCoordinate(origin: Coordinate, bearingDeg: number, distanceMiles: number): Coordinate {
  const earthRadiusMeters = 6_371_000;
  const angularDist = (distanceMiles * METERS_PER_MILE) / earthRadiusMeters;
  const brng = toRadians(bearingDeg);
  const lat1 = toRadians(origin.lat);
  const lon1 = toRadians(origin.lon);

  const sinLat2 = Math.sin(lat1) * Math.cos(angularDist) + Math.cos(lat1) * Math.sin(angularDist) * Math.cos(brng);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(angularDist) * Math.cos(lat1),
      Math.cos(angularDist) - Math.sin(lat1) * Math.sin(lat2),
    );

  return {
    lat: (lat2 * 180) / Math.PI,
    lon: (((lon2 * 180) / Math.PI + 540) % 360) - 180,
  };
}

function bearingDegrees(a: [number, number], b: [number, number]): number {
  const lat1 = toRadians(a[1]);
  const lat2 = toRadians(b[1]);
  const deltaLon = toRadians(b[0] - a[0]);
  const y = Math.sin(deltaLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon);

  return normalizeDegrees((Math.atan2(y, x) * 180) / Math.PI);
}

function coordinateAtDistance(
  coordinates: [number, number][],
  segmentLengths: number[],
  targetDistance: number,
): [number, number] {
  let distanceSoFar = 0;

  for (let index = 0; index < segmentLengths.length; index += 1) {
    const segmentLength = segmentLengths[index];
    if (distanceSoFar + segmentLength >= targetDistance) {
      const ratio = segmentLength === 0 ? 0 : (targetDistance - distanceSoFar) / segmentLength;
      const start = coordinates[index];
      const end = coordinates[index + 1];
      return [start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio];
    }

    distanceSoFar += segmentLength;
  }

  return coordinates[coordinates.length - 1];
}

export function distanceMetersCoords(a: Coordinate, b: Coordinate): number {
  return distanceMeters([a.lon, a.lat], [b.lon, b.lat]);
}

function distanceMeters(a: [number, number], b: [number, number]): number {
  const radius = 6_371_000;
  const lat1 = toRadians(a[1]);
  const lat2 = toRadians(b[1]);
  const deltaLat = toRadians(b[1] - a[1]);
  const deltaLon = toRadians(b[0] - a[0]);
  const h = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;

  return 2 * radius * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}

function solarPosition(lat: number, lon: number, date: Date): { azimuth: number; elevation: number } {
  const dayOfYear = Math.floor(
    (Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - Date.UTC(date.getUTCFullYear(), 0, 0)) /
      86_400_000,
  );
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (minutes / 60 - 12) / 24);
  const equationOfTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const declination =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const trueSolarTime = modulo(minutes + equationOfTime + 4 * lon, 1440);
  const hourAngle = toRadians(trueSolarTime / 4 - 180);
  const latitude = toRadians(lat);
  const cosZenith = Math.max(
    -1,
    Math.min(1, Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle)),
  );
  const zenith = Math.acos(cosZenith);
  const azimuth = normalizeDegrees(
    (Math.atan2(
      Math.sin(hourAngle),
      Math.cos(hourAngle) * Math.sin(latitude) - Math.tan(declination) * Math.cos(latitude),
    ) *
      180) /
      Math.PI +
      180,
  );

  return { azimuth, elevation: 90 - (zenith * 180) / Math.PI };
}

function relativeSunDirection(relativeAngle: number): SunDirection {
  const absolute = Math.abs(relativeAngle);
  if (absolute <= 45) return 'Ahead';
  if (absolute >= 135) return 'Behind';
  return relativeAngle < 0 ? 'Driver side' : 'Passenger side';
}

function relativeWindDirection(relativeAngle: number): WindRelation {
  const absolute = Math.abs(relativeAngle);
  if (absolute <= 45) return 'Headwind';
  if (absolute >= 135) return 'Tailwind';
  return relativeAngle < 0 ? 'Driver-side crosswind' : 'Passenger-side crosswind';
}

function computeGlareRisk(relativeAngle: number, sunElevation: number, sunExposure: number): number {
  if (sunElevation <= 0 || sunExposure <= 0) return 0;

  const forwardAngle = Math.abs(relativeAngle);
  const facingSunFactor = forwardAngle > 60 ? 0 : (60 - forwardAngle) / 60;
  const lowSunFactor = sunElevation <= 10 ? 1 : Math.max(0, (35 - sunElevation) / 25);
  const exposureFactor = Math.min(1, sunExposure / 800);

  return Math.round(100 * facingSunFactor * lowSunFactor * exposureFactor);
}

function signedAngleDifference(a: number, b: number): number {
  return modulo(a - b + 180, 360) - 180;
}

function normalizeDegrees(value: number): number {
  return modulo(value, 360);
}

function modulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

function temperatureRange(
  forecast: RawHourlySeries,
  start: Date,
  end: Date,
  fallbackIndex: number,
): [number, number] {
  const times = forecast.timeUtcMs;
  if (times.length === 0) {
    const fallback = forecast.temperatureF[fallbackIndex] ?? 0;
    return [fallback, fallback];
  }

  const startTime = Math.min(start.getTime(), end.getTime());
  const endTime = Math.max(start.getTime(), end.getTime());

  // Binary search for first index >= startTime
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] < startTime) lo = mid + 1;
    else hi = mid;
  }

  let minTemp = Number.POSITIVE_INFINITY;
  let maxTemp = Number.NEGATIVE_INFINITY;
  let count = 0;
  for (let i = lo; i < times.length && times[i] <= endTime; i += 1) {
    const t = forecast.temperatureF[i];
    if (t < minTemp) minTemp = t;
    if (t > maxTemp) maxTemp = t;
    count += 1;
  }

  if (count === 0) {
    const fallback = forecast.temperatureF[fallbackIndex] ?? 0;
    return [fallback, fallback];
  }
  return [minTemp, maxTemp];
}

function closestUtcIndex(timesMs: number[], targetMs: number): number {
  const n = timesMs.length;
  if (n <= 1) return 0;
  if (targetMs <= timesMs[0]) return 0;
  if (targetMs >= timesMs[n - 1]) return n - 1;

  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (timesMs[mid] < targetMs) lo = mid + 1;
    else hi = mid;
  }

  if (lo === 0) return 0;
  const prev = lo - 1;
  return Math.abs(timesMs[prev] - targetMs) <= Math.abs(timesMs[lo] - targetMs) ? prev : lo;
}
