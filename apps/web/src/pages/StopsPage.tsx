import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Compass,
  Eye,
  Map as MapIcon,
  Mountain,
  Snowflake,
  Wind,
} from 'lucide-react';
import {
  buildStopHourlyWindow,
  clampStopIndex,
  formatCompassBearing,
  formatDayTime,
  formatDistance,
  formatElevation,
  formatPrecipitation,
  formatSnowfall,
  formatSpeed,
  formatTemp,
  formatTime,
  formatVisibility,
  getStopHazardBadge,
} from '@trip-weather/core';
import { SubpageHeader } from '../components/SubpageHeader';
import { WeatherGlyph } from '../components/WeatherGlyph';
import { WindshieldCompass } from '../components/WindshieldCompass';
import { useTrip } from '../state/TripContext';

export default function StopsPage() {
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { index?: string };
  const { search, activeRoute, selectedIndex, setSelectedIndex, units, isPlanning, showSkeleton } = useTrip();

  const paramIndex = params.index !== undefined ? Number(params.index) : undefined;
  const activeIndex = activeRoute
    ? clampStopIndex(Number.isFinite(paramIndex) ? paramIndex : selectedIndex, activeRoute.points.length)
    : 0;

  const [pickedOffset, setPickedOffset] = useState(0);

  useEffect(() => {
    if (activeRoute && activeIndex !== selectedIndex) {
      setSelectedIndex(activeIndex);
    }
    setPickedOffset(0);
  }, [activeIndex, activeRoute]);

  const basePoint = activeRoute ? activeRoute.points[activeIndex] ?? activeRoute.points[0] : null;

  const hourlyWindow = useMemo(() => {
    if (!activeRoute || !basePoint) return [];
    return buildStopHourlyWindow(activeRoute.base, activeIndex, basePoint.eta, 6);
  }, [activeIndex, activeRoute, basePoint]);

  const activeSample = useMemo(
    () => hourlyWindow.find((h) => h.offsetHours === pickedOffset) ?? hourlyWindow.find((h) => h.isEta) ?? null,
    [hourlyWindow, pickedOffset],
  );

  const displayPoint = activeSample?.point ?? basePoint;
  const pointCount = activeRoute?.points.length ?? 0;

  function goToStop(idx: number) {
    if (!activeRoute) return;
    const clamped = clampStopIndex(idx, activeRoute.points.length);
    setSelectedIndex(clamped);
    setPickedOffset(0);
    void navigate({
      to: '/stops/$index',
      params: { index: String(clamped) },
      search: {
        ...search,
        stop: clamped === 0 ? undefined : clamped,
      },
      replace: true,
    });
  }

  return (
    <div className="page-shell">
      <SubpageHeader
        title="Stop Deep-Dive & Roadbook"
        actions={
          activeRoute ? (
            <div className="stop-stepper-group">
              <button
                type="button"
                className="back-link-btn"
                disabled={activeIndex === 0}
                onClick={() => goToStop(activeIndex - 1)}
              >
                <ChevronLeft size={15} />
                <span>Prev</span>
              </button>
              <span className="mono stop-step-count">
                {activeIndex + 1}/{pointCount}
              </span>
              <button
                type="button"
                className="back-link-btn"
                disabled={activeIndex >= pointCount - 1}
                onClick={() => goToStop(activeIndex + 1)}
              >
                <span>Next</span>
                <ChevronRight size={15} />
              </button>
            </div>
          ) : null
        }
      />

      {showSkeleton || !activeRoute || !basePoint || !displayPoint ? (
        <section className="card subpage-empty">
          <p>
            {showSkeleton || isPlanning
              ? 'Loading route stops...'
              : 'Plan a drive on the overview page to inspect stop-by-stop weather.'}
          </p>
          <Link to="/" search={search} className="primary-btn subpage-empty-btn">
            Back to planner
          </Link>
        </section>
      ) : (
        <div className="stops-layout">
          {/* Left: Clickable Roadbook */}
          <aside className="card roadbook-panel">
            <div className="card-header">
              <div>
                <h3>All stops ({pointCount})</h3>
                <p className="card-sub">Select any stretch along your route</p>
              </div>
            </div>
            <div className="roadbook-list">
              {activeRoute.points.map((pt, idx) => {
                const badge = getStopHazardBadge(pt, units);
                return (
                  <button
                    key={`${pt.lat}-${pt.lon}-${idx}`}
                    type="button"
                    className={`roadbook-item${idx === activeIndex ? ' is-selected' : ''}`}
                    onClick={() => goToStop(idx)}
                  >
                    <span className="sky-swatch" style={{ background: pt.skyColors[0] }} />
                    <WeatherGlyph kind={pt.weatherKind} isDay={pt.isDay} size={26} />
                    <div className="roadbook-copy">
                      <strong>{pt.label}</strong>
                      <span className="mono">
                        {formatTime(pt.eta)} · {formatDistance(pt.distanceMiles, units)}
                      </span>
                    </div>
                    <div className="roadbook-right">
                      <strong className="mono">{formatTemp(pt.temperature, units)}</strong>
                      <span className={`hazard-badge tone-${badge.tone}`}>{badge.label}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right: Deep-Dive Inspector */}
          <div className="stack-lg">
            <section className="card">
              <div className="card-header">
                <div className="spotlight-primary">
                  <WeatherGlyph kind={displayPoint.weatherKind} isDay={displayPoint.isDay} size={56} />
                  <div>
                    <span className="spotlight-stop">
                      {displayPoint.label} · {formatDistance(displayPoint.distanceMiles, units)} in ·{' '}
                      {formatCompassBearing(displayPoint.bearing)}
                    </span>
                    <div className="spotlight-temp-row">
                      <strong className="spotlight-temp mono">{formatTemp(displayPoint.temperature, units)}</strong>
                      <span className="spotlight-cond">
                        {displayPoint.weatherLabel} · Feels {formatTemp(displayPoint.apparentTemperature, units)}
                      </span>
                    </div>
                    <p className="card-sub">
                      {formatDayTime(displayPoint.eta)}
                      {pickedOffset !== 0 ? ` (${pickedOffset > 0 ? `+${pickedOffset}h` : `${pickedOffset}h`} local preview)` : ''}
                    </p>
                  </div>
                </div>

                <Link to="/map" search={search} className="expand-pill-btn">
                  <MapIcon size={14} />
                  <span>Locate on map</span>
                </Link>
              </div>

              {displayPoint.freezingRisk ? (
                <div className="error-banner" role="alert">
                  <AlertTriangle size={16} />
                  <span>Freezing road risk — near or below freezing with precipitation expected along this stretch.</span>
                </div>
              ) : null}

              <div className="telemetry-grid-6">
                <div className="stat-chip">
                  <CloudRain size={15} />
                  <span>Precip</span>
                  <strong className="mono">
                    {displayPoint.precipitationProbability}% · {formatPrecipitation(displayPoint.precipitation, units)}
                  </strong>
                </div>
                <div className="stat-chip">
                  <Snowflake size={15} />
                  <span>Snowfall</span>
                  <strong className="mono">{formatSnowfall(displayPoint.snowfall, units)}</strong>
                </div>
                <div className="stat-chip">
                  <Wind size={15} />
                  <span>Crosswind</span>
                  <strong className="mono">{formatSpeed(displayPoint.crosswindSpeed, units)}</strong>
                </div>
                <div className="stat-chip">
                  <Mountain size={15} />
                  <span>Elevation</span>
                  <strong className="mono">{formatElevation(displayPoint.elevationFeet, units)}</strong>
                </div>
                <div className="stat-chip">
                  <Eye size={15} />
                  <span>Visibility</span>
                  <strong className="mono">{formatVisibility(displayPoint.visibilityMeters, units)}</strong>
                </div>
                <div className="stat-chip">
                  <Compass size={15} />
                  <span>Cloud cover</span>
                  <strong className="mono">{displayPoint.cloudCover}%</strong>
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <WindshieldCompass point={displayPoint} units={units} />
              </div>
            </section>

            {/* Local ±6h Hourly Timeline */}
            {hourlyWindow.length > 0 ? (
              <section className="card">
                <div className="card-header">
                  <div>
                    <h3>What if you reach {basePoint.label} earlier or later?</h3>
                    <p className="card-sub">
                      Click any hour to preview local conditions at this exact milepost (±6h around ETA)
                    </p>
                  </div>
                </div>
                <div className="hourly-local-strip">
                  {hourlyWindow.map((item) => {
                    const isPicked = item.offsetHours === pickedOffset;
                    const offsetTag = item.isEta
                      ? 'ETA'
                      : item.offsetHours > 0
                        ? `+${item.offsetHours}h`
                        : `${item.offsetHours}h`;
                    return (
                      <button
                        key={item.offsetHours}
                        type="button"
                        className={`local-hour-card${item.isEta ? ' is-eta' : ''}${isPicked ? ' is-picked' : ''}`}
                        onClick={() => setPickedOffset(item.offsetHours)}
                      >
                        <span className="local-hour-offset">{offsetTag}</span>
                        <span className="local-hour-time mono">{formatTime(item.time)}</span>
                        <WeatherGlyph kind={item.point.weatherKind} isDay={item.point.isDay} size={26} />
                        <strong className="mono">{formatTemp(item.point.temperature, units, false)}</strong>
                        <span className="local-hour-rain mono">{item.point.precipitationProbability}%</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : (
              <section className="card">
                <div className="error-banner" role="alert">
                  <AlertTriangle size={16} />
                  <span>
                    Hourly forecast data is unavailable for this stop&apos;s ETA (outside the 7-day forecast horizon or expired cache).
                  </span>
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
