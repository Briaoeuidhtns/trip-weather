import { useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Calendar, Check, Map as MapIcon, RotateCcw, Snowflake, Sparkles, Sun } from 'lucide-react';
import {
  applyDepartureFilters,
  buildDepartureMatrix,
  buildPointsForDeparture,
  buildScoreFactors,
  DEFAULT_DEPARTURE_FILTERS,
  formatDayTime,
  formatTemp,
  formatTime,
  getScoreTier,
  parseDateTimeLocal,
  resolveDepartureSelection,
  scoreRoutePoints,
  type DepartureFilters,
} from '@trip-weather/core';
import { LivingSkyRibbon } from '../components/LivingSkyRibbon';
import { SubpageHeader } from '../components/SubpageHeader';
import { WeatherGlyph } from '../components/WeatherGlyph';
import { useTrip } from '../state/TripContext';

export default function DeparturesPage() {
  const {
    search,
    activeRoute,
    committedDepartAt,
    autoDepartAtValue,
    units,
    commitDepartureDate,
    setPreviewDepartAt,
    isPlanning,
    showSkeleton,
  } = useTrip();

  const [filters, setFilters] = useState<DepartureFilters>(DEFAULT_DEPARTURE_FILTERS);

  // Matrix depends only on route base + current minute clock (NOT units or preview timestamp!)
  const rawMatrix = useMemo(() => {
    if (!activeRoute) return null;
    return buildDepartureMatrix(activeRoute.base, parseDateTimeLocal(autoDepartAtValue));
  }, [activeRoute?.base, autoDepartAtValue]);

  const matrix = useMemo(
    () => (rawMatrix ? applyDepartureFilters(rawMatrix, filters) : null),
    [filters, rawMatrix],
  );

  const [selectedDayIndex, setSelectedDayIndex] = useState(0);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);

  const { activeDay, selectedSlot } = useMemo(
    () =>
      matrix
        ? resolveDepartureSelection(matrix, selectedDayIndex, selectedSlotId)
        : { activeDay: null, selectedSlot: null },
    [matrix, selectedDayIndex, selectedSlotId],
  );

  // Keep state synced when route changes or active filters invalidate the current selection
  useEffect(() => {
    if (!selectedSlot) return;
    if (selectedSlotId !== selectedSlot.id) {
      setSelectedSlotId(selectedSlot.id);
      setSelectedDayIndex(selectedSlot.dayIndex);
    }
  }, [selectedSlot, selectedSlotId]);

  const committedPoints = useMemo(() => {
    if (!activeRoute) return null;
    return buildPointsForDeparture(activeRoute.base, committedDepartAt);
  }, [activeRoute?.base, committedDepartAt]);

  const committedSummary = useMemo(
    () => (committedPoints ? scoreRoutePoints(committedPoints) : null),
    [committedPoints],
  );

  const selectedPoints = useMemo(() => {
    if (!activeRoute || !selectedSlot) return null;
    return buildPointsForDeparture(activeRoute.base, selectedSlot.departAt);
  }, [activeRoute?.base, selectedSlot]);

  const selectedFactors = useMemo(
    () => (selectedSlot?.summary ? buildScoreFactors(selectedSlot.summary, units) : []),
    [selectedSlot?.summary, units],
  );

  function toggleFilter(key: keyof DepartureFilters) {
    setFilters((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function resetFilters() {
    setFilters(DEFAULT_DEPARTURE_FILTERS);
  }

  return (
    <div className="page-shell">
      <SubpageHeader title="7-Day Departure Planner" />

      {showSkeleton || !activeRoute || !matrix ? (
        <section className="card subpage-empty">
          <p>
            {showSkeleton || isPlanning
              ? 'Loading route forecast...'
              : 'Plan a drive on the overview page to explore 7-day departure windows.'}
          </p>
          <Link to="/" search={search} className="primary-btn subpage-empty-btn">
            Back to planner
          </Link>
        </section>
      ) : (
        <div className="stack-lg">
          <div className="filter-bar">
            <button
              type="button"
              className={`filter-pill${filters.avoidFreeze ? ' is-active' : ''}`}
              onClick={() => toggleFilter('avoidFreeze')}
            >
              <Snowflake size={14} />
              <span>Avoid freezing</span>
            </button>
            <button
              type="button"
              className={`filter-pill${filters.daylightOnly ? ' is-active' : ''}`}
              onClick={() => toggleFilter('daylightOnly')}
            >
              <Sun size={14} />
              <span>Daylight only</span>
            </button>
            <button
              type="button"
              className={`filter-pill${filters.lowGlare ? ' is-active' : ''}`}
              onClick={() => toggleFilter('lowGlare')}
            >
              <Sparkles size={14} />
              <span>Low glare</span>
            </button>
            {matrix.bestSlot ? (
              <button
                type="button"
                className="best-jump-pill"
                onClick={() => {
                  setSelectedDayIndex(matrix.bestSlot!.dayIndex);
                  setSelectedSlotId(matrix.bestSlot!.id);
                }}
              >
                Best: {matrix.days.find((d) => d.dayIndex === matrix.bestSlot!.dayIndex)?.dayLabel}{' '}
                {matrix.bestSlot.timeLabel} ({matrix.bestSlot.score}/100)
              </button>
            ) : matrix.hasActiveFilters ? (
              <button type="button" className="filter-pill" onClick={resetFilters}>
                <RotateCcw size={14} />
                <span>No matching windows · Reset</span>
              </button>
            ) : null}
          </div>

          <div className="departures-layout">
            {/* Desktop 7-Day Heatmap + Mobile Day-Tabs Picker */}
            <section className="card">
              <div className="card-header">
                <div>
                  <h3 className="inline-heading">
                    <Calendar size={16} />
                    <span>Departure score window</span>
                  </h3>
                  <p className="card-sub">
                    Computed locally from cached 7-day hourly forecasts (zero extra network calls)
                  </p>
                </div>
              </div>

              {/* Mobile-friendly Day Tabs + 4x2 Tile Grid (shown < 720px) */}
              <div className="dep-mobile-picker">
                <div className="dep-day-strip">
                  {matrix.days.map((day) => {
                    const isSelected = activeDay?.dayIndex === day.dayIndex;
                    return (
                      <button
                        key={day.dayIndex}
                        type="button"
                        className={`dep-day-pill${isSelected ? ' is-selected' : ''}`}
                        onClick={() => {
                          setSelectedDayIndex(day.dayIndex);
                          if (day.bestSlotId) setSelectedSlotId(day.bestSlotId);
                        }}
                      >
                        <strong>{day.dayLabel}</strong>
                        <span>{day.dateLabel}</span>
                        {day.bestScore !== null ? (
                          <em className={`mono score-tier-${getScoreTier(day.bestScore)}`}>
                            {day.bestScore}
                          </em>
                        ) : (
                          <em className="mono">—</em>
                        )}
                      </button>
                    );
                  })}
                </div>

                {activeDay ? (
                  <div className="dep-mobile-slots">
                    {activeDay.slots.map((slot) => {
                      const isSelected = selectedSlot?.id === slot.id;
                      const isDisabled = !slot.available || !slot.matchesFilters;
                      return (
                        <button
                          key={slot.id}
                          type="button"
                          disabled={isDisabled}
                          className={`hm-cell score-tier-${slot.tier}${isSelected ? ' is-selected' : ''}${slot.available && !slot.matchesFilters ? ' is-dimmed' : ''}${!slot.available ? ' is-disabled' : ''}`}
                          onClick={() => setSelectedSlotId(slot.id)}
                        >
                          <span className="hm-time">{slot.timeLabel}</span>
                          <strong className="mono hm-score">{slot.available ? slot.score : '—'}</strong>
                          <span className="hm-sub">
                            {!slot.available
                              ? ''
                              : !slot.matchesFilters
                                ? 'Filtered'
                                : slot.isBest
                                  ? 'Best'
                                  : `${slot.summary?.peakPrecip ?? 0}% rain`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              {/* Desktop Full 7-Day x 8-Hour Heatmap (shown >= 720px) */}
              <div className="dep-desktop-heatmap">
                <div className="heatmap-grid">
                  <div />
                  {matrix.days[0]?.slots.map((slot) => (
                    <div key={slot.hour} className="hm-col-head mono">
                      {slot.timeLabel}
                    </div>
                  ))}
                  {matrix.days.map((day) => (
                    <div key={day.dayIndex} className="hm-row-contents">
                      <div className="hm-day-label">
                        <strong>{day.dayLabel}</strong>
                        <span>{day.dateLabel}</span>
                      </div>
                      {day.slots.map((slot) => {
                        const isSelected = selectedSlot?.id === slot.id;
                        const isDisabled = !slot.available || !slot.matchesFilters;
                        return (
                          <button
                            key={slot.id}
                            type="button"
                            disabled={isDisabled}
                            className={`hm-cell score-tier-${slot.tier}${isSelected ? ' is-selected' : ''}${slot.available && !slot.matchesFilters ? ' is-dimmed' : ''}${!slot.available ? ' is-disabled' : ''}`}
                            onClick={() => {
                              setSelectedDayIndex(day.dayIndex);
                              setSelectedSlotId(slot.id);
                            }}
                          >
                            <strong className="mono hm-score">{slot.available ? slot.score : '—'}</strong>
                            <span className="hm-sub">
                              {!slot.available
                                ? ''
                                : !slot.matchesFilters
                                  ? 'Filtered'
                                  : slot.isBest
                                    ? 'Best'
                                    : `${slot.summary?.peakPrecip ?? 0}%`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Right Sticky Inspector */}
            {selectedSlot && selectedSlot.summary && selectedPoints && committedPoints ? (
              <aside className="card dep-inspector">
                <div className="inspector-head">
                  <div>
                    <h3>Leave {formatDayTime(selectedSlot.departAt)}</h3>
                    <p className="card-sub">
                      Arrive {formatTime(selectedSlot.arriveAt)} · {formatTemp(selectedSlot.summary.minTemp, units, false)}–
                      {formatTemp(selectedSlot.summary.maxTemp, units)}
                    </p>
                  </div>
                  <div className="inspector-score-box">
                    <WeatherGlyph kind={selectedSlot.dominantKind} isDay={!selectedSlot.summary.hasNightDriving} size={28} />
                    <strong className="mono">{selectedSlot.score}/100</strong>
                  </div>
                </div>

                <div className="factor-list">
                  <span className="section-kicker">Driving score factors</span>
                  {selectedFactors.map((f) => (
                    <div key={f.key} className="factor-row">
                      <span className="factor-name">{f.label}</span>
                      <div className="factor-track">
                        <div className="factor-fill" style={{ width: `${Math.max(4, f.severityPct)}%`, background: f.color }} />
                      </div>
                      <span className="factor-val mono">{f.valueLabel}</span>
                    </div>
                  ))}
                </div>

                <div className="sky-compare-stack">
                  <span className="section-kicker">Sky comparison</span>
                  <LivingSkyRibbon
                    points={committedPoints}
                    selectedIndex={0}
                    units={units}
                    compact
                    label={`Current plan (${formatDayTime(committedDepartAt)})`}
                    trailingLabel={committedSummary ? `${committedSummary.score}/100` : undefined}
                  />
                  <LivingSkyRibbon
                    points={selectedPoints}
                    selectedIndex={0}
                    units={units}
                    compact
                    label={`Selected (${formatDayTime(selectedSlot.departAt)})`}
                    trailingLabel={`${selectedSlot.score}/100`}
                  />
                </div>

                <div className="inspector-actions">
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => commitDepartureDate(selectedSlot.departAt, true)}
                  >
                    <Check size={15} />
                    <span>Lock in {formatDayTime(selectedSlot.departAt)}</span>
                  </button>
                  <button
                    type="button"
                    className="secondary-action-btn"
                    onClick={() => setPreviewDepartAt(selectedSlot.departAt, { navigateTo: '/map' })}
                  >
                    <MapIcon size={15} />
                    <span>Preview on Map</span>
                  </button>
                </div>
              </aside>
            ) : (
              <aside className="card dep-inspector subpage-empty">
                <h3>No matching departure windows</h3>
                <p className="card-sub">
                  {matrix.hasActiveFilters
                    ? 'Every available departure over the next 7 days is excluded by your active filters.'
                    : 'No departure slots remain within the cached 7-day forecast window.'}
                </p>
                {matrix.hasActiveFilters ? (
                  <button type="button" className="primary-btn subpage-empty-btn" onClick={resetFilters}>
                    <RotateCcw size={14} />
                    <span>Reset filters</span>
                  </button>
                ) : null}
              </aside>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
