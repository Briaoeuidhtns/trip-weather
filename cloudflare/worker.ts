import {
  buildFallbackLinkPreview,
  buildRouteLinkPreview,
  buildRouteWeather,
  evaluateRouteAtDeparture,
  isValidTimeZone,
  parseDateTimeLocal,
  resolvePreviewDepartAt,
  validateTripSearch,
  type LinkPreviewMeta,
  type TripSearchParams,
} from '../packages/core/src/index';

type Env = {
  ASSETS: {
    fetch: (input: Request | URL | string) => Promise<Response>;
  };
};

type WorkerExecutionContext = {
  waitUntil: (promise: Promise<unknown>) => void;
};

type HtmlElement = {
  setAttribute: (name: string, value: string) => HtmlElement;
  setInnerContent: (content: string, options?: { html?: boolean }) => HtmlElement;
};

declare class HTMLRewriter {
  on(selector: string, handlers: { element?: (element: HtmlElement) => void }): HTMLRewriter;
  transform(response: Response): Response;
}

type WorkerCaches = {
  default: {
    match: (request: Request) => Promise<Response | undefined>;
    put: (request: Request, response: Response) => Promise<void>;
  };
};

const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/;
const MAX_PLACE_PARAM_LENGTH = 200;
const LIVE_PREVIEW_TIMEOUT_MS = 3500;
const PREVIEW_CACHE_TTL_SECONDS = 600;

const PREVIEW_BOT_UA =
  /bot|crawler|spider|preview|unfurl|facebookexternalhit|facebot|twitterbot|slackbot|discordbot|whatsapp|telegrambot|linkedinbot|applebot|embedly|iframely|linkpresentation|bluesky|cardyb|mastodon|matrix|synapse|curl|wget|undici|python-requests|go-http-client|google-read-aloud|metainspector|opengraph/i;

function protocolHeaders(extra?: Record<string, string>): Headers {
  return new Headers({
    'expo-protocol-version': '1',
    'expo-sfv-version': '0',
    'cache-control': 'no-cache, no-store, must-revalidate',
    ...extra,
  });
}

function isHtmlPageRoute(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/map' ||
    pathname === '/departures' ||
    pathname === '/charts' ||
    pathname === '/stops' ||
    pathname.startsWith('/stops/')
  );
}

/**
 * Normal browsers send `Sec-Fetch-Mode: navigate` on page loads; link unfurlers
 * (iMessage, Slack, Discord, WhatsApp, RCS/SMS, X, Telegram, curl, etc.) either
 * match a bot User-Agent or omit `Sec-Fetch-Mode: navigate`.
 */
export function shouldFetchLivePreview(request: Request): boolean {
  const ua = request.headers.get('user-agent') ?? '';
  if (PREVIEW_BOT_UA.test(ua)) return true;

  const fetchMode = (request.headers.get('sec-fetch-mode') ?? '').toLowerCase();
  if (fetchMode === 'navigate') return false;

  return true;
}

function buildPreviewCacheKey(origin: string, search: TripSearchParams): Request {
  const keyUrl = new URL('/__link-preview-cache', origin);
  if (search.from) keyUrl.searchParams.set('from', search.from.toLowerCase());
  if (search.to) keyUrl.searchParams.set('to', search.to.toLowerCase());
  if (search.departAt) keyUrl.searchParams.set('departAt', search.departAt);
  if (search.tz) keyUrl.searchParams.set('tz', search.tz);
  if (search.units) keyUrl.searchParams.set('units', search.units);
  if (search.previewAt) keyUrl.searchParams.set('previewAt', search.previewAt);
  if (search.offset) keyUrl.searchParams.set('offset', String(search.offset));
  return new Request(keyUrl.toString(), { method: 'GET' });
}

function getDefaultCache(): WorkerCaches['default'] | null {
  try {
    const cacheStorage = (globalThis as unknown as { caches?: WorkerCaches }).caches;
    return cacheStorage?.default ?? null;
  } catch {
    return null;
  }
}

