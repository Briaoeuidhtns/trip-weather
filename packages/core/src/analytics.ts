import {
  formatDistance,
  formatHourShort,
  formatShortDate,
  formatShortDay,
  formatSpeed,
  formatTime,
  toCelsius,
} from './format';
import type {
  CachedRouteBase,
  Coordinate,
  MapLayer,
  UnitSystem,
  WeatherKind,
  WeatherPoint,
} from './types';
import {
  buildPointsForDeparture,
  colorForMapLayer,
  distanceMetersCoords,
  FORECAST_BOUNDARY_TOLERANCE_MS,
  mergeWeather,
  scoreRoutePoints,
  type RouteScoreSummary,
} from './weather';

export type ScoreTier = 'great' | 'good' | 'fair' | 'poor';

export function getScoreTier(score: number): ScoreTier {
  if (score >= 85) return 'great';
  if (score >= 70) return 'good';
  if (score >= 55) return 'fair';
  return 'poor';
}

export type MapLayerLegend = {
  layer: MapLayer;
  title: string;
  stops: Array<{ color: string; label: string }>;
};

export function getMapLayerLegend(layer: MapLayer, units: UnitSystem): MapLayerLegend {
  if (layer === 'precip') {
    return {
      layer,
      title: 'Rain / Precip chance',
      stops: [
        { color: '#10B981', label: 'Dry' },
        { color: '#7DD3FC', label: '15%+' },
        { color: '#38BDF8', label: '35%+' },
        { color: '#2563EB', label: '65%+' },
      ],
    };
  }
  if (layer === 'glare') {
    return {
      layer,
      title: 'Forward windshield glare',
      stops: [
        { color: '#64748B', label: 'Low' },
        { color: '#FCD34D', label: '15%+' },
        { color: '#F59E0B', label: '35%+' },
        { color: '#EF4444', label: '65%+' },
      ],
    };
  }
  if (layer === 'wind') {
    return {
      layer,
      title: 'Wind gusts',
      stops: [
        { color: '#14B8A6', label: units === 'metric' ? '<19 km/h' : '<12 mph' },
        { color: '#38BDF8', label: units === 'metric' ? '19+' : '12+' },
        { color: '#EC4899', label: units === 'metric' ? '35+' : '22+' },
        { color: '#9333EA', label: units === 'metric' ? '56+ km/h' : '35+ mph' },
      ],
    };
  }
  return {
    layer: 'temp',
    title: 'Temperature',
    stops: [
      { color: '#3B82F6', label: units === 'metric' ? '≤0°C' : '≤32°F' },
      { color: '#0EA5E9', label: units === 'metric' ? '10°C' : '50°F' },
      { color: '#10B981', label: units === 'metric' ? '20°C' : '68°F' },
      { color: '#F59E0B', label: units === 'metric' ? '28°C' : '82°F' },
      { color: '#EF4444', label: units === 'metric' ? '29°+' : '83°+' },
    ],
  };
}

export type DepartureFilters = {
  avoidFreeze: boolean;
  daylightOnly: boolean;
  lowGlare: boolean;
};

export const DEFAULT_DEPARTURE_FILTERS: DepartureFilters = {
  avoidFreeze: false,
  daylightOnly: false,
  lowGlare: false,
};

export type ScoreFactorRow = {
  key: 'rain' | 'glare' | 'wind' | 'freeze';
  label: string;
  severityPct: number;
  valueLabel: string;
  color: string;
};

export type DepartureMatrixSlot = {
  id: string;
  dayIndex: number;
  hour: number;
  timeLabel: string;
  departAt: Date;
  arriveAt: Date;
  available: boolean;
  score: number;
  tier: ScoreTier;
  summary: RouteScoreSummary | null;
  dominantKind: WeatherKind;
  isBest: boolean;
};

export type DepartureMatrixDay = {
  dayIndex: number;
  dayLabel: string;
  dateLabel: string;
  bestScore: number | null;
  bestSlotId: string | null;
  slots: DepartureMatrixSlot[];
};

