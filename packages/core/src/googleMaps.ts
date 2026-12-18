import type { Coordinate, RouteWeather } from './types';

export type ParsedGoogleMapsTrip = {
  from?: string;
  to?: string;
  waypoints: string[];
  rawUrl: string;
};

function toQueryString(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

function parseQueryString(search: string): Record<string, string> {
  const result: Record<string, string> = {};
  const trimmed = search.startsWith('?') ? search.slice(1) : search;
  if (!trimmed) return result;
  for (const part of trimmed.split('&')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) continue;
    const key = decodeSafe(part.slice(0, eqIndex));
    const value = decodeSafe(part.slice(eqIndex + 1));
    if (key) result[key] = value;
  }
  return result;
}

/**
 * Builds a cross-platform Google Maps URL that launches directions or turn-by-turn navigation,
 * pinning up to 3 evenly spaced interior waypoints from the OSRM geometry so Google Maps
 * sticks to the same highway corridor.
 */
export function buildGoogleMapsNavUrl(
  route: Pick<RouteWeather, 'fromCoord' | 'toCoord' | 'geometry'>,
  options?: { startNavigation?: boolean; pinRouteCorridor?: boolean },
): string {
  const startNavigation = options?.startNavigation ?? true;
  const pinRouteCorridor = options?.pinRouteCorridor ?? true;

  const params: Record<string, string> = {
    api: '1',
    origin: formatCoord(route.fromCoord),
    destination: formatCoord(route.toCoord),
    travelmode: 'driving',
  };

  if (startNavigation) {
    params.dir_action = 'navigate';
  }

  if (pinRouteCorridor && route.geometry.length >= 12) {
    const pinRatios = [0.25, 0.5, 0.75];
    const pins = pinRatios
      .map((ratio) => route.geometry[Math.floor((route.geometry.length - 1) * ratio)])
      .filter((coord): coord is Coordinate => Boolean(coord))
      .map(formatCoord);

    if (pins.length > 0) {
      params.waypoints = pins.join('|');
    }
  }

  return `https://www.google.com/maps/dir/?${toQueryString(params)}`;
}

/**
 * Extracts a URL from shared text (Google Maps shares text like "Route from A to B https://maps.app.goo.gl/...").
 */
export function extractUrlFromSharedText(input: string): string | null {
  const match = input.match(/https?:\/\/[^\s]+/i);
  return match ? match[0].replace(/[),.;]+$/, '') : null;
}

/**
 * Resolves shortened Google Maps share links (maps.app.goo.gl / goo.gl/maps) by following HTTP redirects.
 * Works natively in React Native (no browser CORS limits) and also parses already-expanded URLs on web.
 */
export async function resolveGoogleMapsShareUrl(sharedTextOrUrl: string): Promise<ParsedGoogleMapsTrip | null> {
  const extracted = extractUrlFromSharedText(sharedTextOrUrl) ?? sharedTextOrUrl.trim();
  if (!extracted) return null;

  const direct = parseGoogleMapsUrl(extracted);
  if (direct && (direct.from || direct.to)) {
    return direct;
  }

  if (/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(extracted)) {
    try {
      const response = await fetch(extracted, { method: 'GET', redirect: 'follow' });
      const finalUrl = response.url || extracted;
      const parsedFinal = parseGoogleMapsUrl(finalUrl);
      if (parsedFinal && (parsedFinal.from || parsedFinal.to)) {
        return parsedFinal;
      }

      const html = await response.text();
      const canonicalMatch = html.match(/https:\/\/www\.google\.com\/maps\/dir\/[^"'<\s]+/i);
      if (canonicalMatch) {
        return parseGoogleMapsUrl(canonicalMatch[0]);
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Parses standard Google Maps directions or place URLs into origin, destination, and waypoints.
 */
export function parseGoogleMapsUrl(rawUrl: string): ParsedGoogleMapsTrip | null {
  const urlMatch = rawUrl.match(/^https?:\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/i);
  if (!urlMatch) return null;

  const host = urlMatch[1].toLowerCase();
  const pathname = urlMatch[2] ?? '';
  const search = urlMatch[3] ?? '';

  if (!host.includes('google.') && !host.includes('maps.app.goo.gl') && !host.includes('goo.gl')) {
    return null;
  }

  const query = parseQueryString(search);

  // Pattern 1: Official Maps URLs API (?api=1&origin=...&destination=...&waypoints=...)
  const originParam = query.origin ?? query.saddr;
  const destParam = query.destination ?? query.daddr;
  if (originParam || destParam) {
    const waypointsRaw = query.waypoints;
    const waypoints = waypointsRaw
      ? waypointsRaw
          .split('|')
          .map(cleanSegment)
          .filter(Boolean)
      : [];
    return {
      from: originParam ? cleanSegment(originParam) : undefined,
      to: destParam ? cleanSegment(destParam) : undefined,
      waypoints,
      rawUrl,
    };
  }

  // Pattern 2: Expanded web / share path (/maps/dir/Origin/Waypoint/Destination/@lat,lon,zoom)
  const dirMatch = pathname.match(/\/maps\/dir\/(.+)/i);
  if (dirMatch) {
    const rawSegments = dirMatch[1]
      .split('/')
      .map((s) => cleanSegment(s))
      .filter((s) => s.length > 0 && !s.startsWith('@') && !s.startsWith('data='));

    if (rawSegments.length >= 2) {
      const from = rawSegments[0];
      const to = rawSegments[rawSegments.length - 1];
      const waypoints = rawSegments.slice(1, -1);
      return { from, to, waypoints, rawUrl };
    }
    if (rawSegments.length === 1) {
      return { to: rawSegments[0], waypoints: [], rawUrl };
    }
  }

  // Pattern 3: Shared single place (/maps/place/Name/@lat,lon) -> set as destination
  const placeMatch = pathname.match(/\/maps\/place\/([^/]+)/i);
  if (placeMatch) {
    const placeName = cleanSegment(placeMatch[1]);
    if (placeName) {
      return { to: placeName, waypoints: [], rawUrl };
    }
  }

  // Pattern 4: Query param ?q=...
  const qParam = query.q ?? query.query;
  if (qParam) {
    return { to: cleanSegment(qParam), waypoints: [], rawUrl };
  }

  return null;
}

function decodeSafe(segment: string): string {
  try {
    return decodeURIComponent(segment.replace(/\+/g, ' '));
  } catch {
    return segment.replace(/\+/g, ' ');
  }
}

function cleanSegment(segment: string): string {
  return decodeSafe(segment).trim();
}

function formatCoord(coord: Coordinate): string {
  return `${coord.lat.toFixed(5)},${coord.lon.toFixed(5)}`;
}
