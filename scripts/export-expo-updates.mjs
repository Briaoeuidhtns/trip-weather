#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const mobileDir = path.join(repoRoot, 'apps/mobile');

const SAFE_SEGMENT = /^[a-zA-Z0-9._-]+$/;

function parseArgs(argv) {
  const args = {
    channel: 'production',
    out: path.join(repoRoot, 'dist-cf'),
    baseUrl: 'https://trip-weather.lowork.dev',
    preserveFrom: null,
    maxRuntimesPerChannel: 6,
    runtimeVersion: null,
    platforms: ['android', 'ios'],
  };

  for (let i = 2; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === '--channel' && next) {
      args.channel = next;
      i += 1;
    } else if (flag === '--out' && next) {
      args.out = path.resolve(next);
      i += 1;
    } else if (flag === '--base-url' && next) {
      args.baseUrl = next.replace(/\/$/, '');
      i += 1;
    } else if (flag === '--preserve-from' && next) {
      args.preserveFrom = next.replace(/\/$/, '');
      i += 1;
    } else if (flag === '--max-runtimes-per-channel' && next) {
      const parsed = Number(next);
      if (Number.isInteger(parsed) && parsed > 0) {
        args.maxRuntimesPerChannel = parsed;
      }
      i += 1;
    } else if (flag === '--runtime-version' && next) {
      args.runtimeVersion = next;
      i += 1;
    } else if (flag === '--platforms' && next) {
      args.platforms = next.split(',').map((p) => p.trim()).filter(Boolean);
      i += 1;
    }
  }
  return args;
}