export type DepartureMatrix = {
  hours: readonly number[];
  days: DepartureMatrixDay[];
  bestSlot: DepartureMatrixSlot | null;
};

export type FilteredDepartureMatrixSlot = DepartureMatrixSlot & {
  matchesFilters: boolean;
};

export type FilteredDepartureMatrixDay = Omit<DepartureMatrixDay, 'slots'> & {
  slots: FilteredDepartureMatrixSlot[];
  matchingCount: number;
};

export type FilteredDepartureMatrix = {
  hours: readonly number[];
  days: FilteredDepartureMatrixDay[];
  bestSlot: FilteredDepartureMatrixSlot | null;
  matchingCount: number;
  hasActiveFilters: boolean;
};

const MATRIX_HOURS = [6, 8, 10, 12, 14, 16, 18, 20] as const;

export function buildScoreFactors(summary: RouteScoreSummary, units: UnitSystem): ScoreFactorRow[] {
  const rainSeverity = Math.min(
    100,
    Math.round(Math.max(summary.peakPrecip, summary.thunderstormCount > 0 ? 60 + summary.thunderstormCount * 15 : 0)),
  );
  const rainLabel =
    summary.thunderstormCount > 0
      ? `${summary.peakPrecip}% · ${summary.thunderstormCount} storm${summary.thunderstormCount === 1 ? '' : 's'}`
      : `${summary.peakPrecip}% peak`;

  return [
    {
      key: 'rain',
      label: 'Rain & storms',
      severityPct: rainSeverity,
      valueLabel: rainLabel,
      color: '#0284C7',
    },
    {
      key: 'glare',
      label: 'Forward glare',
      severityPct: Math.min(100, Math.round(summary.peakGlare)),
      valueLabel: `${summary.peakGlare}% peak`,
      color: '#F59E0B',
    },
    {
      key: 'wind',
      label: 'Wind gusts',
      severityPct: Math.min(100, Math.round((summary.peakWind / 45) * 100)),
      valueLabel: formatSpeed(summary.peakWind, units),
      color: '#8B5CF6',
    },
    {
      key: 'freeze',
      label: 'Freeze & snow',
      severityPct: Math.min(100, summary.freezeOrSnowCount * 28),
      valueLabel:
        summary.freezeOrSnowCount > 0
          ? `${summary.freezeOrSnowCount} stretch${summary.freezeOrSnowCount === 1 ? '' : 'es'}`
          : 'Clear',
      color: '#EF4444',
    },
  ];
}

