import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectUpcomingAlerts,
  evaluateRouteAtDeparture,
  getAlertLookaheadMiles,
  locateOnRoute,
  type CachedRouteBase,
  type RawHourlySeries,
} from '../src/index';

function makeLongTripBase(totalMiles: number, sampleCount: number, hazardAtIndex: number): CachedRouteBase {
  const startMs = Date.UTC(2026, 6, 10, 12, 0, 0);
  const totalMinutes = (totalMiles / 60) * 60;
  // Straight eastbound route along lat 40 (~52.95 miles per deg lon)
  const totalDegLon = totalMiles / 52.95;

  const makeSeries = (hasHazard: boolean): RawHourlySeries => {
    const hours = 48;
    const timeUtcMs = Array.from({ length: hours }, (_, h) => startMs + h * 3_600_000);
    const fill = (v: number) => Array.from({ length: hours }, () => v);
    return {
      elevationMeters: 300,
      timeUtcMs,
      temperatureF: fill(hasHazard ? 28 : 70),
      apparentTemperatureF: fill(hasHazard ? 20 : 70),
      precipitationProbability: fill(hasHazard ? 85 : 5),
      precipitationInches: fill(hasHazard ? 0.3 : 0),
      snowfallInches: fill(hasHazard ? 0.8 : 0),
      cloudCover: fill(hasHazard ? 100 : 10),
      isDay: fill(1),
      shortwaveRadiation: fill(hasHazard ? 50 : 500),
      windSpeedMph: fill(8),
      windGustsMph: fill(12),
      windDirectionDeg: fill(90),
      visibilityMeters: fill(16_000),
      weatherCode: fill(hasHazard ? 73 : 0),
    };
  };

  const samplePoints = Array.from({ length: sampleCount }, (_, i) => {
    const ratio = i / (sampleCount - 1);
    const dist = totalMiles * ratio;
    return {
      lat: 40,
      lon: -105 + totalDegLon * ratio,
      label: i === 0 ? 'Start' : i === sampleCount - 1 ? 'Arrival' : `Mile ${Math.round(dist)}`,
      distanceMiles: dist,
      durationMinutes: totalMinutes * ratio,
      bearing: 90,
    };
  });

  // High-resolution geometry (100 vertices)
  const geometry = Array.from({ length: 101 }, (_, i) => ({
    lat: 40,
    lon: -105 + (totalDegLon * i) / 100,
  }));

  return {
    fromLabel: 'Start City',
    toLabel: 'Destination City',
    fromCoord: { lat: 40, lon: -105 },
    toCoord: { lat: 40, lon: -105 + totalDegLon },
    totalMiles,
    totalMinutes,
    geometry,
    samplePoints,
    forecasts: samplePoints.map((_, idx) => makeSeries(idx === hazardAtIndex)),
    fetchedAtMs: startMs,
  };
}

test('900-mile trip detects upcoming weather hazards from mile 0 and continuously along the segment', () => {
  const base = makeLongTripBase(900, 24, 1);
  const startDate = new Date(base.fetchedAtMs);
  const route = evaluateRouteAtDeparture(base, startDate, 'imperial');

  // Spacing is 900 / 23 ≈ 39.13 miles, so lookahead expands above 35 mi
  assert.ok(getAlertLookaheadMiles(route.points) >= 41);

  // At mile 0: snow hazard at point 1 (~39.1 mi ahead) MUST be detected
  const atStart = locateOnRoute({ lat: 40, lon: -105 }, route, startDate, 'imperial');
  assert.ok(atStart.distanceTraveledMiles < 0.5);
  const startAlerts = detectUpcomingAlerts(atStart, new Set(), 'imperial');
  assert.ok(startAlerts.length > 0, 'Expected upcoming alert on 900-mile trip at mile 0');
  assert.equal(startAlerts[0].id, 'freeze-1');
  assert.ok(startAlerts[0].milesAhead > 38 && startAlerts[0].milesAhead < 40);

  // At mile 10 (between sample 0 and sample 1): continuous progress must NOT snap back to mile 0
  const lonAt10Mi = -105 + 10 / 52.95;
  const at10Mi = locateOnRoute(
    { lat: 40, lon: lonAt10Mi },
    route,
    new Date(startDate.getTime() + 10 * 60_000),
    'imperial',
  );
  assert.ok(
    Math.abs(at10Mi.distanceTraveledMiles - 10) < 0.5,
    `Expected ~10 miles traveled, got ${at10Mi.distanceTraveledMiles}`,
  );
  assert.ok(at10Mi.offRouteMeters < 50);

  const alertsAt10Mi = detectUpcomingAlerts(at10Mi, new Set(), 'imperial');
  assert.ok(alertsAt10Mi.length > 0);
  assert.ok(Math.abs(alertsAt10Mi[0].milesAhead - 29.13) < 1);
});

test('continuous projection measures exact cross-track distance to segment, not just nearest vertex', () => {
  // Two-vertex straight route 100 miles long; midpoint is 50 miles from both vertices, 0 meters off-route
  const base = makeLongTripBase(100, 5, 3);
  base.geometry = [base.fromCoord, base.toCoord];
  const startDate = new Date(base.fetchedAtMs);
  const route = evaluateRouteAtDeparture(base, startDate, 'imperial');

  const midLon = (base.fromCoord.lon + base.toCoord.lon) / 2;
  const progress = locateOnRoute({ lat: 40, lon: midLon }, route, startDate, 'imperial');
  assert.equal(progress.isOffRoute, false);
  assert.ok(progress.offRouteMeters < 50);
  assert.ok(Math.abs(progress.distanceTraveledMiles - 50) < 0.5);
});
