import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  entryKey,
  mergeIndexEntries,
  normalizeIndexEntries,
  syncExistingUpdates,
} from './export-expo-updates.mjs';

test('normalizeIndexEntries supports both legacy single-channel and multi-entry index formats', () => {
  const legacy = {
    updatedAt: '2026-12-19T12:00:00.000Z',
    channel: 'production',
    runtimeVersion: '0.2.2',
    platforms: {
      android: {
        id: 'uuid-android',
        runtimeVersion: '0.2.2',
        channel: 'production',
        assetCount: 2,
        manifestPath: '/updates/production/0.2.2/android/manifest.json',
      },
    },
  };

  const normalized = normalizeIndexEntries(legacy);
  const key = entryKey('production', '0.2.2', 'android');
  assert.ok(normalized[key]);
  assert.equal(normalized[key].id, 'uuid-android');
  assert.equal(normalized[key].channel, 'production');
  assert.equal(normalized[key].runtimeVersion, '0.2.2');
});

test('syncExistingUpdates preserves production channel and older runtimes when exporting preview or new runtime', async () => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-weather-ota-test-'));
  try {
    const prodManifest = {
      id: 'prod-022-android',
      runtimeVersion: '0.2.2',
      launchAsset: {
        url: 'https://trip-weather.lowork.dev/updates/bundles/abc123.hbc',
      },
      assets: [
        { url: 'https://trip-weather.lowork.dev/updates/bundles/img456.png' },
      ],
    };

    const mockIndex = {
      updatedAt: '2026-12-19T12:00:00.000Z',
      entries: {
        'production/0.2.2/android': {
          id: 'prod-022-android',
          channel: 'production',
          runtimeVersion: '0.2.2',
          platform: 'android',
          assetCount: 1,
          manifestPath: '/updates/production/0.2.2/android/manifest.json',
          updatedAt: '2026-12-19T12:00:00.000Z',
        },
      },
    };

    const routes = new Map([
      ['https://trip-weather.lowork.dev/updates/index.json', JSON.stringify(mockIndex)],
      ['https://trip-weather.lowork.dev/updates/production/0.2.2/android/manifest.json', JSON.stringify(prodManifest)],
      ['https://trip-weather.lowork.dev/updates/bundles/abc123.hbc', 'BUNDLE_BYTES'],
      ['https://trip-weather.lowork.dev/updates/bundles/img456.png', 'PNG_BYTES'],
    ]);

    const fetchImpl = async (url) => {
      const body = routes.get(url);
      if (body === undefined) {
        return new Response(null, { status: 404 });
      }
      return new Response(body, { status: 200 });
    };

    const preserved = await syncExistingUpdates({
      preserveFrom: 'https://trip-weather.lowork.dev',
      outDir: tmpOut,
      skipKeys: new Set(['preview/0.2.2/android']),
      fetchImpl,
    });

    assert.ok(preserved['production/0.2.2/android']);
    assert.equal(
      fs.readFileSync(path.join(tmpOut, 'updates/bundles/abc123.hbc'), 'utf8'),
      'BUNDLE_BYTES',
    );
    assert.equal(
      fs.readFileSync(path.join(tmpOut, 'updates/bundles/img456.png'), 'utf8'),
      'PNG_BYTES',
    );
    assert.ok(fs.existsSync(path.join(tmpOut, 'updates/production/0.2.2/android/manifest.json')));

    const merged = mergeIndexEntries(
      preserved,
      {
        'preview/0.2.2/android': {
          id: 'prev-022-android',
          channel: 'preview',
          runtimeVersion: '0.2.2',
          platform: 'android',
          assetCount: 1,
          manifestPath: '/updates/preview/0.2.2/android/manifest.json',
          updatedAt: '2026-12-20T12:00:00.000Z',
        },
      },
      6,
    );

    assert.ok(merged['production/0.2.2/android']);
    assert.ok(merged['preview/0.2.2/android']);
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test('mergeIndexEntries prunes oldest runtimes per channel beyond maxRuntimesPerChannel', () => {
  const existing = {
    'production/0.1.0/android': {
      id: '1',
      channel: 'production',
      runtimeVersion: '0.1.0',
      platform: 'android',
      assetCount: 0,
      manifestPath: '/updates/production/0.1.0/android/manifest.json',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    'production/0.2.0/android': {
      id: '2',
      channel: 'production',
      runtimeVersion: '0.2.0',
      platform: 'android',
      assetCount: 0,
      manifestPath: '/updates/production/0.2.0/android/manifest.json',
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
  };
  const added = {
    'production/0.3.0/android': {
      id: '3',
      channel: 'production',
      runtimeVersion: '0.3.0',
      platform: 'android',
      assetCount: 0,
      manifestPath: '/updates/production/0.3.0/android/manifest.json',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  };

  const merged = mergeIndexEntries(existing, added, 2);
  assert.equal(merged['production/0.1.0/android'], undefined);
  assert.ok(merged['production/0.2.0/android']);
  assert.ok(merged['production/0.3.0/android']);
});