export function buildDepartureMatrix(
  base: CachedRouteBase,
  now: Date = new Date(),
): DepartureMatrix {
  // Allow only 1-minute tolerance for the current minute so past departures are excluded
  const minAllowedMs = now.getTime() - 60_000;
  const times = base.forecasts[0]?.timeUtcMs;
  const maxForecastMs = times && times.length > 0 ? times[times.length - 1] : Number.POSITIVE_INFINITY;
  const maxDepartMs = maxForecastMs - base.totalMinutes * 60_000;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days: DepartureMatrixDay[] = [];
  let bestSlot: DepartureMatrixSlot | null = null;

  for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
    const dayDate = new Date(startOfToday);
    dayDate.setDate(startOfToday.getDate() + dayIndex);

    const slots: DepartureMatrixSlot[] = [];
    let dayBest: DepartureMatrixSlot | null = null;

    for (const hour of MATRIX_HOURS) {
      const departAt = new Date(dayDate);
      departAt.setHours(hour, 0, 0, 0);
      const departMs = departAt.getTime();
      const arriveAt = new Date(departMs + base.totalMinutes * 60_000);
      const id = `${dayIndex}-${hour}`;
      const available = departMs >= minAllowedMs && departMs <= maxDepartMs;

      if (!available) {
        slots.push({
          id,
          dayIndex,
          hour,
          timeLabel: formatHourShort(departAt),
          departAt,
          arriveAt,
          available: false,
          score: 0,
          tier: 'poor',
          summary: null,
          dominantKind: 'clear',
          isBest: false,
        });
        continue;
      }

      const points = buildPointsForDeparture(base, departAt);
      const summary = scoreRoutePoints(points);
      const slot: DepartureMatrixSlot = {
        id,
        dayIndex,
        hour,
        timeLabel: formatHourShort(departAt),
        departAt,
        arriveAt,
        available: true,
        score: summary.score,
        tier: getScoreTier(summary.score),
        summary,
        dominantKind: summary.dominantKind,
        isBest: false,
      };
      slots.push(slot);

      if (!dayBest || slot.score > dayBest.score) {
        dayBest = slot;
      }
      if (!bestSlot || slot.score > bestSlot.score) {
        bestSlot = slot;
      }
    }

    if (slots.some((s) => s.available)) {
      days.push({
        dayIndex,
        dayLabel: formatShortDay(dayDate, now),
        dateLabel: formatShortDate(dayDate),
        bestScore: dayBest?.score ?? null,
        bestSlotId: dayBest?.id ?? null,
        slots,
      });
    }
  }

  if (bestSlot) {
    bestSlot.isBest = true;
  }

  return {
    hours: MATRIX_HOURS,
    days,
    bestSlot,
  };
}

export function matchesDepartureFilters(slot: DepartureMatrixSlot, filters: DepartureFilters): boolean {
  if (!slot.available || !slot.summary) return false;
  if (filters.avoidFreeze && slot.summary.freezeOrSnowCount > 0) return false;
  if (filters.daylightOnly && slot.summary.hasNightDriving) return false;
  if (filters.lowGlare && slot.summary.peakGlare >= 50) return false;
  return true;
}

export function applyDepartureFilters(
  matrix: DepartureMatrix,
  filters: DepartureFilters,
): FilteredDepartureMatrix {
  const hasActiveFilters = Boolean(filters.avoidFreeze || filters.daylightOnly || filters.lowGlare);
  let bestSlot: FilteredDepartureMatrixSlot | null = null;
  let matchingCount = 0;

  const days: FilteredDepartureMatrixDay[] = matrix.days.map((day) => {
    let dayBest: FilteredDepartureMatrixSlot | null = null;
    let dayMatches = 0;

    const slots: FilteredDepartureMatrixSlot[] = day.slots.map((slot) => {
      const matches = matchesDepartureFilters(slot, filters);
      const filteredSlot: FilteredDepartureMatrixSlot = {
        ...slot,
        isBest: false,
        matchesFilters: matches,
      };
      if (matches) {
        dayMatches += 1;
        matchingCount += 1;
        if (!dayBest || filteredSlot.score > dayBest.score) {
          dayBest = filteredSlot;
        }
        if (!bestSlot || filteredSlot.score > bestSlot.score) {
          bestSlot = filteredSlot;
        }
      }
      return filteredSlot;
    });

    return {
      dayIndex: day.dayIndex,
      dayLabel: day.dayLabel,
      dateLabel: day.dateLabel,
      bestScore: dayBest ? (dayBest as FilteredDepartureMatrixSlot).score : null,
      bestSlotId: dayBest ? (dayBest as FilteredDepartureMatrixSlot).id : null,
      matchingCount: dayMatches,
      slots,
    };
  });

  if (bestSlot) {
    (bestSlot as FilteredDepartureMatrixSlot).isBest = true;
  }

  return {
    hours: matrix.hours,
    days,
    bestSlot,
    matchingCount,
    hasActiveFilters,
  };
}

