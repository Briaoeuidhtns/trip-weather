import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildColoredRouteSegments,
  buildStopHourlyWindow,
  evaluateForecastCoverage,
  evaluateRouteAtDeparture,
  parseChartTooltipIndex,
  type CachedRouteBase,
  type Coordinate,
  type RawHourlySeries,
  type WeatherPoint,
} from '../src/index';

function makeSeries(startUtcMs: number, hoursCount: number): RawHourlySeries {
  const timeUtcMs = Array.from({ length: hoursCount }, (_, h) => startUtcMs + h * 3_600_000);
  const fill = (v: number) => Array.from({ length: hoursCount }, () => v);
  return {
    elevationMeters: 200,
    timeUtcMs,
    temperatureF: fill(70),
    apparentTemperatureF: fill(70),
    precipitationProbability: fill(10),
    precipitationInches: fill(0),
    snowfallInches: fill(0),
    cloudCover: fill(20),
    isDay: fill(1),
    shortwaveRadiation: fill(300),
    windSpeedMph: fill(5),
    windGustsMph: fill(8),
    windDirectionDeg: fill(90),
    visibilityMeters: fill(16_000),
    weatherCode: fill(0),
  };
}

function makeBase(startUtcMs: number): CachedRouteBase {
  const series = makeSeries(startUtcMs, 168);
  const samplePoints = [
    { lat: 40, lon: -105, label: 'Start', distanceMiles: 0, durationMinutes: 0, bearing: 90 },
    { lat: 40, lon: -103, label: 'Arrival', distanceMiles: 105, durationMinutes: 120, bearing: 90 },
  ];
  return {
    fromLabel: 'A',
    toLabel: 'B',
    fromCoord: { lat: 40, lon: -105 },
    toCoord: { lat: 40, lon: -103 },
    totalMiles: 105,
    totalMinutes: 120,
    geometry: samplePoints.map((p) => ({ lat: p.lat, lon: p.lon })),
    samplePoints,
    forecasts: [series, series],
    fetchedAtMs: startUtcMs,
  };
}

test('parseChartTooltipIndex accepts Recharts 3.8 string indices and rejects invalid values', () => {
  assert.equal(parseChartTooltipIndex('0', 5), 0);
  assert.equal(parseChartTooltipIndex('3', 5), 3);
  assert.equal(parseChartTooltipIndex(4, 5), 4);
  assert.equal(parseChartTooltipIndex('5', 5), null);
  assert.equal(parseChartTooltipIndex('-1', 5), null);
  assert.equal(parseChartTooltipIndex('', 5), null);
  assert.equal(parseChartTooltipIndex('   ', 5), null);
  assert.equal(parseChartTooltipIndex(null, 5), null);
  assert.equal(parseChartTooltipIndex(undefined, 5), null);
  assert.equal(parseChartTooltipIndex('2.5', 5), null);
  assert.equal(parseChartTooltipIndex('abc', 5), null);
});

test('forecast horizon coverage and stop hourly window reject expired/out-of-range dates', () => {
  const startMs = Date.UTC(2026, 6, 1, 0, 0, 0);
  const base = makeBase(startMs);

  // Inside 7-day forecast
  assert.equal(evaluateForecastCoverage(base, new Date(startMs + 24 * 3_600_000)), 'full');

  // 20 days out: out-of-range, adds warning callout, and buildStopHourlyWindow returns []
  const farFuture = new Date(startMs + 20 * 86_400_000);
  assert.equal(evaluateForecastCoverage(base, farFuture), 'out-of-range');

  const route = evaluateRouteAtDeparture(base, farFuture, 'imperial');
  assert.equal(route.forecastCoverage, 'out-of-range');
  assert.ok(route.callouts.some((c) => c.id === 'forecast-out-of-range'));

  const hourly = buildStopHourlyWindow(base, 0, farFuture, 6);
  assert.equal(hourly.length, 0);

  // Expired cache (departing 10 days after cached forecast ended)
  const expiredHourly = buildStopHourlyWindow(base, 1, new Date(startMs - 5 * 86_400_000), 6);
  assert.equal(expiredHourly.length, 0);
});

test('buildColoredRouteSegments aligns route colors by cumulative distance, not vertex count', () => {
  // 10 dense vertices over the first 0.1 deg (~5.3 mi), then 1 long edge over 0.9 deg (~47.7 mi)
  const geometry: Coordinate[] = [];
  for (let i = 0; i <= 10; i += 1) {
    geometry.push({ lat: 40, lon: -105 + i * 0.01 });
  }
  geometry.push({ lat: 40, lon: -104 });

  // 2 weather points: mile 0 is freezing (blue #3B82F6), mile 53 is hot (red #EF4444)
  const makePt = (distanceMiles: number, temperature: number): WeatherPoint => ({
    lat: 40,
    lon: -105,
    label: `Mile ${distanceMiles}`,
    distanceMiles,
    eta: new Date(),
    durationMinutes: distanceMiles,
    bearing: 90,
    temperature,
    apparentTemperature: temperature,
    precipitationProbability: 0,
    precipitation: 0,
    snowfall: 0,
    cloudCover: 0,
    isDay: true,
    shortwaveRadiation: 400,
    sunExposure: 400,
    sunAzimuth: 180,
    sunElevation: 45,
    sunDirection: 'Driver side',
    sunRelativeAngle: 90,
    glareRisk: 0,
    windSpeed: 5,
    windGusts: 8,
    windDirection: 90,
    windRelativeAngle: 0,
    windRelation: 'Headwind',
    crosswindSpeed: 0,
    visibilityMeters: 16_000,
    elevationFeet: 1000,
    weatherCode: 0,
    weatherKind: 'clear',
    weatherLabel: 'Sunny',
    skyColors: ['#2D92EA', '#79C7FF'],
    freezingRisk: false,
    segmentHigh: temperature,
    segmentLow: temperature,
  });

  const points = [makePt(0, 28), makePt(53, 92)];
  const segments = buildColoredRouteSegments(geometry, points, 'temp');

  // All 10 short edges in the first 5.3 miles should be merged into 1 blue segment,
  // and the long 47.7-mile final edge (midpoint ~29 mi, closer to mile 53) should be red.
  assert.equal(segments.length, 2);
  assert.equal(segments[0].color, '#3B82F6');
  assert.equal(segments[0].coords.length, 11);
  assert.equal(segments[1].color, '#EF4444');
  assert.equal(segments[1].coords.length, 2);
});
