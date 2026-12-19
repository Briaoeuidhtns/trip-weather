#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const mobileDir = path.join(repoRoot, 'apps/mobile');

function parseArgs(argv) {
  const args = {
    channel: 'production',
    out: path.join(repoRoot, 'dist-cf'),
    baseUrl: 'https://trip-weather.lowork.dev',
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

function main() {
  const args = parseArgs(process.argv);
  const appJson = JSON.parse(fs.readFileSync(path.join(mobileDir, 'app.json'), 'utf8'));
  const runtimeVersion = args.runtimeVersion ?? appJson.expo.version;
  const tmpExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-weather-expo-export-'));

  try {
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

      publishedSummary[platform] = {
        id: updateId,
        runtimeVersion,
        channel: args.channel,
        assetCount: assets.length,
        manifestPath: `/updates/${args.channel}/${runtimeVersion}/${platform}/manifest.json`,
      };
      console.log(`Generated ${platform} OTA manifest (${updateId}) with ${assets.length} assets.`);
    }

    const indexPath = path.join(args.out, 'updates', 'index.json');
    fs.mkdirSync(path.dirname(indexPath), { recursive: true });
    fs.writeFileSync(
      indexPath,
      JSON.stringify({ updatedAt: createdAt, channel: args.channel, runtimeVersion, platforms: publishedSummary }, null, 2),
      'utf8',
    );
  } finally {
    fs.rmSync(tmpExportDir, { recursive: true, force: true });
  }
}

main();