async function resolveLiveLinkPreview(
  search: TripSearchParams & { from: string; to: string },
  signal: AbortSignal,
): Promise<LinkPreviewMeta> {
  const units = search.units ?? 'imperial';
  const hasExplicitDeparture = Boolean(search.departAt || search.previewAt || search.offset);

  const initialBaseDepart = search.departAt
    ? parseDateTimeLocal(search.departAt, search.tz ?? 'UTC')
    : new Date();
  const initialPreview = resolvePreviewDepartAt(
    initialBaseDepart,
    search.previewAt,
    search.tz ?? 'UTC',
    search.offset,
  );
  const initialDepart = initialPreview ?? initialBaseDepart;

  let route = await buildRouteWeather(search.from, search.to, initialDepart, units, [], signal);

  const originTz =
    route.base.originTimeZone && isValidTimeZone(route.base.originTimeZone)
      ? route.base.originTimeZone
      : undefined;
  const effectiveTz = search.tz ?? originTz;

  // If departAt or previewAt was supplied without an explicit ?tz= param, re-interpret that
  // wall-clock time in the origin's IANA timezone rather than the Worker's UTC clock.
  if ((search.departAt || search.previewAt) && !search.tz && originTz) {
    const correctedBaseDepart = search.departAt
      ? parseDateTimeLocal(search.departAt, originTz)
      : new Date();
    const correctedPreview = resolvePreviewDepartAt(
      correctedBaseDepart,
      search.previewAt,
      originTz,
      search.offset,
    );
    const correctedDepart = correctedPreview ?? correctedBaseDepart;
    route = evaluateRouteAtDeparture(route.base, correctedDepart, units, correctedBaseDepart);
  }

  return buildRouteLinkPreview(route, {
    units,
    hasExplicitDeparture,
    timeZone: effectiveTz,
  });
}

async function getLiveLinkPreviewWithCache(
  origin: string,
  search: TripSearchParams & { from: string; to: string },
  ctx?: WorkerExecutionContext,
): Promise<LinkPreviewMeta | null> {
  const cache = getDefaultCache();
  const cacheKey = cache ? buildPreviewCacheKey(origin, search) : null;

  if (cache && cacheKey) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const parsed = (await cached.json()) as Partial<LinkPreviewMeta>;
        if (parsed.pageTitle && parsed.ogTitle && parsed.description) {
          return parsed as LinkPreviewMeta;
        }
      }
    } catch {
      // Fall through to live computation
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIVE_PREVIEW_TIMEOUT_MS);

  try {
    const preview = await resolveLiveLinkPreview(search, controller.signal);

    if (cache && cacheKey) {
      const cacheResponse = new Response(JSON.stringify(preview), {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': `public, max-age=${PREVIEW_CACHE_TTL_SECONDS}`,
        },
      });
      const putPromise = cache.put(cacheKey, cacheResponse).catch(() => undefined);
      if (ctx) {
        ctx.waitUntil(putPromise);
      } else {
        await putPromise;
      }
    }

    return preview;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function rewritePreviewHtml(
  assetResponse: Response,
  preview: LinkPreviewMeta,
  canonicalUrl: string,
): Response {
  const headers = new Headers(assetResponse.headers);
  headers.delete('content-length');
  headers.set('cache-control', 'no-cache');
  const existingVary = headers.get('vary');
  const varyParts = new Set(
    (existingVary ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  );
  varyParts.add('User-Agent');
  varyParts.add('Sec-Fetch-Mode');
  headers.set('vary', Array.from(varyParts).join(', '));

  const baseResponse = new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });

  return new HTMLRewriter()
    .on('title', {
      element(element) {
        element.setInnerContent(preview.pageTitle);
      },
    })
    .on('meta[name="description"]', {
      element(element) {
        element.setAttribute('content', preview.description);
      },
    })
    .on('meta[property="og:title"]', {
      element(element) {
        element.setAttribute('content', preview.ogTitle);
      },
    })
    .on('meta[property="og:description"]', {
      element(element) {
        element.setAttribute('content', preview.description);
      },
    })
    .on('meta[property="og:url"]', {
      element(element) {
        element.setAttribute('content', canonicalUrl);
      },
    })
    .on('meta[name="twitter:title"]', {
      element(element) {
        element.setAttribute('content', preview.ogTitle);
      },
    })
    .on('meta[name="twitter:description"]', {
      element(element) {
        element.setAttribute('content', preview.description);
      },
    })
    .on('link[rel="canonical"]', {
      element(element) {
        element.setAttribute('href', canonicalUrl);
      },
    })
    .transform(baseResponse);
}

