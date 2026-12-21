import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDepartureFilters,
  buildDepartureMatrix,
  buildScoreFactors,
  DEFAULT_DEPARTURE_FILTERS,
  resolveDepartureSelection,
  resolveEvaluatedRoute,
  resolvePreviewDepartAt,
  routeWeatherQueryKey,
  scoreRoutePoints,
  validateTripSearch,
  type CachedRouteBase,
  type RawHourlySeries,
} from '../src/index';

function makeHourlySeries(
  startUtcMs: number,
  hoursCount: number,
  hourFn: (hourOffset: number, utcMs: number) => Partial<{
    tempF: number;
    precipProb: number;
    precipIn: number;
    snowIn: number;
    isDay: number;
    radiation: number;
    windMph: number;
    gustMph: number;
    weatherCode: number;
  }> = {},
): RawHourlySeries {
  const timeUtcMs: number[] = [];
  const temperatureF: number[] = [];
  const apparentTemperatureF: number[] = [];
  const precipitationProbability: number[] = [];
  const precipitationInches: number[] = [];
  const snowfallInches: number[] = [];
  const cloudCover: number[] = [];
  const isDay: number[] = [];
  const shortwaveRadiation: number[] = [];
  const windSpeedMph: number[] = [];
  const windGustsMph: number[] = [];
  const windDirectionDeg: number[] = [];
  const visibilityMeters: number[] = [];
  const weatherCode: number[] = [];

  for (let h = 0; h < hoursCount; h += 1) {
    const ms = startUtcMs + h * 3_600_000;
    const o = hourFn(h, ms);
    const temp = o.tempF ?? 68;
    timeUtcMs.push(ms);
    temperatureF.push(temp);
    apparentTemperatureF.push(temp);
    precipitationProbability.push(o.precipProb ?? 0);
    precipitationInches.push(o.precipIn ?? 0);
    snowfallInches.push(o.snowIn ?? 0);
    cloudCover.push(10);
    isDay.push(o.isDay ?? 1);
    shortwaveRadiation.push(o.radiation ?? 400);
    windSpeedMph.push(o.windMph ?? 6);
    windGustsMph.push(o.gustMph ?? 10);
    windDirectionDeg.push(180);
    visibilityMeters.push(16_000);
    weatherCode.push(o.weatherCode ?? 0);
  }

  return {
    elevationMeters: 500,
    timeUtcMs,
    temperatureF,
    apparentTemperatureF,
    precipitationProbability,
    precipitationInches,
    snowfallInches,
    cloudCover,
    isDay,
    shortwaveRadiation,
    windSpeedMph,
    windGustsMph,
    windDirectionDeg,
    visibilityMeters,
    weatherCode,
  };
}

function makeBase(
  startUtcMs: number,
  hoursCount = 168,
  hourFn?: Parameters<typeof makeHourlySeries>[2],
): CachedRouteBase {
  const series = makeHourlySeries(startUtcMs, hoursCount, hourFn);
  const samplePoints = [
    { lat: 39.7392, lon: -104.9903, label: 'Start', distanceMiles: 0, durationMinutes: 0, bearing: 270 },
    { lat: 39.6, lon: -106.0, label: 'Mile 60', distanceMiles: 60, durationMinutes: 60, bearing: 270 },
    { lat: 39.5, lon: -107.0, label: 'Arrival', distanceMiles: 120, durationMinutes: 120, bearing: 270 },
  ];
  return {
    fromLabel: 'Denver, CO',
    toLabel: 'Glenwood Springs, CO',
    fromCoord: { lat: 39.7392, lon: -104.9903 },
    toCoord: { lat: 39.5, lon: -107.0 },
    totalMiles: 120,
    totalMinutes: 120,
    geometry: samplePoints.map((p) => ({ lat: p.lat, lon: p.lon })),
    samplePoints,
    forecasts: samplePoints.map(() => series),
    fetchedAtMs: startUtcMs,
  };
}

