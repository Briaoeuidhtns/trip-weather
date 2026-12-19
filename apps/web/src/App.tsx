import { lazy, Suspense, type FormEvent, useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronRight,
  Clock,
  CloudRain,
  Compass,
  ExternalLink,
  Eye,
  Info,
  LocateFixed,
  Mountain,
  RotateCcw,
  Sparkles,
  Sun,
  Wind,
} from 'lucide-react';
import {
  buildGoogleMapsNavUrl,
  buildRouteWeather,
  currentDateTimeLocal,
  distanceFromStartMiles,
  DRIVING_SCORE_EXPLANATION,
  evaluateRouteAtDeparture,
  FAR_FROM_START_MILES,
  formatDateTimeLocal,
  formatDayTime,
  formatDistance,
  formatDuration,
  formatElevation,
  formatOffsetLabel,
  formatSpeed,
  formatTemp,
  formatTime,
  formatVisibility,
  labelPlace,
  msUntilNextMinute,
  parseDateTimeLocal,
  parseGoogleMapsUrl,
  searchLocations,
  type GeocodeResult,
  type MapLayer,
  type UnitSystem,
} from '@trip-weather/core';
import { LivingSkyRibbon } from './components/LivingSkyRibbon';
import { RouteMap } from './components/RouteMap';
import { WeatherGlyph } from './components/WeatherGlyph';
import { WindshieldCompass } from './components/WindshieldCompass';

const WeatherCharts = lazy(() => import('./components/WeatherCharts'));

const DEFAULT_FROM = 'Denver, CO';

const SAMPLE_DRIVES = [
  { label: 'Denver → Moab', from: 'Denver, CO', to: 'Moab, UT' },
  { label: 'Seattle → Bend', from: 'Seattle, WA', to: 'Bend, OR' },
  { label: 'San Francisco → Lake Tahoe', from: 'San Francisco, CA', to: 'South Lake Tahoe, CA' },
];

type AppSearch = {
  from?: string;
  to?: string;
  departAt?: string;
  units?: UnitSystem;
};

export function validateAppSearch(search: Record<string, unknown>): AppSearch {
  return {
    from: stringSearchParam(search.from),
    to: stringSearchParam(search.to),
    departAt: stringSearchParam(search.departAt),
    units: search.units === 'metric' ? 'metric' : search.units === 'imperial' ? 'imperial' : undefined,
  };
}

