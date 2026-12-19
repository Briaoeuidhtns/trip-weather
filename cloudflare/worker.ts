type Env = {
  ASSETS: {
    fetch: (input: Request | URL | string) => Promise<Response>;
  };
};

const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/;

function protocolHeaders(extra?: Record<string, string>): Headers {
  return new Headers({
    'expo-protocol-version': '1',
    'expo-sfv-version': '0',
    'cache-control': 'no-cache, no-store, must-revalidate',
    ...extra,
  });
}

/**
 * Cloudflare Worker handling Expo Updates Protocol v1 at
 * https://trip-weather.lowork.dev/updates/manifest while static web & OTA
 * bundles are served directly from Cloudflare Static Assets.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== '/updates/manifest') {
      return env.ASSETS.fetch(request);
    }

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
  },
};