export function resolveDepartureSelection(
  matrix: FilteredDepartureMatrix,
  selectedDayIndex: number,
  selectedSlotId: string | null,
): {
  activeDay: FilteredDepartureMatrixDay | null;
  selectedSlot: FilteredDepartureMatrixSlot | null;
} {
  if (matrix.days.length === 0) {
    return { activeDay: null, selectedSlot: null };
  }

  let selectedSlot: FilteredDepartureMatrixSlot | null = null;
  if (selectedSlotId) {
    for (const day of matrix.days) {
      const found = day.slots.find((s) => s.id === selectedSlotId && s.available && s.matchesFilters);
      if (found) {
        selectedSlot = found;
        break;
      }
    }
  }

  if (!selectedSlot) {
    selectedSlot = matrix.bestSlot;
  }

  const activeDay =
    matrix.days.find((d) => d.dayIndex === selectedDayIndex) ??
    (selectedSlot ? matrix.days.find((d) => d.dayIndex === selectedSlot.dayIndex) ?? null : null) ??
    matrix.days[0];

  return { activeDay, selectedSlot };
}

export type StopHourlySample = {
  offsetHours: number;
  time: Date;
  isEta: boolean;
  point: WeatherPoint;
};

export function buildStopHourlyWindow(
  base: CachedRouteBase,
  stopIndex: number,
  centerEta: Date,
  radiusHours = 6,
): StopHourlySample[] {
  const sample = base.samplePoints[stopIndex];
  const forecast = base.forecasts[stopIndex];
  if (!sample || !forecast || forecast.timeUtcMs.length === 0) return [];

  const minMs = forecast.timeUtcMs[0];
  const maxMs = forecast.timeUtcMs[forecast.timeUtcMs.length - 1];
  const items: StopHourlySample[] = [];

  for (let offsetHours = -radiusHours; offsetHours <= radiusHours; offsetHours += 1) {
    const time = new Date(centerEta.getTime() + offsetHours * 3_600_000);
    const ms = time.getTime();
    if (ms < minMs - FORECAST_BOUNDARY_TOLERANCE_MS || ms > maxMs + FORECAST_BOUNDARY_TOLERANCE_MS) {
      continue;
    }
    const point = mergeWeather({ ...sample, eta: time }, forecast, time);
    items.push({
      offsetHours,
      time,
      isEta: offsetHours === 0,
      point,
    });
  }

  return items;
}

export function parseChartTooltipIndex(
  activeTooltipIndex: number | string | null | undefined,
  pointCount?: number,
): number | null {
  if (activeTooltipIndex === null || activeTooltipIndex === undefined) return null;
  let parsed: number;
  if (typeof activeTooltipIndex === 'number') {
    parsed = activeTooltipIndex;
  } else if (typeof activeTooltipIndex === 'string') {
    const trimmed = activeTooltipIndex.trim();
    if (!trimmed) return null;
    parsed = Number(trimmed);
  } else {
    return null;
  }
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  if (typeof pointCount === 'number' && parsed >= pointCount) return null;
  return parsed;
}

export type ColoredRouteSegment = {
  color: string;
  pointIndex: number;
  coords: Coordinate[];
};

/**
 * Splits a route polyline into contiguous geographically-aligned colored segments
 * by matching each edge's cumulative Haversine distance against weather sample distances.
 */
