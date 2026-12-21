import type { GeocodeResult, UnitSystem } from './types';

export function labelPlace(place: GeocodeResult): string {
  return [place.name, place.admin1, place.country].filter(Boolean).join(', ');
}

export function toCelsius(f: number): number {
  return ((f - 32) * 5) / 9;
}

export function formatTemp(tempF: number, units: UnitSystem = 'imperial', withUnit = true): string {
  const value = units === 'metric' ? Math.round(toCelsius(tempF)) : Math.round(tempF);
  return withUnit ? `${value}°${units === 'metric' ? 'C' : 'F'}` : `${value}°`;
}

export function formatSpeed(mph: number, units: UnitSystem = 'imperial'): string {
  if (units === 'metric') {
    return `${Math.round(mph * 1.60934)} km/h`;
  }
  return `${Math.round(mph)} mph`;
}

export function formatDistance(miles: number, units: UnitSystem = 'imperial'): string {
  if (units === 'metric') {
    const km = miles * 1.60934;
    return km >= 10 ? `${Math.round(km)} km` : `${km.toFixed(1)} km`;
  }
  return miles >= 10 ? `${Math.round(miles)} mi` : `${miles.toFixed(1)} mi`;
}

export function formatElevation(feet: number, units: UnitSystem = 'imperial'): string {
  if (units === 'metric') {
    return `${Math.round(feet * 0.3048).toLocaleString()} m`;
  }
  return `${Math.round(feet).toLocaleString()} ft`;
}

export function formatVisibility(meters: number, units: UnitSystem = 'imperial'): string {
  if (units === 'metric') {
    const km = meters / 1000;
    return km >= 10 ? '10+ km' : `${km.toFixed(1)} km`;
  }
  const miles = meters / 1609.344;
  return miles >= 10 ? '10+ mi' : `${miles.toFixed(1)} mi`;
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function localTimeZone(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && isValidTimeZone(tz) ? tz : undefined;
  } catch {
    return undefined;
  }
}

function getTimeZoneParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);

  const rawHour = read('hour');
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hours: rawHour === 24 ? 0 : rawHour,
    minutes: read('minute'),
    seconds: read('second'),
  };
}

function getTimeZoneOffsetMs(utcDate: Date, timeZone: string): number {
  const p = getTimeZoneParts(utcDate, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hours, p.minutes, p.seconds);
  return asUtc - utcDate.getTime();
}

export function formatTime(date: Date, timeZone?: string): string {
  const validTz = timeZone && isValidTimeZone(timeZone) ? timeZone : undefined;
  return new Intl.DateTimeFormat(validTz ? 'en-US' : undefined, {
    hour: 'numeric',
    minute: '2-digit',
    ...(validTz ? { timeZone: validTz } : {}),
  }).format(date);
}

export function formatDayTime(date: Date, timeZone?: string, includeTimeZoneName = false): string {
  const validTz = timeZone && isValidTimeZone(timeZone) ? timeZone : undefined;
  return new Intl.DateTimeFormat(validTz ? 'en-US' : undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    ...(validTz ? { timeZone: validTz } : {}),
    ...(includeTimeZoneName && validTz ? { timeZoneName: 'short' } : {}),
  }).format(date);
}

export function formatDuration(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes));
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function formatDateTimeLocal(date: Date, timeZone?: string): string {
  if (timeZone && isValidTimeZone(timeZone)) {
    const p = getTimeZoneParts(date, timeZone);
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}T${String(p.hours).padStart(2, '0')}:${String(p.minutes).padStart(2, '0')}`;
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');

  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

export function currentDateTimeLocal(): string {
  return formatDateTimeLocal(new Date());
}

export function parseDateTimeLocal(value: string, timeZone?: string): Date {
  const trimmed = value.trim();
  if (!trimmed) return new Date();

  // Respect explicit UTC or numeric offset suffixes (e.g. ...Z or ...-07:00)
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsedIso = new Date(trimmed);
    return Number.isNaN(parsedIso.getTime()) ? new Date() : parsedIso;
  }

  const [datePart, timePart] = trimmed.split('T');
  if (!datePart || !timePart) return new Date();
  const [year, month, day] = datePart.split('-').map(Number);
  const [hours, minutes, rawSeconds] = timePart.split(':').map(Number);
  const seconds = Number.isFinite(rawSeconds) ? rawSeconds : 0;
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes)
  ) {
    return new Date();
  }

  if (timeZone && isValidTimeZone(timeZone)) {
    const wallUtcMs = Date.UTC(year, month - 1, day, hours, minutes, seconds);
    const offset1 = getTimeZoneOffsetMs(new Date(wallUtcMs), timeZone);
    const guess1 = wallUtcMs - offset1;
    const offset2 = getTimeZoneOffsetMs(new Date(guess1), timeZone);
    const parsedInTz = new Date(wallUtcMs - offset2);
    return Number.isNaN(parsedInTz.getTime()) ? new Date() : parsedInTz;
  }

  const parsed = new Date(year, month - 1, day, hours, minutes, seconds);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

export function msUntilNextMinute(): number {
  const now = new Date();
  return 60_000 - now.getSeconds() * 1000 - now.getMilliseconds();
}

export function formatOffsetLabel(offsetHours: number): string {
  if (offsetHours === 0) return 'Selected';
  return offsetHours > 0 ? `+${offsetHours}h` : `${offsetHours}h`;
}

export function formatPrecipitation(inches: number, units: UnitSystem = 'imperial'): string {
  if (units === 'metric') {
    const mm = inches * 25.4;
    if (mm < 0.1) return '0 mm';
    return mm >= 10 ? `${Math.round(mm)} mm` : `${mm.toFixed(1)} mm`;
  }
  if (inches < 0.01) return '0 in';
  return `${inches.toFixed(2)} in`;
}

export function formatSnowfall(inches: number, units: UnitSystem = 'imperial'): string {
  if (units === 'metric') {
    const cm = inches * 2.54;
    if (cm < 0.1) return '0 cm';
    return cm >= 10 ? `${Math.round(cm)} cm` : `${cm.toFixed(1)} cm`;
  }
  if (inches < 0.05) return '0 in';
  return `${inches.toFixed(1)} in`;
}

export function formatCompassBearing(deg: number): string {
  const normalized = ((deg % 360) + 360) % 360;
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const label = dirs[Math.round(normalized / 22.5) % 16];
  return `${label} (${Math.round(normalized)}°)`;
}

export function formatShortDay(date: Date, referenceNow: Date = new Date()): string {
  const startOfRef = new Date(referenceNow.getFullYear(), referenceNow.getMonth(), referenceNow.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfDate - startOfRef) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tmrw';
  return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date);
}

export function formatShortDate(date: Date): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
}

export function formatHourShort(date: Date): string {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(date);
}
