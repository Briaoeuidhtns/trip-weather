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

export function formatTime(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatDayTime(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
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

export function formatDateTimeLocal(date: Date): string {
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

export function parseDateTimeLocal(value: string): Date {
  const [datePart, timePart] = value.split('T');
  if (!datePart || !timePart) return new Date();
  const [year, month, day] = datePart.split('-').map(Number);
  const [hours, minutes] = timePart.split(':').map(Number);
  const parsed = new Date(year, month - 1, day, hours, minutes);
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