export function buildColoredRouteSegments(
  geometry: Coordinate[],
  points: WeatherPoint[],
  layer: MapLayer,
): ColoredRouteSegment[] {
  const coords = geometry.length >= 2 ? geometry : points;
  if (coords.length < 2 || points.length === 0) return [];

  const cumDist: number[] = [0];
  for (let i = 1; i < coords.length; i += 1) {
    cumDist.push(cumDist[i - 1] + distanceMetersCoords(coords[i - 1], coords[i]));
  }
  const totalGeoDist = cumDist[cumDist.length - 1];
  const totalPointMiles = points[points.length - 1]?.distanceMiles ?? 0;

  const segments: ColoredRouteSegment[] = [];

  for (let i = 0; i < coords.length - 1; i += 1) {
    const ratio =
      totalGeoDist > 0
        ? ((cumDist[i] + cumDist[i + 1]) * 0.5) / totalGeoDist
        : i / Math.max(1, coords.length - 1);

    let bestPointIdx = 0;
    if (totalPointMiles > 0) {
      const targetMiles = ratio * totalPointMiles;
      let bestDelta = Number.POSITIVE_INFINITY;
      for (let pIdx = 0; pIdx < points.length; pIdx += 1) {
        const delta = Math.abs(points[pIdx].distanceMiles - targetMiles);
        if (delta < bestDelta) {
          bestDelta = delta;
          bestPointIdx = pIdx;
        }
      }
    } else {
      bestPointIdx = Math.min(points.length - 1, Math.round(ratio * (points.length - 1)));
    }

    const color = colorForMapLayer(points[bestPointIdx], layer);
    const prev = segments[segments.length - 1];
    if (prev && prev.color === color) {
      prev.coords.push(coords[i + 1]);
    } else {
      segments.push({
        color,
        pointIndex: bestPointIdx,
        coords: [coords[i], coords[i + 1]],
      });
    }
  }

  return segments;
}

export type ChartPointRow = {
  index: number;
  label: string;
  etaLabel: string;
  distLabel: string;
  temp: number;
  feels: number;
  elevation: number;
  precip: number;
  cloud: number;
  snow: number;
  sun: number;
  glare: number;
  wind: number;
  gusts: number;
  crosswind: number;
};

export function buildChartPointRows(points: WeatherPoint[], units: UnitSystem): ChartPointRow[] {
  return points.map((p, index) => ({
    index,
    label: p.label,
    etaLabel: formatTime(p.eta),
    distLabel: formatDistance(p.distanceMiles, units),
    temp: Math.round(units === 'metric' ? toCelsius(p.temperature) : p.temperature),
    feels: Math.round(units === 'metric' ? toCelsius(p.apparentTemperature) : p.apparentTemperature),
    elevation: Math.round(units === 'metric' ? p.elevationFeet * 0.3048 : p.elevationFeet),
    precip: p.precipitationProbability,
    cloud: p.cloudCover,
    snow: Number((units === 'metric' ? p.snowfall * 2.54 : p.snowfall).toFixed(2)),
    sun: Math.round(p.sunExposure),
    glare: p.glareRisk,
    wind: Math.round(units === 'metric' ? p.windSpeed * 1.60934 : p.windSpeed),
    gusts: Math.round(units === 'metric' ? p.windGusts * 1.60934 : p.windGusts),
    crosswind: Math.round(units === 'metric' ? p.crosswindSpeed * 1.60934 : p.crosswindSpeed),
  }));
}

export type StopHazardBadge = {
  label: string;
  tone: 'alert' | 'caution' | 'info' | 'good';
};

export function getStopHazardBadge(point: WeatherPoint, units: UnitSystem): StopHazardBadge {
  if (point.weatherKind === 'storm') return { label: 'Storm', tone: 'alert' };
  if (point.freezingRisk || point.weatherKind === 'snow') {
    return { label: point.weatherKind === 'snow' ? 'Snow' : 'Freeze', tone: 'alert' };
  }
  if (point.precipitationProbability >= 50) {
    return { label: `${point.precipitationProbability}% rain`, tone: 'caution' };
  }
  if (point.crosswindSpeed >= 24) {
    return { label: `${formatSpeed(point.windGusts, units)} wind`, tone: 'caution' };
  }
  if (point.glareRisk >= 55) {
    return { label: `${point.glareRisk}% glare`, tone: 'caution' };
  }
  if (point.weatherKind === 'fog' || point.visibilityMeters < 3200) {
    return { label: 'Low vis', tone: 'caution' };
  }
  if (point.precipitationProbability >= 25) {
    return { label: `${point.precipitationProbability}% rain`, tone: 'info' };
  }
  return { label: 'Smooth', tone: 'good' };
}
