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
  MapLayer,
  UnitSystem,
  WeatherKind,
  WeatherPoint,
} from './types';
import {
  buildPointsForDeparture,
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
  offsetHours: number;
  available: boolean;
  score: number;
  tier: ScoreTier;
  summary: RouteScoreSummary | null;
  factors: ScoreFactorRow[];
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

const MATRIX_HOURS = [6, 8, 10, 12, 14, 16, 18, 20] as const;

export function buildScoreFactors(summary: RouteScoreSummary, units: UnitSystem): ScoreFactorRow[] {
  return [
    {
      key: 'rain',
      label: 'Rain & storms',
      severityPct: Math.min(100, Math.round(summary.peakPrecip)),
      valueLabel: `${summary.peakPrecip}% peak`,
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
      severityPct: Math.min(100, (summary.freezingCount + summary.stormCount) * 28),
      valueLabel:
        summary.freezingCount > 0 || summary.stormCount > 0
          ? `${summary.freezingCount + summary.stormCount} stretch${summary.freezingCount + summary.stormCount === 1 ? '' : 'es'}`
          : 'Clear',
      color: '#EF4444',
    },
  ];
}

export function buildDepartureMatrix(
  base: CachedRouteBase,
  anchorDepartAt: Date,
  units: UnitSystem,
  now: Date = new Date(),
): DepartureMatrix {
  const minAllowedMs = now.getTime() - 30 * 60_000;
  const maxForecastMs =
    base.forecasts[0]?.timeUtcMs[base.forecasts[0].timeUtcMs.length - 1] ?? Number.POSITIVE_INFINITY;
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
      const offsetHours = Math.round((departMs - anchorDepartAt.getTime()) / 3_600_000);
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
          offsetHours,
          available: false,
          score: 0,
          tier: 'poor',
          summary: null,
          factors: [],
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
        offsetHours,
        available: true,
        score: summary.score,
        tier: getScoreTier(summary.score),
        summary,
        factors: buildScoreFactors(summary, units),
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
  if (filters.avoidFreeze && (slot.summary.freezingCount > 0 || slot.summary.stormCount > 0)) return false;
  if (filters.daylightOnly && slot.summary.hasNightDriving) return false;
  if (filters.lowGlare && slot.summary.peakGlare >= 50) return false;
  return true;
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
    if (offsetHours !== 0 && (ms < minMs - 30 * 60_000 || ms > maxMs + 30 * 60_000)) {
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
