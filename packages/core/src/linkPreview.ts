import {
  formatDayTime,
  formatDistance,
  formatDuration,
  formatSpeed,
  formatTemp,
  isValidTimeZone,
} from './format';
import type { RouteWeather, TripCallout, UnitSystem } from './types';
import { parseCoordinateQuery, scoreRoutePoints } from './weather';

export type LinkPreviewMeta = {
  pageTitle: string;
  ogTitle: string;
  description: string;
};

const MAX_PLACE_LENGTH = 32;

/**
 * Produces a concise, privacy-safe place name for link previews & page titles.
 * Strips parenthesized GPS coordinates (e.g. "Current location (39.7392, -104.9903)")
 * and replaces bare coordinate pairs with a generic fallback label.
 */
export function formatPreviewPlace(raw: string, fallback: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (!collapsed) return fallback;

  // Strip trailing parenthesized coordinates such as "Current location (39.7392, -104.9903)"
  const parenIndex = collapsed.indexOf('(');
  if (parenIndex !== -1) {
    const inside = collapsed.slice(parenIndex);
    if (parseCoordinateQuery(inside)) {
      const prefix = collapsed.slice(0, parenIndex).trim();
      return truncatePlace(prefix || fallback);
    }
  }

  // Avoid exposing bare latitude/longitude coordinates in shared previews
  if (parseCoordinateQuery(collapsed)) {
    return fallback;
  }

  const parts = collapsed
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0) return fallback;

  // Keep concise "City, ST" inputs (e.g. "Portland, OR"), shorten verbose "City, State, Country" to "City"
  if (parts.length === 2 && /^[A-Z]{2,3}$/.test(parts[1])) {
    return truncatePlace(`${parts[0]}, ${parts[1]}`);
  }

  return truncatePlace(parts[0]);
}

function truncatePlace(value: string): string {
  if (value.length <= MAX_PLACE_LENGTH) return value;
  return `${value.slice(0, MAX_PLACE_LENGTH - 1).trimEnd()}…`;
}

export function buildFallbackLinkPreview(from: string, to: string): LinkPreviewMeta {
  const fromShort = formatPreviewPlace(from, 'Start');
  const toShort = formatPreviewPlace(to, 'Destination');
  const heading = `${fromShort} → ${toShort}`;

  return {
    pageTitle: `${heading} — Trip Weather`,
    ogTitle: `${heading} — Trip Weather`,
    description: `Drive-time weather forecast from ${fromShort} to ${toShort} — temperature, rain, snow, wind, and sun glare timed to each mile.`,
  };
}

export type RouteLinkPreviewOptions = {
  units?: UnitSystem;
  hasExplicitDeparture?: boolean;
  timeZone?: string;
};

export function buildRouteLinkPreview(
  route: RouteWeather,
  options: RouteLinkPreviewOptions = {},
): LinkPreviewMeta {
  const units = options.units ?? 'imperial';
  const fromShort = formatPreviewPlace(route.fromLabel, 'Start');
  const toShort = formatPreviewPlace(route.toLabel, 'Destination');
  const heading = `${fromShort} → ${toShort}`;
  const distance = formatDistance(route.totalMiles, units);
  const duration = formatDuration(route.totalMinutes);

  const summary = scoreRoutePoints(route.points);
  const parts: string[] = [];

  const candidateTz = options.timeZone ?? route.base.originTimeZone;
  const effectiveTz = candidateTz && isValidTimeZone(candidateTz) ? candidateTz : undefined;
  if (options.hasExplicitDeparture && effectiveTz) {
    parts.push(`Departs ${formatDayTime(route.departAt, effectiveTz, true)}`);
  }

  if (route.points.length > 0) {
    const tempText =
      summary.minTemp === summary.maxTemp
        ? formatTemp(summary.minTemp, units)
        : `${formatTemp(summary.minTemp, units, false)}–${formatTemp(summary.maxTemp, units)}`;
    parts.push(tempText);
  }

  // Exclude departure-shift ("leaving later") recommendations from link previews
  const weatherCallouts = route.callouts.filter(
    (callout): callout is TripCallout => callout.kind !== 'timing',
  );
  const primaryHazard = weatherCallouts.find((callout) => callout.kind !== 'summary');

  if (primaryHazard) {
    if (primaryHazard.kind === 'rain' && summary.peakPrecip > 0) {
      parts.push(`${primaryHazard.title} (${summary.peakPrecip}% chance)`);
    } else {
      parts.push(primaryHazard.title);
    }

    if (primaryHazard.kind !== 'rain' && summary.peakPrecip >= 25) {
      parts.push(`Up to ${summary.peakPrecip}% precip`);
    } else if (primaryHazard.kind !== 'wind' && summary.peakWind >= 20) {
      parts.push(`Gusts ${formatSpeed(summary.peakWind, units)}`);
    } else if (primaryHazard.kind === 'wind' && summary.peakWind > 0) {
      parts.push(`Gusts ${formatSpeed(summary.peakWind, units)}`);
    }
  } else if (route.points.length > 0) {
    parts.push(`Mostly ${route.points[0].weatherLabel.toLowerCase()}`);
    if (summary.peakWind >= 20) {
      parts.push(`Gusts ${formatSpeed(summary.peakWind, units)}`);
    }
  }

  parts.push(`Score ${summary.score}/100`);

  return {
    pageTitle: `${heading} — Trip Weather`,
    ogTitle: `${heading} · ${distance} (${duration})`,
    description: parts.join(' · '),
  };
}
