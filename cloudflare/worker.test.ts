import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { shouldFetchLivePreview } from './worker';

test('shouldFetchLivePreview triggers for unfurler bots and omits normal browser navigations', () => {
  const botReq = new Request('https://trip-weather.lowork.dev/?from=Denver&to=Moab', {
    headers: { 'user-agent': 'Slackbot-LinkExpanding 1.0' },
  });
  assert.equal(shouldFetchLivePreview(botReq), true);

  const navReq = new Request('https://trip-weather.lowork.dev/?from=Denver&to=Moab', {
    headers: {
      'user-agent': 'Mozilla/5.0 Chrome/120.0.0.0',
      'sec-fetch-mode': 'navigate',
    },
  });
  assert.equal(shouldFetchLivePreview(navReq), false);
});

test('worker /updates/manifest returns 204 when client already runs the current update id', async () => {
  const manifestBody = JSON.stringify({ id: 'same-update-id' });
  const env = {
    ASSETS: {
      fetch: async () => new Response(manifestBody, { status: 200 }),
    },
  };

  const req = new Request('https://trip-weather.lowork.dev/updates/manifest', {
    headers: {
      'expo-platform': 'android',
      'expo-runtime-version': '0.2.2',
      'expo-channel-name': 'production',
      'expo-current-update-id': 'same-update-id',
    },
  });

  const res = await worker.fetch(req, env);
  assert.equal(res.status, 204);
});
