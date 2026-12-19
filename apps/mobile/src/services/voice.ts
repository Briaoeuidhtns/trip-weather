import * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import { loadVoiceId } from './storage';

export type VoiceOption = {
  identifier: string;
  name: string;
  displayName: string;
  subtitle: string;
  language: string;
  quality: Speech.VoiceQuality;
  isNetwork: boolean;
  score: number;
};

const IOS_NOVELTY_VOICES = new Set([
  'albert',
  'bad news',
  'bahh',
  'bells',
  'boing',
  'bubbles',
  'cellos',
  'eddy',
  'flo',
  'good news',
  'grandma',
  'grandpa',
  'jester',
  'junior',
  'kathy',
  'organ',
  'ralph',
  'reed',
  'rocko',
  'sandy',
  'shelley',
  'superstar',
  'trinoids',
  'whisper',
  'wobble',
  'zarvox',
]);

const REGION_LABELS: Record<string, string> = {
  us: 'US',
  gb: 'UK',
  au: 'AU',
  ca: 'CA',
  ie: 'IE',
  in: 'IN',
  nz: 'NZ',
  za: 'ZA',
};

const SAMPLE_ALERT_TEXT = 'Rain ahead in 12 miles, about 15 minutes out.';

let cachedVoices: VoiceOption[] | null = null;

function extractRegionCode(language: string, identifier: string): string | null {
  const match =
    language.match(/[-_]([a-zA-Z]{2})\b/) ??
    identifier.match(/^[a-z]{2}[-_]([a-zA-Z]{2})[-_]/);
  return match ? match[1].toLowerCase() : null;
}

function isNetworkVoice(voice: Speech.Voice): boolean {
  return /(?:^|[-_])network$/i.test(voice.identifier) || /(?:^|[-_])network$/i.test(voice.name);
}

function formatVoiceLabels(voice: Speech.Voice): { displayName: string; subtitle: string } {
  const id = voice.identifier;
  const idLower = id.toLowerCase();
  const isEnhanced = voice.quality === Speech.VoiceQuality.Enhanced;
  const network = isNetworkVoice(voice);
  const regionCode = extractRegionCode(voice.language, id);
  const regionLabel = regionCode ? (REGION_LABELS[regionCode] ?? regionCode.toUpperCase()) : null;

  // Android Google TTS IDs look like "en-us-x-tpf-network" or "en-gb-x-gba-local"
  const googleMatch = id.match(/^[a-z]{2}-([a-z]{2})-x-([a-z0-9]+)-(network|local)$/i);
  if (googleMatch) {
    const region = REGION_LABELS[googleMatch[1].toLowerCase()] ?? googleMatch[1].toUpperCase();
    const code = googleMatch[2].toUpperCase();
    const delivery = googleMatch[3].toLowerCase() === 'network' ? 'Online' : 'On-device';
    const qualityTag = isEnhanced || network ? 'HD' : 'Standard';
    return {
      displayName: `${region} English · ${code}`,
      subtitle: `${qualityTag} · ${delivery}`,
    };
  }

  if (/^[a-z]{2}[-_][a-z]{2}[-_]language$/i.test(id)) {
    return {
      displayName: `${regionLabel ? `${regionLabel} ` : ''}English · Default`,
      subtitle: 'System default',
    };
  }

  // iOS or other engines with readable names
  const cleanName = voice.name.trim() || id;
  const parts: string[] = [];
  if (idLower.includes('premium')) {
    parts.push('Premium');
  } else if (idLower.includes('siri')) {
    parts.push('Siri');
  } else if (isEnhanced) {
    parts.push('Enhanced');
  } else {
    parts.push('Standard');
  }

  if (regionLabel) {
    parts.push(regionLabel);
  }
  if (network) {
    parts.push('Online');
  }

  return {
    displayName: cleanName,
    subtitle: parts.join(' · '),
  };
}