async function handleExpoUpdatesManifest(request: Request, url: URL, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const platform = (request.headers.get('expo-platform') ?? url.searchParams.get('platform') ?? '')
    .trim()
    .toLowerCase();
  const runtimeVersion = (
    request.headers.get('expo-runtime-version') ??
    url.searchParams.get('runtime-version') ??
    ''
  ).trim();
  const channel = (
    request.headers.get('expo-channel-name') ??
    url.searchParams.get('channel') ??
    'production'
  ).trim();
  const currentUpdateId = (request.headers.get('expo-current-update-id') ?? '').trim();

  if (
    (platform !== 'android' && platform !== 'ios') ||
    !SAFE_SEGMENT.test(runtimeVersion) ||
    !SAFE_SEGMENT.test(channel)
  ) {
    return new Response(
      JSON.stringify({
        error: 'Missing or invalid expo-platform, expo-runtime-version, or expo-channel-name header.',
      }),
      { status: 400, headers: protocolHeaders({ 'content-type': 'application/json; charset=utf-8' }) },
    );
  }

  const assetUrl = new URL(`/updates/${channel}/${runtimeVersion}/${platform}/manifest.json`, url.origin);
  const assetResponse = await env.ASSETS.fetch(assetUrl);

  // Clean no-op (204) when no update has been published for this runtimeVersion/channel/platform
  if (!assetResponse.ok) {
    return new Response(null, { status: 204, headers: protocolHeaders() });
  }

  const body = await assetResponse.text();

  // If the client already runs this exact update ID, return 204 No Content to save bandwidth
  if (currentUpdateId) {
    try {
      const parsed = JSON.parse(body) as { id?: string };
      if (parsed.id && parsed.id === currentUpdateId) {
        return new Response(null, { status: 204, headers: protocolHeaders() });
      }
    } catch {
      // Fall through and serve the body
    }
  }

  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: protocolHeaders({
      'content-type': 'application/json; charset=utf-8',
    }),
  });
}

async function handleHtmlWithLinkPreview(
  request: Request,
  url: URL,
  env: Env,
  ctx?: WorkerExecutionContext,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return env.ASSETS.fetch(request);
  }

  const rawParams: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    rawParams[key] = value;
  });
  const search = validateTripSearch(rawParams);

  if (
    !search.from ||
    !search.to ||
    search.from.length > MAX_PLACE_PARAM_LENGTH ||
    search.to.length > MAX_PLACE_PARAM_LENGTH
  ) {
    return env.ASSETS.fetch(request);
  }

  const assetResponse = await env.ASSETS.fetch(request);
  const contentType = assetResponse.headers.get('content-type') ?? '';
  if (!assetResponse.ok || !contentType.toLowerCase().includes('text/html')) {
    return assetResponse;
  }

  let preview = buildFallbackLinkPreview(search.from, search.to);

  if (request.method === 'GET' && shouldFetchLivePreview(request)) {
    const livePreview = await getLiveLinkPreviewWithCache(
      url.origin,
      { ...search, from: search.from, to: search.to },
      ctx,
    );
    if (livePreview) {
      preview = livePreview;
    }
  }

  return rewritePreviewHtml(assetResponse, preview, url.toString());
}

/**
 * Cloudflare Worker handling:
 * 1. Expo Updates Protocol v1 at https://trip-weather.lowork.dev/updates/manifest
 * 2. Dynamic Open Graph / Twitter link previews for shared trip URLs (?from=...&to=...)
 * Static web & OTA bundles are served directly from Cloudflare Static Assets.
 */
export default {
  async fetch(request: Request, env: Env, ctx?: WorkerExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/updates/manifest') {
      return handleExpoUpdatesManifest(request, url, env);
    }

    if (isHtmlPageRoute(url.pathname)) {
      return handleHtmlWithLinkPreview(request, url, env, ctx);
    }

    return env.ASSETS.fetch(request);
  },
};