test('exact departure previews preserve non-hour base times and chained previews', () => {
  const start = new Date(2026, 6, 10, 6, 0, 0, 0);
  const base = makeBase(start.getTime(), 168, (h) => ({ tempF: 50 + h }));

  // Base departure at 7:45 AM; previewing 8:00 AM must evaluate at 8:00 AM (not round to 0h -> 7:45 AM)
  const base745 = new Date(2026, 6, 10, 7, 45, 0, 0);
  const preview800 = new Date(2026, 6, 10, 8, 0, 0, 0);
  const evaluated1 = resolveEvaluatedRoute(base, base745, preview800, 'imperial')!;
  assert.equal(evaluated1.departAt.getTime(), preview800.getTime());

  // Chained preview: base 8:00 AM -> preview 10:00 AM -> preview 12:00 PM
  const base800 = new Date(2026, 6, 10, 8, 0, 0, 0);
  const preview1000 = new Date(2026, 6, 10, 10, 0, 0, 0);
  const preview1200 = new Date(2026, 6, 10, 12, 0, 0, 0);

  const at1000 = resolveEvaluatedRoute(base, base800, preview1000, 'imperial')!;
  assert.equal(at1000.departAt.getTime(), preview1000.getTime());
  // Quick-shift departureOptions must remain anchored to committed base (8:00 AM), not shift to 10:00 AM
  const zeroOpt = at1000.departureOptions.find((o) => o.offsetHours === 0);
  assert.equal(zeroOpt?.departAt.getTime(), base800.getTime());

  const at1200 = resolveEvaluatedRoute(base, base800, preview1200, 'imperial')!;
  assert.equal(at1200.departAt.getTime(), preview1200.getTime());
  assert.equal(at1200.points[0].temperature, 56); // 6h after 6:00 AM start
});

test('routeWeatherQueryKey excludes departure timestamp so commits reuse cached base', () => {
  const keyA = routeWeatherQueryKey({ from: 'Denver, CO', to: 'Moab, UT', waypoints: ['Vail, CO'] });
  const keyB = routeWeatherQueryKey({ from: 'Denver, CO', to: 'Moab, UT', waypoints: ['Vail, CO'] });
  assert.deepEqual(keyA, keyB);
  assert.equal(keyA.length, 4);
});

test('validateTripSearch and resolvePreviewDepartAt support absolute previewAt and legacy offset', () => {
  const search = validateTripSearch({
    from: 'Denver, CO',
    to: 'Moab, UT',
    departAt: '2026-07-10T07:45',
    previewAt: '2026-07-10T08:00',
    offset: '2',
  });
  assert.equal(search.previewAt, '2026-07-10T08:00');
  assert.equal(search.offset, undefined);

  const base = new Date(2026, 6, 10, 7, 45, 0, 0);
  const preview = resolvePreviewDepartAt(base, search.previewAt);
  assert.equal(preview?.getHours(), 8);
  assert.equal(preview?.getMinutes(), 0);

  const legacyPreview = resolvePreviewDepartAt(base, undefined, undefined, 2);
  assert.equal(legacyPreview?.getTime(), base.getTime() + 2 * 3_600_000);
});

