import {
  formatDistance,
  formatTemp,
  formatTime,
  type UnitSystem,
  type WeatherPoint,
} from '@trip-weather/core';
import { WeatherGlyph } from './WeatherGlyph';

type LivingSkyRibbonProps = {
  points: WeatherPoint[];
  selectedIndex: number;
  onSelectIndex?: (index: number) => void;
  units: UnitSystem;
  compact?: boolean;
  label?: string;
  trailingLabel?: string;
};

/**
 * The centerpiece "Living Sky Ribbon":
 * Paints a continuous sky gradient from each route segment's real sun elevation, clouds, and weather,
 * with chunky weather glyphs, sunrise/sunset transitions, and interactive scrubbing.
 */
export function LivingSkyRibbon({
  points,
  selectedIndex,
  onSelectIndex,
  units,
  compact = false,
  label,
  trailingLabel,
}: LivingSkyRibbonProps) {
  if (points.length === 0) return null;

  const selected = points[selectedIndex] ?? points[0];
  const lastIndex = Math.max(1, points.length - 1);
  const selectedPercent = (selectedIndex / lastIndex) * 100;
  const interactive = typeof onSelectIndex === 'function';

  // Build smooth horizontal stops for both top (zenith) and bottom (horizon) of the sky ribbon
  const topGradient = points
    .map((p, i) => `${p.skyColors[0]} ${Math.round((i / lastIndex) * 100)}%`)
    .join(', ');
  const bottomGradient = points
    .map((p, i) => `${p.skyColors[1]} ${Math.round((i / lastIndex) * 100)}%`)
    .join(', ');

  // Pick evenly spaced marker nodes so the ribbon stays breezy and uncluttered
  const maxVisibleGlyphs = Math.min(points.length, compact ? 5 : 7);
  const glyphIndices: number[] = [];
  for (let slot = 0; slot < maxVisibleGlyphs; slot += 1) {
    const idx = Math.round((slot / Math.max(1, maxVisibleGlyphs - 1)) * lastIndex);
    if (!glyphIndices.includes(idx)) glyphIndices.push(idx);
  }

  // Detect daylight <-> night transitions along the drive
  const transitions: Array<{ index: number; label: 'Sunrise' | 'Sunset' }> = [];
  if (!compact) {
    for (let i = 1; i < points.length; i += 1) {
      if (!points[i - 1].isDay && points[i].isDay) {
        transitions.push({ index: i, label: 'Sunrise' });
      } else if (points[i - 1].isDay && !points[i].isDay) {
        transitions.push({ index: i, label: 'Sunset' });
      }
    }
  }

  const hasDarkTextNeed = selected.skyColors[0] === '#8EBCE0' || selected.skyColors[0] === '#8BA2B8';

  if (compact) {
    return (
      <div className="sky-compact-wrap">
        {label || trailingLabel ? (
          <div className="sky-compact-head">
            <span>{label ?? `${selected.label} · ${formatTime(selected.eta)}`}</span>
            {trailingLabel ? <strong className="mono">{trailingLabel}</strong> : null}
          </div>
        ) : null}

        <div
          className="sky-ribbon is-compact"
          style={{
            backgroundImage: `linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.18) 100%), linear-gradient(90deg, ${topGradient})`,
          }}
        >
          <div
            className="sky-ribbon-horizon"
            style={{ backgroundImage: `linear-gradient(90deg, ${bottomGradient})` }}
          />
          {interactive ? (
            <div className="sky-hit-grid" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
              {points.map((point, idx) => (
                <button
                  key={`${point.lat}-${point.lon}-${idx}`}
                  type="button"
                  className={`sky-hit-col${idx === selectedIndex ? ' is-selected' : ''}`}
                  onClick={() => onSelectIndex?.(idx)}
                  aria-label={`${point.label} at ${formatTime(point.eta)}`}
                />
              ))}
            </div>
          ) : null}

          <div className="sky-glyph-row" aria-hidden="true">
            {glyphIndices.map((idx) => {
              const p = points[idx];
              const pct = (idx / lastIndex) * 100;
              return (
                <div key={idx} className="sky-glyph-stop is-compact" style={{ left: `${pct}%` }}>
                  <WeatherGlyph kind={p.weatherKind} isDay={p.isDay} size={22} />
                  <span className="sky-glyph-temp mono">{formatTemp(p.temperature, units, false)}</span>
                </div>
              );
            })}
          </div>

          {interactive ? (
            <div
              className={`sky-needle${hasDarkTextNeed ? ' is-high-contrast' : ''}`}
              style={{ left: `${selectedPercent}%` }}
              aria-hidden="true"
            >
              <span className="sky-needle-knob" />
            </div>
          ) : null}
        </div>

        {interactive ? (
          <input
            type="range"
            min={0}
            max={lastIndex}
            step={1}
            value={selectedIndex}
            onChange={(e) => onSelectIndex?.(Number(e.target.value))}
            aria-label="Scrub along route stops"
            className="sky-range"
          />
        ) : null}
      </div>
    );
  }

  return (
    <section className="sky-card" aria-label="Living Sky Ribbon">
      <div className="sky-header">
        <div>
          <span className="sky-kicker">Sky along your drive</span>
          <div className="sky-route-summary">
            <strong>{selected.label}</strong>
            <span className="sky-dot">·</span>
            <span>{formatTime(selected.eta)}</span>
            <span className="sky-dot">·</span>
            <span>{selected.weatherLabel}</span>
            <span className="sky-dot">·</span>
            <span className="mono">{formatTemp(selected.temperature, units)}</span>
          </div>
        </div>
        <div className="sky-hint">Click or slide anywhere on the sky to scrub your trip</div>
      </div>

      <div
        className="sky-ribbon"
        style={{
          backgroundImage: `linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.18) 100%), linear-gradient(90deg, ${topGradient})`,
        }}
      >
        {/* Horizon blend layer */}
        <div
          className="sky-ribbon-horizon"
          style={{
            backgroundImage: `linear-gradient(90deg, ${bottomGradient})`,
          }}
        />

        {/* Sunrise / sunset badges */}
        {transitions.map((t) => (
          <div
            key={`${t.label}-${t.index}`}
            className="sky-transition-pill"
            style={{ left: `${(t.index / lastIndex) * 100}%` }}
          >
            {t.label === 'Sunrise' ? '☀ Sunrise' : '☾ Sunset'}
          </div>
        ))}

        {/* Clickable hit columns for every route point */}
        <div className="sky-hit-grid" style={{ gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` }}>
          {points.map((point, idx) => (
            <button
              key={`${point.lat}-${point.lon}-${idx}`}
              type="button"
              className={`sky-hit-col${idx === selectedIndex ? ' is-selected' : ''}`}
              onClick={() => onSelectIndex?.(idx)}
              aria-label={`${point.label} at ${formatTime(point.eta)}, ${point.weatherLabel}, ${formatTemp(point.temperature, units)}`}
            />
          ))}
        </div>

        {/* Expressive weather glyphs along the ribbon */}
        <div className="sky-glyph-row" aria-hidden="true">
          {glyphIndices.map((idx) => {
            const p = points[idx];
            const pct = (idx / lastIndex) * 100;
            const isSelected = idx === selectedIndex;
            return (
              <div
                key={idx}
                className={`sky-glyph-stop${isSelected ? ' is-selected' : ''}`}
                style={{ left: `${pct}%` }}
              >
                <WeatherGlyph kind={p.weatherKind} isDay={p.isDay} size={isSelected ? 40 : 32} />
                <span className="sky-glyph-temp mono">{formatTemp(p.temperature, units, false)}</span>
                {p.precipitationProbability >= 20 ? (
                  <span className="sky-glyph-rain">{p.precipitationProbability}%</span>
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Active scrubber needle */}
        <div
          className={`sky-needle${hasDarkTextNeed ? ' is-high-contrast' : ''}`}
          style={{ left: `${selectedPercent}%` }}
          aria-hidden="true"
        >
          <span className="sky-needle-knob" />
        </div>
      </div>

      {/* Tactile range scrubber + mile/ETA footer */}
      <div className="sky-scrubber-row">
        <input
          type="range"
          min={0}
          max={lastIndex}
          step={1}
          value={selectedIndex}
          onChange={(e) => onSelectIndex?.(Number(e.target.value))}
          aria-label="Scrub along route stops"
          className="sky-range"
        />
        <div className="sky-ticks">
          <span>
            Start · {formatTime(points[0].eta)}
          </span>
          <span className="mono">
            {formatDistance(selected.distanceMiles, units)} of {formatDistance(points[lastIndex].distanceMiles, units)}
          </span>
          <span>
            Arrival · {formatTime(points[lastIndex].eta)}
          </span>
        </div>
      </div>
    </section>
  );
}
