import { formatSpeed, type UnitSystem, type WeatherPoint } from '@trip-weather/core';

type WindshieldCompassProps = {
  point: WeatherPoint;
  units: UnitSystem;
};

/**
 * Playful top-down car graphic showing exact sun angle onto the windshield (glare beam)
 * and crosswind arrow pushing against your lane.
 */
export function WindshieldCompass({ point, units }: WindshieldCompassProps) {
  const sunRad = ((point.sunRelativeAngle - 90) * Math.PI) / 180;
  const sunX = 72 + Math.cos(sunRad) * 52;
  const sunY = 72 + Math.sin(sunRad) * 52;

  const windRad = ((point.windRelativeAngle - 90) * Math.PI) / 180;
  const windStartX = 72 + Math.cos(windRad) * 56;
  const windStartY = 72 + Math.sin(windRad) * 56;
  const windEndX = 72 + Math.cos(windRad) * 28;
  const windEndY = 72 + Math.sin(windRad) * 28;

  const glareTone =
    point.glareRisk >= 65 ? '#EF4444' : point.glareRisk >= 35 ? '#F59E0B' : '#38BDF8';

  return (
    <div className="compass-box">
      <svg width="144" height="144" viewBox="0 0 144 144" aria-label="Sun and wind relative to car">
        {/* Soft compass ring */}
        <circle cx="72" cy="72" r="60" fill="var(--compass-face)" stroke="var(--border)" strokeWidth="1.5" strokeDasharray="4 4" />
        <text x="72" y="19" textAnchor="middle" fontSize="9" fontWeight="700" fill="var(--ink-3)">
          AHEAD
        </text>

        {/* Sun glare beam when sun is up */}
        {point.isDay && point.sunElevation > 0 ? (
          <>
            <line
              x1={sunX}
              y1={sunY}
              x2="72"
              y2="56"
              stroke={point.glareRisk >= 35 ? '#F59E0B' : '#FCD34D'}
              strokeWidth={point.glareRisk >= 50 ? 10 : 5}
              strokeOpacity={point.glareRisk >= 35 ? 0.35 : 0.22}
              strokeLinecap="round"
            />
            <circle cx={sunX} cy={sunY} r="9" fill="#FFBE2E" stroke="#FFFFFF" strokeWidth="2.5" />
          </>
        ) : (
          <circle cx={sunX} cy={sunY} r="7" fill="var(--ink-3)" stroke="var(--surface)" strokeWidth="2" opacity="0.55" />
        )}

        {/* Wind vector arrow */}
        {point.windGusts >= 5 ? (
          <g>
            <line
              x1={windStartX}
              y1={windStartY}
              x2={windEndX}
              y2={windEndY}
              stroke="#0EA5E9"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <circle cx={windEndX} cy={windEndY} r="3.5" fill="#0EA5E9" />
          </g>
        ) : null}

        {/* Cute top-down car silhouette facing up */}
        <g transform="translate(55, 44)">
          <rect x="0" y="0" width="34" height="56" rx="11" fill="#1E293B" />
          {/* Windshield */}
          <path d="M5 14 Q17 8 29 14 L27 25 Q17 22 7 25 Z" fill="#93C5FD" />
          {/* Roof */}
          <rect x="6" y="26" width="22" height="15" rx="4" fill="#334155" />
          {/* Rear glass */}
          <path d="M7 43 Q17 45 27 43 L28 49 Q17 52 6 49 Z" fill="#64748B" />
          {/* Headlights */}
          <rect x="4" y="2" width="6" height="3" rx="1.5" fill="#FEF08A" />
          <rect x="24" y="2" width="6" height="3" rx="1.5" fill="#FEF08A" />
        </g>
      </svg>

      <div className="compass-meta">
        <div className="compass-row">
          <span className="compass-dot" style={{ background: glareTone }} />
          <div>
            <strong>Sun: {point.isDay ? point.sunDirection : 'Below horizon'}</strong>
            <p>
              {point.isDay
                ? `${point.glareRisk}% windshield glare · ${Math.round(point.sunElevation)}° elevation`
                : 'Night driving — no sun glare'}
            </p>
          </div>
        </div>
        <div className="compass-row">
          <span className="compass-dot" style={{ background: '#0EA5E9' }} />
          <div>
            <strong>{point.windRelation}</strong>
            <p>
              {formatSpeed(point.windSpeed, units)} steady · gusts {formatSpeed(point.windGusts, units)}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
