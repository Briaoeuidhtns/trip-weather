import { Link } from '@tanstack/react-router';
import { ChevronRight, Clock, CloudRain, Mountain, Wind } from 'lucide-react';
import {
  formatDayTime,
  formatDistance,
  formatElevation,
  formatOffsetLabel,
  formatSpeed,
  formatTemp,
  formatTime,
  isSameDepartureMinute,
} from '@trip-weather/core';
import { LivingSkyRibbon } from '../components/LivingSkyRibbon';
import { RouteMap } from '../components/RouteMap';
import { SubpageHeader } from '../components/SubpageHeader';
import { WeatherGlyph } from '../components/WeatherGlyph';
import { useTrip } from '../state/TripContext';

export default function MapPage() {
  const {
    search,
    activeRoute,
    committedDepartAt,
    isPreviewing,
    setPreviewDepartAt,
    selectedIndex,
    selectedPoint,
    setSelectedIndex,
    mapLayer,
    setMapLayer,
    commitPreviewDeparture,
    units,
    isPlanning,
    showSkeleton,
  } = useTrip();

  return (
    <div className="page-shell">
      <SubpageHeader title="Interactive Route Map" />

      {showSkeleton || !activeRoute || !selectedPoint ? (
        <section className="card subpage-empty">
          <p>
            {showSkeleton || isPlanning
              ? 'Loading route map...'
              : 'Plan a drive on the overview page to explore the full route map.'}
          </p>
          <Link to="/" search={search} className="primary-btn subpage-empty-btn">
            Back to planner
          </Link>
        </section>
      ) : (
        <div className="stack-lg">
          {activeRoute.departureOptions.length > 1 ? (
            <div className="offset-strip" role="group" aria-label="Departure time shift">
              {activeRoute.departureOptions.map((opt) => {
                const isSelected = isSameDepartureMinute(opt.departAt, activeRoute.departAt);
                return (
                  <button
                    key={opt.offsetHours}
                    type="button"
                    className={`filter-pill${isSelected ? ' is-active' : ''}`}
                    onClick={() =>
                      setPreviewDepartAt(
                        isSameDepartureMinute(opt.departAt, committedDepartAt) ? null : opt.departAt,
                      )
                    }
                  >
                    <span>
                      {formatOffsetLabel(opt.offsetHours)} · {formatTime(opt.departAt)}
                    </span>
                    {opt.isRecommended ? <span className="best-badge">Best</span> : null}
                  </button>
                );
              })}
              {isPreviewing ? (
                <button type="button" className="commit-shift-btn" onClick={commitPreviewDeparture}>
                  <Clock size={14} />
                  <span>Lock {formatDayTime(activeRoute.departAt)}</span>
                </button>
              ) : null}
            </div>
          ) : null}

          <RouteMap
            route={activeRoute}
            selectedIndex={selectedIndex}
            onSelectIndex={setSelectedIndex}
            layer={mapLayer}
            onChangeLayer={setMapLayer}
            units={units}
            fullHeight
            showLegend
          />

          {/* Non-overlapping Docked Scrubber + Selected Stop Summary */}
          <div className="map-footer-grid">
            <section className="card">
              <LivingSkyRibbon
                points={activeRoute.points}
                selectedIndex={selectedIndex}
                onSelectIndex={setSelectedIndex}
                units={units}
                compact
                label={`Scrub drive · ${selectedPoint.label}`}
                trailingLabel={`${formatDistance(selectedPoint.distanceMiles, units)} / ${formatDistance(activeRoute.totalMiles, units)}`}
              />
            </section>

            <section className="card map-stop-summary">
              <div className="spotlight-primary">
                <WeatherGlyph kind={selectedPoint.weatherKind} isDay={selectedPoint.isDay} size={46} />
                <div>
                  <span className="spotlight-stop">
                    {selectedPoint.label} · {formatDayTime(selectedPoint.eta)}
                  </span>
                  <div className="spotlight-temp-row">
                    <strong className="mono map-stop-temp">{formatTemp(selectedPoint.temperature, units)}</strong>
                    <span className="spotlight-cond">{selectedPoint.weatherLabel}</span>
                  </div>
                </div>
              </div>

              <div className="map-stop-chips">
                <span className="mini-chip">
                  <CloudRain size={13} /> {selectedPoint.precipitationProbability}%
                </span>
                <span className="mini-chip">
                  <Wind size={13} /> {formatSpeed(selectedPoint.windGusts, units)}
                </span>
                <span className="mini-chip">
                  <Mountain size={13} /> {formatElevation(selectedPoint.elevationFeet, units)}
                </span>
              </div>

              <Link
                to="/stops/$index"
                params={{ index: String(selectedIndex) }}
                search={search}
                className="secondary-action-btn"
              >
                <span>Open Stop Deep-Dive (±6h)</span>
                <ChevronRight size={15} />
              </Link>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