const MIME_BY_EXT = {
  '.js': 'application/javascript',
  '.hbc': 'application/javascript',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function contentTypeForExt(ext) {
  const normalized = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  return MIME_BY_EXT[normalized] ?? 'application/octet-stream';
}

function sha256Base64Url(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('base64url');
}

function md5Hex(buffer) {
  return crypto.createHash('md5').update(buffer).digest('hex');
}

function deterministicUuid(seed) {
  const bytes = crypto.createHash('sha256').update(seed).digest().subarray(0, 16);
  // Set RFC 4122 version 4 and variant bits so java.util.UUID / NSUUID accept it cleanly
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function entryKey(channel, runtimeVersion, platform) {
  return `${channel}/${runtimeVersion}/${platform}`;
}

/**
 * Normalizes either the multi-entry `updates/index.json` format or the legacy single-channel format
 * into a flat record keyed by `${channel}/${runtimeVersion}/${platform}`.
 */
export function normalizeIndexEntries(rawIndex) {
  const entries = {};
  if (!rawIndex || typeof rawIndex !== 'object') return entries;

  if (rawIndex.entries && typeof rawIndex.entries === 'object') {
    for (const [key, item] of Object.entries(rawIndex.entries)) {
      if (
        item &&
        typeof item === 'object' &&
        SAFE_SEGMENT.test(String(item.channel ?? '')) &&
        SAFE_SEGMENT.test(String(item.runtimeVersion ?? '')) &&
        SAFE_SEGMENT.test(String(item.platform ?? ''))
      ) {
        entries[key] = {
          id: String(item.id ?? ''),
          channel: String(item.channel),
          runtimeVersion: String(item.runtimeVersion),
          platform: String(item.platform),
          assetCount: Number(item.assetCount ?? 0),
          manifestPath:
            typeof item.manifestPath === 'string' && item.manifestPath.startsWith('/updates/')
              ? item.manifestPath
              : `/updates/${item.channel}/${item.runtimeVersion}/${item.platform}/manifest.json`,
          updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : rawIndex.updatedAt ?? new Date(0).toISOString(),
        };
      }
    }
    return entries;
  }

  // Legacy single-channel / single-runtime format
  if (rawIndex.platforms && typeof rawIndex.platforms === 'object') {
    for (const [platform, info] of Object.entries(rawIndex.platforms)) {
      const channel = info?.channel ?? rawIndex.channel;
      const runtimeVersion = info?.runtimeVersion ?? rawIndex.runtimeVersion;
      if (
        SAFE_SEGMENT.test(String(channel ?? '')) &&
        SAFE_SEGMENT.test(String(runtimeVersion ?? '')) &&
        SAFE_SEGMENT.test(String(platform ?? ''))
      ) {
        const key = entryKey(channel, runtimeVersion, platform);
        entries[key] = {
          id: String(info.id ?? ''),
          channel: String(channel),
          runtimeVersion: String(runtimeVersion),
          platform: String(platform),
          assetCount: Number(info.assetCount ?? 0),
          manifestPath:
            typeof info.manifestPath === 'string' && info.manifestPath.startsWith('/updates/')
              ? info.manifestPath
              : `/updates/${channel}/${runtimeVersion}/${platform}/manifest.json`,
          updatedAt: typeof rawIndex.updatedAt === 'string' ? rawIndex.updatedAt : new Date(0).toISOString(),
        };
      }
    }
  }

  return entries;
}

/**
 * Merges preserved OTA entries with freshly published ones, retaining up to
 * `maxRuntimesPerChannel` most-recently-updated runtime versions per channel.
 */
export function mergeIndexEntries(existingEntries, newEntries, maxRuntimesPerChannel = 6) {
  const combined = { ...existingEntries, ...newEntries };

  const runtimesByChannel = new Map();
  for (const entry of Object.values(combined)) {
    let channelMap = runtimesByChannel.get(entry.channel);
    if (!channelMap) {
      channelMap = new Map();
      runtimesByChannel.set(entry.channel, channelMap);
    }
    const prevTs = channelMap.get(entry.runtimeVersion) ?? '';
    if (entry.updatedAt >= prevTs) {
      channelMap.set(entry.runtimeVersion, entry.updatedAt);
    }
  }

  const allowedRuntimesByChannel = new Map();
  for (const [channel, runtimeMap] of runtimesByChannel.entries()) {
    const sorted = Array.from(runtimeMap.entries())
      .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
      .slice(0, maxRuntimesPerChannel)
      .map(([rt]) => rt);
    allowedRuntimesByChannel.set(channel, new Set(sorted));
  }

  const pruned = {};
  for (const [key, entry] of Object.entries(combined)) {
    if (allowedRuntimesByChannel.get(entry.channel)?.has(entry.runtimeVersion)) {
      pruned[key] = entry;
    }
  }
  return pruned;
}

export function extractBundleRelPathsFromManifest(manifest) {
  const relPaths = new Set();
  const candidates = [manifest?.launchAsset?.url, ...(manifest?.assets ?? []).map((a) => a?.url)];
  for (const rawUrl of candidates) {
    if (typeof rawUrl !== 'string') continue;
    try {
      const pathname = new URL(rawUrl).pathname;
      if (pathname.startsWith('/updates/bundles/')) {
        const fileName = pathname.slice('/updates/bundles/'.length);
        if (SAFE_SEGMENT.test(fileName)) {
          relPaths.add(`updates/bundles/${fileName}`);
        }
      }
    } catch {
      // ignore invalid URLs
    }
  }
  return Array.from(relPaths);
}

/**
 * Fetches existing manifests and content-addressed bundles from a live host so deploying
 * one channel (e.g. preview) or runtime version never deletes previously live channels/versions.
 */
export async function syncExistingUpdates({
  preserveFrom,
  outDir,
  skipKeys = new Set(),
  fetchImpl = fetch,
}) {
  const preservedEntries = {};
  if (!preserveFrom) return preservedEntries;

  let rawIndex;
  try {
    const res = await fetchImpl(`${preserveFrom}/updates/index.json`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      console.log(`No existing updates index at ${preserveFrom}/updates/index.json (HTTP ${res.status}); starting fresh.`);
      return preservedEntries;
    }
    rawIndex = await res.json();
  } catch (err) {
    console.warn(`Could not fetch existing updates index from ${preserveFrom}: ${err instanceof Error ? err.message : String(err)}`);
    return preservedEntries;
  }

  const existing = normalizeIndexEntries(rawIndex);
  const downloadedBundles = new Set();

  for (const [key, entry] of Object.entries(existing)) {
    if (skipKeys.has(key)) continue;

    try {
      const manifestRes = await fetchImpl(`${preserveFrom}${entry.manifestPath}`);
      if (!manifestRes.ok) {
        console.warn(`Skipping missing preserved manifest ${entry.manifestPath} (HTTP ${manifestRes.status}).`);
        continue;
      }
      const manifestText = await manifestRes.text();
      const manifest = JSON.parse(manifestText);
      const bundleRelPaths = extractBundleRelPathsFromManifest(manifest);

      let allBundlesOk = true;
      for (const relPath of bundleRelPaths) {
        const destPath = path.join(outDir, relPath);
        if (downloadedBundles.has(relPath) || fs.existsSync(destPath)) {
          downloadedBundles.add(relPath);
          continue;
        }
        const assetRes = await fetchImpl(`${preserveFrom}/${relPath}`);
        if (!assetRes.ok) {
          console.warn(`Missing bundle asset ${relPath} for preserved ${key} (HTTP ${assetRes.status}); skipping manifest.`);
          allBundlesOk = false;
          break;
        }
        const buf = Buffer.from(await assetRes.arrayBuffer());
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.writeFileSync(destPath, buf);
        downloadedBundles.add(relPath);
      }

      if (!allBundlesOk) continue;

      const manifestDest = path.join(
        outDir,
        'updates',
        entry.channel,
        entry.runtimeVersion,
        entry.platform,
        'manifest.json',
      );
      fs.mkdirSync(path.dirname(manifestDest), { recursive: true });
      fs.writeFileSync(manifestDest, manifestText, 'utf8');
      preservedEntries[key] = entry;
      console.log(`Preserved existing OTA manifest ${key} (${entry.id}).`);
    } catch (err) {
      console.warn(`Failed to preserve ${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return preservedEntries;
}

async function main() {
  const args = parseArgs(process.argv);
  const appJson = JSON.parse(fs.readFileSync(path.join(mobileDir, 'app.json'), 'utf8'));
  const runtimeVersion = args.runtimeVersion ?? appJson.expo.version;
  const tmpExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-weather-expo-export-'));

  try {
    const newKeys = new Set(args.platforms.map((platform) => entryKey(args.channel, runtimeVersion, platform)));
    const preservedEntries = await syncExistingUpdates({
      preserveFrom: args.preserveFrom,
      outDir: args.out,
      skipKeys: newKeys,
    });

    const expoArgs = ['exec', 'expo', 'export', '--output-dir', tmpExportDir];
    for (const platform of args.platforms) {
      expoArgs.push('--platform', platform);
    }

    console.log(`Exporting Expo OTA bundle (${args.platforms.join(', ')}) for ${args.channel} / ${runtimeVersion}...`);
    execFileSync('pnpm', expoArgs, {
      cwd: mobileDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        EXPO_NO_TELEMETRY: '1',
      },
    });

    const metadataPath = path.join(tmpExportDir, 'metadata.json');
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    const createdAt = new Date().toISOString();
    const publishedSummary = {};
    const newEntries = {};

    for (const platform of args.platforms) {
      const platformMeta = metadata.fileMetadata?.[platform];
      if (!platformMeta?.bundle) {
        throw new Error(`Expo export metadata is missing bundle entry for platform "${platform}".`);
      }

      const bundleSource = path.join(tmpExportDir, platformMeta.bundle);
      const bundleBuffer = fs.readFileSync(bundleSource);
      const bundleHash = sha256Base64Url(bundleBuffer);
      const bundleKey = md5Hex(bundleBuffer);
      const bundleExt = path.extname(platformMeta.bundle) || '.hbc';
      const bundleRelUrl = `updates/bundles/${bundleKey}${bundleExt}`;
      const bundleDest = path.join(args.out, bundleRelUrl);
      fs.mkdirSync(path.dirname(bundleDest), { recursive: true });
      fs.writeFileSync(bundleDest, bundleBuffer);

      const assets = [];
      for (const asset of platformMeta.assets ?? []) {
        const assetSource = path.join(tmpExportDir, asset.path);
        const assetBuffer = fs.readFileSync(assetSource);
        const assetHash = sha256Base64Url(assetBuffer);
        const assetKey = md5Hex(assetBuffer);
        const ext = asset.ext ? (asset.ext.startsWith('.') ? asset.ext : `.${asset.ext}`) : path.extname(asset.path);
        const assetRelUrl = `updates/bundles/${assetKey}${ext}`;
        const assetDest = path.join(args.out, assetRelUrl);
        fs.mkdirSync(path.dirname(assetDest), { recursive: true });
        if (!fs.existsSync(assetDest)) {
          fs.writeFileSync(assetDest, assetBuffer);
        }

        assets.push({
          hash: assetHash,
          key: assetKey,
          fileExtension: ext,
          contentType: contentTypeForExt(ext),
          url: `${args.baseUrl}/${assetRelUrl}`,
        });
      }

      const sortedAssetHashes = assets.map((a) => a.hash).sort();
      const updateId = deterministicUuid(
        [args.channel, runtimeVersion, platform, bundleHash, ...sortedAssetHashes].join(':'),
      );

      const manifest = {
        id: updateId,
        createdAt,
        runtimeVersion,
        launchAsset: {
          hash: bundleHash,
          key: bundleKey,
          contentType: 'application/javascript',
          url: `${args.baseUrl}/${bundleRelUrl}`,
        },
        assets,
        metadata: {
          channel: args.channel,
        },
        extra: {
          expoClient: {
            ...appJson.expo,
            version: runtimeVersion,
          },
        },
      };

      const manifestDest = path.join(
        args.out,
        'updates',
        args.channel,
        runtimeVersion,
        platform,
        'manifest.json',
      );
      fs.mkdirSync(path.dirname(manifestDest), { recursive: true });
      fs.writeFileSync(manifestDest, JSON.stringify(manifest, null, 2), 'utf8');

      const summary = {
        id: updateId,
        runtimeVersion,
        channel: args.channel,
        platform,
        assetCount: assets.length,
        manifestPath: `/updates/${args.channel}/${runtimeVersion}/${platform}/manifest.json`,
        updatedAt: createdAt,
      };
      publishedSummary[platform] = summary;
      newEntries[entryKey(args.channel, runtimeVersion, platform)] = summary;
      console.log(`Generated ${platform} OTA manifest (${updateId}) with ${assets.length} assets.`);
    }

    const mergedEntries = mergeIndexEntries(preservedEntries, newEntries, args.maxRuntimesPerChannel);

    // Clean up any preserved manifests that were pruned by maxRuntimesPerChannel
    for (const [key, entry] of Object.entries(preservedEntries)) {
      if (!mergedEntries[key]) {
        const prunedPath = path.join(
          args.out,
          'updates',
          entry.channel,
          entry.runtimeVersion,
          entry.platform,
          'manifest.json',
        );
        fs.rmSync(prunedPath, { force: true });
      }
    }

    const indexPath = path.join(args.out, 'updates', 'index.json');
    fs.mkdirSync(path.dirname(indexPath), { recursive: true });
    fs.writeFileSync(
      indexPath,
      JSON.stringify(
        {
          updatedAt: createdAt,
          channel: args.channel,
          runtimeVersion,
          platforms: publishedSummary,
          entries: mergedEntries,
        },
        null,
        2,
      ),
      'utf8',
    );
  } finally {
    fs.rmSync(tmpExportDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