export default function App() {
  const search = useSearch({ from: '/' });
  const navigate = useNavigate({ from: '/' });

  const [from, setFrom] = useState(search.from ?? '');
  const [to, setTo] = useState(search.to ?? '');
  const [departAt, setDepartAt] = useState(search.departAt ?? currentDateTimeLocal());
  const [hasChangedDepartAt, setHasChangedDepartAt] = useState(search.departAt !== undefined);
  const [units, setUnits] = useState<UnitSystem>(search.units ?? 'imperial');
  const [locatingField, setLocatingField] = useState<'from' | 'to' | null>(null);
  const [userCoord, setUserCoord] = useState<{ lat: number; lon: number; label: string } | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [mapLayer, setMapLayer] = useState<MapLayer>('temp');
  const [previewOffsetHours, setPreviewOffsetHours] = useState(0);
  const [showScoreTooltip, setShowScoreTooltip] = useState(false);
  const [importNotice, setImportNotice] = useState('');
  const [farWarning, setFarWarning] = useState<{ milesAway: number; currentLabel: string } | null>(null);

  const submittedRoute =
    search.from && search.to
      ? {
          from: search.from,
          to: search.to,
          departAt: search.departAt ?? departAt,
          autoDepartAt: search.departAt === undefined,
        }
      : null;

  const routeWeatherKey = submittedRoute
    ? ['route-weather', submittedRoute.from, submittedRoute.to, submittedRoute.autoDepartAt ? 'auto' : submittedRoute.departAt]
    : ['route-weather'];

  const routeWeatherQuery = useQuery({
    queryKey: routeWeatherKey,
    queryFn: async () => {
      if (!submittedRoute) throw new Error('Route search is missing.');
      return buildRouteWeather(
        submittedRoute.from,
        submittedRoute.to,
        parseDateTimeLocal(submittedRoute.departAt),
        units,
      );
    },
    enabled: submittedRoute !== null,
    placeholderData: keepPreviousData,
    staleTime: 10 * 60_000,
  });

  // Locally re-evaluate when user clicks a "Best time to leave" offset or switches units (zero network calls!)
  const activeRoute = useMemo(() => {
    const raw = routeWeatherQuery.data;
    if (!raw) return null;
    if (previewOffsetHours === 0) {
      return evaluateRouteAtDeparture(raw.base, raw.departAt, units);
    }
    const shifted = new Date(raw.departAt.getTime() + previewOffsetHours * 3_600_000);
    return evaluateRouteAtDeparture(raw.base, shifted, units);
  }, [previewOffsetHours, routeWeatherQuery.data, units]);

  const error = routeWeatherQuery.error instanceof Error ? routeWeatherQuery.error.message : '';
  const isAutoRefresh = Boolean(
    submittedRoute?.autoDepartAt && activeRoute && routeWeatherQuery.isFetching && !routeWeatherQuery.isPlaceholderData,
  );
  const isPlanning = routeWeatherQuery.isFetching && !isAutoRefresh;
  const showSkeleton = routeWeatherQuery.isPlaceholderData && routeWeatherQuery.isFetching;

  useEffect(() => {
    if (search.from !== undefined) setFrom(search.from);
    if (search.to !== undefined) setTo(search.to);
    setDepartAt(search.departAt ?? currentDateTimeLocal());
    setHasChangedDepartAt(search.departAt !== undefined);
    if (search.units) setUnits(search.units);
    setPreviewOffsetHours(0);
    setSelectedIndex(0);
    setFarWarning(null);
  }, [search.departAt, search.from, search.to, search.units]);

  // Default `From` to current location on load when no URL origin is provided
  useEffect(() => {
    if (!canUseGeolocation()) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        const label = `Current location (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`;
        setUserCoord({ lat: latitude, lon: longitude, label });
        if (!search.from) {
          setFrom((prev) => (prev.trim().length === 0 ? label : prev));
        }
      },
      () => {
        if (!search.from) {
          setFrom((prev) => (prev.trim().length === 0 ? DEFAULT_FROM : prev));
        }
      },
      { timeout: 6000 },
    );
  }, []);

  useEffect(() => {
    if (hasChangedDepartAt) return;
    const updateDepartAt = () => setDepartAt(currentDateTimeLocal());
    updateDepartAt();
    let interval: number | undefined;
    const timeout = window.setTimeout(() => {
      updateDepartAt();
      interval = window.setInterval(updateDepartAt, 60_000);
    }, msUntilNextMinute());

    return () => {
      window.clearTimeout(timeout);
      if (interval !== undefined) window.clearInterval(interval);
    };
  }, [hasChangedDepartAt]);

  // Clamp selectedIndex if point count changes
  useEffect(() => {
    if (activeRoute && selectedIndex >= activeRoute.points.length) {
      setSelectedIndex(0);
    }
  }, [activeRoute, selectedIndex]);

  function planTrip(nextFrom: string, nextTo: string, nextDepartAt?: string, nextUnits: UnitSystem = units) {
    setPreviewOffsetHours(0);
    setImportNotice('');
    void navigate({
      search: {
        from: nextFrom.trim(),
        to: nextTo.trim(),
        departAt: nextDepartAt,
        units: nextUnits === 'metric' ? 'metric' : undefined,
      },
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    planTrip(from, to, hasChangedDepartAt ? departAt : undefined, units);
  }

  function handleLocationInputChange(field: 'from' | 'to', value: string) {
    // Auto-detect pasted Google Maps directions links!
    if (/https?:\/\/.*(google\.|maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(value)) {
      const parsed = parseGoogleMapsUrl(value.trim());
      if (parsed && (parsed.from || parsed.to)) {
        if (parsed.from) setFrom(parsed.from);
        if (parsed.to) setTo(parsed.to);
        setImportNotice('Imported route from Google Maps link.');
        return;
      }
    }
    if (field === 'from') setFrom(value);
    else setTo(value);
  }

  function swapLocations() {
    setFrom(to);
    setTo(from);
  }

  function applyQuickDepart(preset: 'now' | '+2h' | 'tomorrow8am') {
    if (preset === 'now') {
      setHasChangedDepartAt(false);
      setDepartAt(currentDateTimeLocal());
      return;
    }
    const target = new Date();
    if (preset === '+2h') {
      target.setHours(target.getHours() + 2);
    } else {
      target.setDate(target.getDate() + 1);
      target.setHours(8, 0, 0, 0);
    }
    setHasChangedDepartAt(true);
    setDepartAt(formatDateTimeLocal(target));
  }

  function useCurrentLocation(field: 'from' | 'to') {
    if (!canUseGeolocation()) return;

    setLocatingField(field);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        const label = `Current location (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`;
        setUserCoord({ lat: latitude, lon: longitude, label });
        if (field === 'from') setFrom(label);
        else setTo(label);
        setLocatingField(null);
      },
      () => setLocatingField(null),
    );
  }

  function handleOpenGoogleMapsClick(event: React.MouseEvent<HTMLAnchorElement>) {
    if (!activeRoute || !userCoord) return;
    const milesAway = distanceFromStartMiles(userCoord, activeRoute);
    if (milesAway > FAR_FROM_START_MILES && !farWarning) {
      event.preventDefault();
      setFarWarning({ milesAway, currentLabel: userCoord.label });
    }
  }

  function toggleUnits(next: UnitSystem) {
    setUnits(next);
    if (submittedRoute) {
      void navigate({
        search: {
          ...search,
          units: next === 'metric' ? 'metric' : undefined,
        },
        replace: true,
      });
    }
  }

  const selectedPoint = activeRoute ? activeRoute.points[selectedIndex] ?? activeRoute.points[0] : null;
  const googleMapsUrl = activeRoute ? buildGoogleMapsNavUrl(activeRoute, { startNavigation: true }) : null;

  return (
    <div className="page-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <WeatherGlyph kind="partly-cloudy" isDay size={30} />
          </span>
          <div>
            <h1>Trip Weather</h1>
            <p className="brand-sub">Forecast along your actual drive time</p>
          </div>
        </div>

        <div className="topbar-actions">
          <div className="unit-switch" role="group" aria-label="Units">
            <button
              type="button"
              className={units === 'imperial' ? 'is-active' : undefined}
              onClick={() => toggleUnits('imperial')}
            >
              °F
            </button>
            <button
              type="button"
              className={units === 'metric' ? 'is-active' : undefined}
              onClick={() => toggleUnits('metric')}
            >
              °C
            </button>
          </div>

          {googleMapsUrl ? (
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="gmaps-btn"
              onClick={handleOpenGoogleMapsClick}
              title="Opens this same highway corridor in Google Maps"
            >
              <span>Open in Google Maps</span>
              <ExternalLink size={15} />
            </a>
          ) : null}
        </div>
      </header>

      <main className="main-content">
        <form className="planner-card" onSubmit={submit}>
          <div className="planner-fields">
            <div className="field-group">
              <label htmlFor="from-location">From</label>
              <LocationInput
                id="from-location"
                value={from}
                onChange={(val) => handleLocationInputChange('from', val)}
                placeholder="City or paste Google Maps URL"
                onUseCurrentLocation={() => useCurrentLocation('from')}
                isLocating={locatingField === 'from'}
              />
            </div>

            <button
              type="button"
              className="swap-btn"
              onClick={swapLocations}
              aria-label="Swap start and destination"
              title="Swap start and destination"
            >
              <ArrowLeftRight size={16} />
            </button>

            <div className="field-group">
              <label htmlFor="to-location">To</label>
              <LocationInput
                id="to-location"
                value={to}
                onChange={(val) => handleLocationInputChange('to', val)}
                placeholder="Where are you headed?"
                onUseCurrentLocation={() => useCurrentLocation('to')}
                isLocating={locatingField === 'to'}
              />
            </div>

            <div className="field-group field-depart">
              <label htmlFor="depart-at">Leave at</label>
              <div className="date-field">
                <input
                  id="depart-at"
                  type="datetime-local"
                  value={departAt}
                  onChange={(e) => {
                    setHasChangedDepartAt(true);
                    setDepartAt(e.target.value);
                  }}
                  required
                />
                <button
                  type="button"
                  className="field-icon-btn"
                  onClick={() => applyQuickDepart('now')}
                  aria-label="Reset departure to now"
                  title="Reset to now"
                >
                  <RotateCcw size={14} />
                </button>
              </div>
            </div>

            <button type="submit" className="primary-btn" disabled={isPlanning}>
              {isPlanning ? 'Checking route...' : 'Check weather'}
            </button>
          </div>

          <div className="planner-footer">
            <div className="quick-chips">
              <span className="quick-label">Depart:</span>
              <button type="button" className="chip-btn" onClick={() => applyQuickDepart('now')}>
                Now
              </button>
              <button type="button" className="chip-btn" onClick={() => applyQuickDepart('+2h')}>
                In 2 hrs
              </button>
              <button type="button" className="chip-btn" onClick={() => applyQuickDepart('tomorrow8am')}>
                Tomorrow 8 AM
              </button>
            </div>
            <span className="planner-tip">Tip: paste a Google Maps directions link into either box</span>
          </div>
        </form>

        {importNotice ? <div className="notice-banner">{importNotice}</div> : null}

        {farWarning && activeRoute && googleMapsUrl ? (
          <div className="warn-banner" role="alert">
            <AlertTriangle size={18} />
            <span>
              You&apos;re about {formatDistance(farWarning.milesAway, units)} from {activeRoute.fromLabel}.
            </span>
            <div className="warn-actions">
              <button
                type="button"
                className="chip-btn"
                onClick={() => {
                  setFarWarning(null);
                  planTrip(farWarning.currentLabel, activeRoute.toLabel, undefined, units);
                }}
              >
                Re-plan from here
              </button>
              <a
                href={googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="chip-btn"
                onClick={() => setFarWarning(null)}
              >
                Open Maps anyway
              </a>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="error-banner" role="alert">
            <AlertTriangle size={18} />
            <span>{error}</span>
          </div>
        ) : null}

        {!submittedRoute && !activeRoute && !isPlanning ? (
          <section className="empty-state">
            <div className="empty-sky-preview" aria-hidden="true">
              <WeatherGlyph kind="clear" isDay size={40} />
              <WeatherGlyph kind="partly-cloudy" isDay size={40} />
              <WeatherGlyph kind="rain" isDay size={40} />
              <WeatherGlyph kind="clear" isDay={false} size={36} />
            </div>
            <h2>Plan a drive to see its sky</h2>
            <p>
              See how temperature, rain, low-sun glare, and crosswinds change at the exact time you reach each stretch.
            </p>
            <div className="sample-drives">
              {SAMPLE_DRIVES.map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  className="sample-pill"
                  onClick={() => planTrip(sample.from, sample.to, undefined, units)}
                >
                  {sample.label}
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {showSkeleton || (isPlanning && !activeRoute) ? <LoadingRibbonSkeleton /> : null}

        {!showSkeleton && activeRoute && selectedPoint ? (
          <div className="trip-workspace">
            {/* Route Header + Plain-English Callouts */}
            <section className="briefing-section">
              <div className="route-headline">
                <div>
                  <h2>
                    {activeRoute.fromLabel} <span className="route-arrow">→</span> {activeRoute.toLabel}
                  </h2>
                  <p className="route-meta">
                    <span className="mono">{formatDistance(activeRoute.totalMiles, units)}</span>
                    <span>·</span>
                    <span className="mono">{formatDuration(activeRoute.totalMinutes)}</span>
                    <span>·</span>
                    <span>
                      Leaving {formatDayTime(activeRoute.departAt)}
                      {previewOffsetHours !== 0 ? ` (${formatOffsetLabel(previewOffsetHours)} preview)` : ''}
                    </span>
                  </p>
                </div>

                {previewOffsetHours !== 0 ? (
                  <button
                    type="button"
                    className="commit-shift-btn"
                    onClick={() => {
                      const next = formatDateTimeLocal(activeRoute.departAt);
                      setHasChangedDepartAt(true);
                      setDepartAt(next);
                      planTrip(from, to, next, units);
                    }}
                  >
                    Lock in {formatTime(activeRoute.departAt)} departure
                  </button>
                ) : null}
              </div>

              <div className="callout-grid">
                {activeRoute.callouts.map((callout) => {
                  const isInteractive =
                    typeof callout.pointIndex === 'number' ||
                    typeof callout.recommendedOffsetHours === 'number';
                  const actionHint =
                    typeof callout.pointIndex === 'number'
                      ? 'View'
                      : typeof callout.recommendedOffsetHours === 'number'
                        ? 'Preview'
                        : null;
                  return (
                    <button
                      key={callout.id}
                      type="button"
                      disabled={!isInteractive}
                      className={`callout-pill severity-${callout.severity}${isInteractive ? ' is-interactive' : ''}`}
                      onClick={() => {
                        if (typeof callout.pointIndex === 'number') {
                          setSelectedIndex(callout.pointIndex);
                        } else if (typeof callout.recommendedOffsetHours === 'number') {
                          setPreviewOffsetHours(callout.recommendedOffsetHours);
                        }
                      }}
                    >
                      <div className="callout-title">
                        {callout.kind === 'timing' ? <Sparkles size={15} /> : null}
                        {callout.kind === 'rain' ? <CloudRain size={15} /> : null}
                        {callout.kind === 'glare' ? <Sun size={15} /> : null}
                        {callout.kind === 'wind' ? <Wind size={15} /> : null}
                        <strong>{callout.title}</strong>
                        {actionHint ? (
                          <span className="callout-action-hint">
                            {actionHint}
                            <ChevronRight size={13} />
                          </span>
                        ) : null}
                      </div>
                      <p>{callout.detail}</p>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* The Living Sky Ribbon */}
            <LivingSkyRibbon
              points={activeRoute.points}
              selectedIndex={selectedIndex}
              onSelectIndex={setSelectedIndex}
              units={units}
            />

            {/* Best Time to Leave Strip (computed locally from cached 7-day data!) */}
            {activeRoute.departureOptions.length > 1 ? (
              <section className="card timing-strip">
                <div className="timing-header">
                  <div className="timing-title">
                    <Clock size={16} />
                    <h3>Compare departure times</h3>
                    <span className={`score-tooltip-wrap${showScoreTooltip ? ' is-open' : ''}`}>
                      <button
                        type="button"
                        className="score-info-btn"
                        aria-expanded={showScoreTooltip}
                        aria-describedby="driving-score-tooltip"
                        onClick={() => setShowScoreTooltip((open) => !open)}
                      >
                        <Info size={13} />
                        <span>Driving score</span>
                      </button>
                      <span
                        id="driving-score-tooltip"
                        role="tooltip"
                        className="score-tooltip-popover"
                      >
                        {DRIVING_SCORE_EXPLANATION}
                      </span>
                    </span>
                  </div>
                  <span className="card-sub">Instant preview — pick a departure time to compare conditions</span>
                </div>
                <div className="timing-options">
                  {activeRoute.departureOptions.map((opt) => {
                    const isSelected = opt.offsetHours === previewOffsetHours;
                    return (
                      <button
                        key={opt.offsetHours}
                        type="button"
                        className={`timing-pill${isSelected ? ' is-selected' : ''}${opt.isRecommended ? ' is-best' : ''}`}
                        onClick={() => setPreviewOffsetHours(opt.offsetHours)}
                      >
                        <div className="timing-pill-top">
                          <span className="timing-offset">{formatOffsetLabel(opt.offsetHours)}</span>
                          {opt.isRecommended ? (
                            <span className="best-badge">Best</span>
                          ) : (
                            <span className="timing-score mono">{opt.score}/100</span>
                          )}
                        </div>
                        <div className="timing-pill-mid">
                          <WeatherGlyph kind={opt.dominantKind} isDay size={24} />
                          <strong className="mono">{formatTime(opt.departAt)}</strong>
                        </div>
                        <div className="timing-pill-meta mono">
                          <span>{opt.peakPrecip}% rain</span>
                          <span>·</span>
                          <span>
                            {formatTemp(opt.minTemp, units, false)}–{formatTemp(opt.maxTemp, units, false)}
                          </span>
                        </div>
                        {opt.isRecommended ? (
                          <span className="timing-score-best mono">Score {opt.score}/100</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* Spotlight + Route Map side by side */}
            <section className="spotlight-grid">
              <article className="card spotlight-card">
                <div className="spotlight-top">
                  <div className="spotlight-primary">
                    <WeatherGlyph kind={selectedPoint.weatherKind} isDay={selectedPoint.isDay} size={56} />
                    <div>
                      <span className="spotlight-stop">
                        {selectedPoint.label} · {formatDayTime(selectedPoint.eta)}
                      </span>
                      <div className="spotlight-temp-row">
                        <strong className="spotlight-temp mono">{formatTemp(selectedPoint.temperature, units)}</strong>
                        <span className="spotlight-cond">
                          {selectedPoint.weatherLabel} · Feels {formatTemp(selectedPoint.apparentTemperature, units)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="stat-chips">
                  <div className="stat-chip">
                    <CloudRain size={15} />
                    <span>Rain chance</span>
                    <strong className="mono">{selectedPoint.precipitationProbability}%</strong>
                  </div>
                  <div className="stat-chip">
                    <Mountain size={15} />
                    <span>Elevation</span>
                    <strong className="mono">{formatElevation(selectedPoint.elevationFeet, units)}</strong>
                  </div>
                  <div className="stat-chip">
                    <Eye size={15} />
                    <span>Visibility</span>
                    <strong className="mono">{formatVisibility(selectedPoint.visibilityMeters, units)}</strong>
                  </div>
                  <div className="stat-chip">
                    <Compass size={15} />
                    <span>Clouds</span>
                    <strong className="mono">{selectedPoint.cloudCover}%</strong>
                  </div>
                </div>

                <WindshieldCompass point={selectedPoint} units={units} />
              </article>

              <RouteMap
                route={activeRoute}
                selectedIndex={selectedIndex}
                onSelectIndex={setSelectedIndex}
                layer={mapLayer}
                onChangeLayer={setMapLayer}
                units={units}
              />
            </section>

            {/* Forecast Curves */}
            <Suspense fallback={<div className="card chart-fallback">Loading forecast curves...</div>}>
              <WeatherCharts points={activeRoute.points} selectedIndex={selectedIndex} units={units} />
            </Suspense>

            {/* Clickable Stop-by-Stop Itinerary */}
            <section className="card itinerary-card">
              <div className="card-header">
                <div>
                  <h3>Stop-by-stop forecast</h3>
                  <p className="card-sub">Click any row to highlight it on the sky timeline and map</p>
                </div>
              </div>
              <div className="table-wrap">
                <table className="itinerary-table">
                  <thead>
                    <tr>
                      <th>Stop</th>
                      <th>ETA</th>
                      <th>Sky</th>
                      <th>Temp</th>
                      <th>Rain</th>
                      <th>Sun &amp; Glare</th>
                      <th>Wind</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRoute.points.map((point, idx) => (
                      <tr
                        key={`${point.lat}-${point.lon}-${idx}`}
                        className={idx === selectedIndex ? 'is-selected' : undefined}
                        onClick={() => setSelectedIndex(idx)}
                      >
                        <th scope="row">
                          <span className="sky-swatch" style={{ background: point.skyColors[0] }} />
                          {point.label}
                        </th>
                        <td className="mono">{formatTime(point.eta)}</td>
                        <td>
                          <span className="inline-sky">
                            <WeatherGlyph kind={point.weatherKind} isDay={point.isDay} size={22} />
                            {point.weatherLabel}
                          </span>
                        </td>
                        <td className="mono strong-cell">{formatTemp(point.temperature, units)}</td>
                        <td className="mono">{point.precipitationProbability}%</td>
                        <td>
                          {point.isDay ? `${point.sunDirection} · ${point.glareRisk}%` : 'Night'}
                        </td>
                        <td className="mono">{formatSpeed(point.windGusts, units)} gusts</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        ) : null}
      </main>

      <footer className="site-footer">
        <span>
          Forecasts via Open-Meteo · Driving routes via OSRM · Map tiles via OpenStreetMap ·{' '}
          <a href="/privacy">Privacy Policy</a>
        </span>
      </footer>
    </div>
  );
}

function LoadingRibbonSkeleton() {
  return (
    <section className="skeleton-wrap" aria-label="Loading route weather" aria-busy="true">
      <div className="skeleton-block skeleton-ribbon" />
      <div className="skeleton-grid">
        <div className="skeleton-block skeleton-tall" />
        <div className="skeleton-block skeleton-tall" />
      </div>
    </section>
  );
}

function LocationInput({
  id,
  value,
  onChange,
  placeholder,
  onUseCurrentLocation,
  isLocating = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onUseCurrentLocation?: () => void;
  isLocating?: boolean;
}) {
  const [suggestions, setSuggestions] = useState<GeocodeResult[]>([]);
  const [isFocused, setIsFocused] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!isFocused || value.trim().length < 2 || /^https?:\/\//i.test(value.trim())) {
      setSuggestions([]);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    let isActive = true;
    const timeout = window.setTimeout(() => {
      setIsLoading(true);
      searchLocations(value, controller.signal)
        .then((results) => {
          if (isActive) setSuggestions(results);
        })
        .catch((caught) => {
          if (isActive && !(caught instanceof DOMException && caught.name === 'AbortError')) {
            setSuggestions([]);
          }
        })
        .finally(() => {
          if (isActive) setIsLoading(false);
        });
    }, 220);

    return () => {
      isActive = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [isFocused, value]);

  const showSuggestions = isFocused && (isLoading || suggestions.length > 0);

  return (
    <div className="location-field">
      <input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={(event) => {
          setIsFocused(true);
          event.currentTarget.select();
        }}
        onBlur={() => setIsFocused(false)}
        placeholder={placeholder}
        autoComplete="off"
        aria-autocomplete="list"
        aria-controls={`${id}-suggestions`}
        aria-expanded={showSuggestions}
        role="combobox"
        required
      />
      {onUseCurrentLocation ? (
        <button
          aria-label="Use current location"
          className="field-icon-btn"
          disabled={isLocating || !canUseGeolocation()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onUseCurrentLocation}
          title="Use current location"
          type="button"
        >
          <LocateFixed size={14} />
        </button>
      ) : null}
      {showSuggestions ? (
        <div className="suggestions-menu" id={`${id}-suggestions`} role="listbox">
          {isLoading && suggestions.length === 0 ? <div className="suggestion-status">Searching...</div> : null}
          {suggestions.map((place) => {
            const label = labelPlace(place);
            return (
              <button
                className="suggestion-item"
                key={place.id}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(label);
                  setIsFocused(false);
                }}
                role="option"
                type="button"
              >
                <span>{place.name}</span>
                <small>{[place.admin1, place.country].filter(Boolean).join(', ')}</small>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function canUseGeolocation() {
  return typeof navigator !== 'undefined' && Boolean(navigator.geolocation);
}

function stringSearchParam(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
