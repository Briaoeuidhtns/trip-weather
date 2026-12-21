import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { Calendar, Check, Map as MapIcon, Snowflake, Sparkles, Sun } from 'lucide-react';
import {
  buildDepartureMatrix,
  buildPointsForDeparture,
  formatDayTime,
  formatTemp,
  formatTime,
  matchesDepartureFilters,
  scoreRoutePoints,
  type DepartureFilters,
  type DepartureMatrixSlot,
} from '@trip-weather/core';
import { LivingSkyRibbon } from '../components/LivingSkyRibbon';
import { SubpageHeader } from '../components/SubpageHeader';
import { WeatherGlyph } from '../components/WeatherGlyph';
import { useTrip } from '../state/TripContext';

export default function DeparturesPage() {
  const navigate = useNavigate();
  const { search, activeRoute, units, commitDepartureDate, setPreviewOffsetHours, isPlanning } = useTrip();

  const [filters, setFilters] = useState<DepartureFilters>({
    avoidFreeze: false,
    daylightOnly: false,
    lowGlare: false,
  });

  const matrix = useMemo(() => {
    if (!activeRoute) return null;
    return buildDepartureMatrix(activeRoute.base, activeRoute.departAt, units);
  }, [activeRoute, units]);

  const [selectedDayIndex, setSelectedDayIndex] = useState(0);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);

  useEffect(() => {
    if (!matrix || matrix.days.length === 0) return;
    const defaultSlot = matrix.bestSlot ?? matrix.days[0].slots.find((s) => s.available) ?? null;
    if (defaultSlot) {
      setSelectedDayIndex(defaultSlot.dayIndex);
      setSelectedSlotId(defaultSlot.id);
    }
  }, [matrix]);

  const activeDay = useMemo(() => {
    if (!matrix || matrix.days.length === 0) return null;
    return matrix.days.find((d) => d.dayIndex === selectedDayIndex) ?? matrix.days[0];
  }, [matrix, selectedDayIndex]);

  const selectedSlot: DepartureMatrixSlot | null = useMemo(() => {
    if (!matrix) return null;
    for (const day of matrix.days) {
      const found = day.slots.find((s) => s.id === selectedSlotId && s.available);
      if (found) return found;
    }
    return matrix.bestSlot ?? activeDay?.slots.find((s) => s.available) ?? null;
  }, [activeDay, matrix, selectedSlotId]);

  const currentSummary = useMemo(
    () => (activeRoute ? scoreRoutePoints(activeRoute.points) : null),
    [activeRoute],
  );

  const selectedPoints = useMemo(() => {
    if (!activeRoute || !selectedSlot) return null;
    return buildPointsForDeparture(activeRoute.base, selectedSlot.departAt);
  }, [activeRoute, selectedSlot]);

  function toggleFilter(key: keyof DepartureFilters) {
    setFilters((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  return (
    <div className="page-shell">
      <SubpageHeader title="7-Day Departure Planner" />

      {!activeRoute || !matrix ? (
        <section className="card subpage-empty">
          <p>{isPlanning ? 'Loading route forecast...' : 'Plan a drive on the overview page to explore 7-day departure windows.'}</p>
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
                  <p className="card-sub">Computed locally from cached 7-day hourly forecasts (zero extra network calls)</p>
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
                          <em className={`mono score-tier-${day.bestScore >= 85 ? 'great' : day.bestScore >= 70 ? 'good' : day.bestScore >= 55 ? 'fair' : 'poor'}`}>
                            {day.bestScore}
                          </em>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {activeDay ? (
                  <div className="dep-mobile-slots">
                    {activeDay.slots.map((slot) => {
                      const isSelected = selectedSlot?.id === slot.id;
                      const matches = matchesDepartureFilters(slot, filters);
                      return (
                        <button
                          key={slot.id}
                          type="button"
                          disabled={!slot.available}
                          className={`hm-cell score-tier-${slot.tier}${isSelected ? ' is-selected' : ''}${slot.available && !matches ? ' is-dimmed' : ''}${!slot.available ? ' is-disabled' : ''}`}
                          onClick={() => setSelectedSlotId(slot.id)}
                        >
                          <span className="hm-time">{slot.timeLabel}</span>
                          <strong className="mono hm-score">{slot.available ? slot.score : '—'}</strong>
                          <span className="hm-sub">
                            {!slot.available ? '' : slot.isBest ? 'Best' : `${slot.summary?.peakPrecip ?? 0}% rain`}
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
                        const matches = matchesDepartureFilters(slot, filters);
                        return (
                          <button
                            key={slot.id}
                            type="button"
                            disabled={!slot.available}
                            className={`hm-cell score-tier-${slot.tier}${isSelected ? ' is-selected' : ''}${slot.available && !matches ? ' is-dimmed' : ''}${!slot.available ? ' is-disabled' : ''}`}
                            onClick={() => {
                              setSelectedDayIndex(day.dayIndex);
                              setSelectedSlotId(slot.id);
                            }}
                          >
                            <strong className="mono hm-score">{slot.available ? slot.score : '—'}</strong>
                            <span className="hm-sub">
                              {!slot.available ? '' : slot.isBest ? 'Best' : `${slot.summary?.peakPrecip ?? 0}%`}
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
            {selectedSlot && selectedSlot.summary && selectedPoints ? (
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
                  {selectedSlot.factors.map((f) => (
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
                    points={activeRoute.points}
                    selectedIndex={0}
                    units={units}
                    compact
                    label={`Current plan (${formatDayTime(activeRoute.departAt)})`}
                    trailingLabel={currentSummary ? `${currentSummary.score}/100` : undefined}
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
                    onClick={() => {
                      setPreviewOffsetHours(selectedSlot.offsetHours);
                      void navigate({
                        to: '/map',
                        search: {
                          ...search,
                          offset: selectedSlot.offsetHours === 0 ? undefined : selectedSlot.offsetHours,
                        },
                      });
                    }}
                  >
                    <MapIcon size={15} />
                    <span>Preview on Map</span>
                  </button>
                </div>
              </aside>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