test('departure matrix excludes past slots and filters govern best recommendations without rejecting warm thunderstorms as freeze', () => {
  const now = new Date(2026, 6, 10, 9, 15, 0, 0);
  const startOfDay = new Date(2026, 6, 10, 0, 0, 0, 0);

  const base = makeBase(startOfDay.getTime(), 168, (_h, utcMs) => {
    const d = new Date(utcMs);
    const hr = d.getHours();
    // 10 AM: freezing snow (score penalized, freezingRisk true)
    if (hr >= 10 && hr <= 12) {
      return { tempF: 30, precipProb: 80, snowIn: 0.5, weatherCode: 73, isDay: 1 };
    }
    // 2 PM: warm summer thunderstorm (78°F, weatherCode 95 -> storm, NOT freezing!)
    if (hr >= 14 && hr <= 16) {
      return { tempF: 78, precipProb: 70, weatherCode: 95, isDay: 1 };
    }
    // 6 PM+: night driving
    if (hr >= 18) {
      return { tempF: 68, precipProb: 0, weatherCode: 0, isDay: 0 };
    }
    return { tempF: 72, precipProb: 0, weatherCode: 0, isDay: 1 };
  });

  const rawMatrix = buildDepartureMatrix(base, now);
  const today = rawMatrix.days[0];
  // At 9:15 AM, 6 AM and 8 AM must NOT be available
  assert.equal(today.slots.find((s) => s.hour === 6)?.available, false);
  assert.equal(today.slots.find((s) => s.hour === 8)?.available, false);
  assert.equal(today.slots.find((s) => s.hour === 10)?.available, true);

  // Warm thunderstorm slot at 2 PM: must count under thunderstormCount (NOT freezeOrSnowCount)
  const stormSlot = today.slots.find((s) => s.hour === 14)!;
  assert.ok(stormSlot.summary);
  assert.ok(stormSlot.summary.thunderstormCount > 0);
  assert.equal(stormSlot.summary.freezeOrSnowCount, 0);

  const stormFactors = buildScoreFactors(stormSlot.summary, 'imperial');
  const freezeRow = stormFactors.find((f) => f.key === 'freeze')!;
  const rainRow = stormFactors.find((f) => f.key === 'rain')!;
  assert.equal(freezeRow.valueLabel, 'Clear');
  assert.match(rainRow.valueLabel, /storm/);

  // Applying avoidFreeze excludes 10 AM snow slot, keeps 2 PM warm thunderstorm slot
  const avoidFreezeMatrix = applyDepartureFilters(rawMatrix, {
    ...DEFAULT_DEPARTURE_FILTERS,
    avoidFreeze: true,
  });
  const todayAvoidFreeze = avoidFreezeMatrix.days[0];
  assert.equal(todayAvoidFreeze.slots.find((s) => s.hour === 10)?.matchesFilters, false);
  assert.equal(todayAvoidFreeze.slots.find((s) => s.hour === 14)?.matchesFilters, true);

  // Applying daylightOnly + avoidFreeze cannot recommend a night slot (8 PM) even if night has score 100
  const daylightMatrix = applyDepartureFilters(rawMatrix, {
    avoidFreeze: true,
    daylightOnly: true,
    lowGlare: false,
  });
  assert.ok(daylightMatrix.bestSlot);
  assert.equal(daylightMatrix.bestSlot.matchesFilters, true);
  assert.equal(daylightMatrix.bestSlot.summary?.hasNightDriving, false);
  assert.equal(daylightMatrix.bestSlot.summary?.freezeOrSnowCount, 0);

  // Selection falls back to filtered best when previously selected slot is now excluded
  const nightSlot = today.slots.find((s) => s.hour === 20)!;
  const resolved = resolveDepartureSelection(daylightMatrix, 0, nightSlot.id);
  assert.equal(resolved.selectedSlot?.id, daylightMatrix.bestSlot.id);

  // When every slot is excluded, matchingCount is 0 and selectedSlot is null
  const allNightBase = makeBase(startOfDay.getTime(), 168, () => ({ isDay: 0, tempF: 70 }));
  const noMatchMatrix = applyDepartureFilters(buildDepartureMatrix(allNightBase, now), {
    avoidFreeze: false,
    daylightOnly: true,
    lowGlare: false,
  });
  assert.equal(noMatchMatrix.matchingCount, 0);
  assert.equal(noMatchMatrix.bestSlot, null);
  const noMatchSel = resolveDepartureSelection(noMatchMatrix, 0, '0-12');
  assert.equal(noMatchSel.selectedSlot, null);
});

test('scoreRoutePoints cleanly separates snowCount and thunderstormCount', () => {
  const start = new Date(2026, 6, 10, 12, 0, 0, 0);
  const base = makeBase(start.getTime(), 24, () => ({
    tempF: 80,
    precipProb: 75,
    weatherCode: 95,
  }));
  const evaluated = resolveEvaluatedRoute(base, start, null, 'imperial')!;
  const summary = scoreRoutePoints(evaluated.points);
  assert.equal(summary.thunderstormCount, 3);
  assert.equal(summary.snowCount, 0);
  assert.equal(summary.freezeOrSnowCount, 0);
});