function scoreVoice(voice: Speech.Voice): number {
  const idLower = voice.identifier.toLowerCase();
  const langLower = voice.language.toLowerCase();
  const network = isNetworkVoice(voice);
  let score = 0;

  if (voice.quality === Speech.VoiceQuality.Enhanced) {
    score += 100;
  }

  if (Platform.OS === 'android') {
    if (network) score += 35;
    else if (idLower.endsWith('-local')) score += 10;

    // Newer Google neural voice families tend to sound significantly smoother
    if (/-x-(tpf|tpd|tpc|iol|iob|iom|iog)-/.test(idLower)) {
      score += 15;
    }

    // Generic fallback identifiers are usually the lowest-quality voice
    if (idLower.endsWith('-language')) {
      score -= 30;
    }
  } else {
    if (idLower.includes('premium')) score += 50;
    if (idLower.includes('enhanced')) score += 30;
    if (idLower.includes('siri')) score += 25;
  }

  if (langLower === 'en-us' || langLower === 'en_us') {
    score += 20;
  } else if (langLower.startsWith('en')) {
    score += 10;
  }

  return score;
}

export async function getRankedEnglishVoices(forceRefresh = false): Promise<VoiceOption[]> {
  if (cachedVoices && !forceRefresh) {
    return cachedVoices;
  }

  let rawVoices: Speech.Voice[] = [];
  try {
    rawVoices = await Speech.getAvailableVoicesAsync();
  } catch {
    return [];
  }

  if (!rawVoices.length) {
    return [];
  }

  const englishVoices = rawVoices.filter((v) => v.language.toLowerCase().startsWith('en'));
  const baseList = englishVoices.length > 0 ? englishVoices : rawVoices;

  const filtered = baseList.filter((v) => !IOS_NOVELTY_VOICES.has(v.name.trim().toLowerCase()));
  const candidates = filtered.length > 0 ? filtered : baseList;

  const deduped = new Map<string, VoiceOption>();
  for (const voice of candidates) {
    if (!voice.identifier || deduped.has(voice.identifier)) continue;
    const { displayName, subtitle } = formatVoiceLabels(voice);
    deduped.set(voice.identifier, {
      identifier: voice.identifier,
      name: voice.name,
      displayName,
      subtitle,
      language: voice.language,
      quality: voice.quality,
      isNetwork: isNetworkVoice(voice),
      score: scoreVoice(voice),
    });
  }

  const ranked = Array.from(deduped.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.displayName.localeCompare(b.displayName);
  });

  cachedVoices = ranked;
  return ranked;
}

export async function resolvePreferredVoice(
  preferredVoiceId?: string | null,
): Promise<{ selected: VoiceOption | null; fallbackLocal: VoiceOption | null }> {
  const [voices, storedVoiceId] = await Promise.all([
    getRankedEnglishVoices(),
    preferredVoiceId === undefined ? loadVoiceId() : Promise.resolve(preferredVoiceId),
  ]);

  if (!voices.length) {
    return { selected: null, fallbackLocal: null };
  }

  const chosen = storedVoiceId
    ? voices.find((v) => v.identifier === storedVoiceId) ?? voices[0]
    : voices[0];

  const fallbackLocal = voices.find((v) => !v.isNetwork) ?? null;

  return { selected: chosen ?? null, fallbackLocal };
}

export async function speakText(
  text: string,
  options?: { voiceId?: string | null; interrupt?: boolean },
): Promise<void> {
  if (options?.interrupt) {
    await Speech.stop();
  }

  const { selected, fallbackLocal } = await resolvePreferredVoice(options?.voiceId);
  let retried = false;

  Speech.speak(text, {
    voice: selected?.identifier,
    language: selected?.language ?? 'en-US',
    rate: 1.0,
    onError: () => {
      // If a network voice fails (e.g. offline dead zone), fall back once to best on-device voice
      if (retried || !selected?.isNetwork || !fallbackLocal) return;
      retried = true;
      Speech.speak(text, {
        voice: fallbackLocal.identifier,
        language: fallbackLocal.language,
        rate: 1.0,
      });
    },
  });
}

export async function previewVoice(voiceId: string | null): Promise<void> {
  await speakText(SAMPLE_ALERT_TEXT, { voiceId, interrupt: true });
}

export async function stopSpeaking(): Promise<void> {
  await Speech.stop();
}
