import type { WeatherKind } from '@trip-weather/core';

type WeatherGlyphProps = {
  kind: WeatherKind;
  isDay?: boolean;
  size?: number;
  className?: string;
};

/**
 * Playful chunky multi-tone weather glyphs designed to pop on both sky ribbons and bright cards.
 */
export function WeatherGlyph({ kind, isDay = true, size = 32, className }: WeatherGlyphProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {kind === 'clear' && isDay ? (
        <>
          <circle cx="24" cy="24" r="10.5" fill="#FFBE2E" stroke="#F59E0B" strokeWidth="2" />
          <g stroke="#FFBE2E" strokeWidth="3.2" strokeLinecap="round">
            <line x1="24" y1="5" x2="24" y2="9" />
            <line x1="24" y1="39" x2="24" y2="43" />
            <line x1="5" y1="24" x2="9" y2="24" />
            <line x1="39" y1="24" x2="43" y2="24" />
            <line x1="10.6" y1="10.6" x2="13.4" y2="13.4" />
            <line x1="34.6" y1="34.6" x2="37.4" y2="37.4" />
            <line x1="37.4" y1="10.6" x2="34.6" y2="13.4" />
            <line x1="13.4" y1="34.6" x2="10.6" y2="37.4" />
          </g>
        </>
      ) : null}

      {kind === 'clear' && !isDay ? (
        <>
          <path
            d="M31.5 31.2A12.5 12.5 0 0 1 16.8 16.5a12.5 12.5 0 1 0 14.7 14.7Z"
            fill="#FDE68A"
            stroke="#F59E0B"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="34" cy="14" r="2" fill="#FEF3C7" />
          <circle cx="39" cy="21" r="1.4" fill="#FEF3C7" />
        </>
      ) : null}

      {kind === 'partly-cloudy' ? (
        <>
          {isDay ? (
            <>
              <circle cx="19" cy="18" r="8" fill="#FFBE2E" />
              <g stroke="#FFBE2E" strokeWidth="2.6" strokeLinecap="round">
                <line x1="19" y1="5.5" x2="19" y2="8" />
                <line x1="8" y1="18" x2="10.5" y2="18" />
                <line x1="11.2" y1="10.2" x2="13" y2="12" />
                <line x1="26.8" y1="10.2" x2="25" y2="12" />
              </g>
            </>
          ) : (
            <path
              d="M23.5 22A8.2 8.2 0 0 1 14 12.6a8.2 8.2 0 1 0 9.5 9.4Z"
              fill="#FDE68A"
            />
          )}
          <path
            d="M15 36h19.5a7.5 7.5 0 0 0 1.2-14.9A10 10 0 0 0 16.4 23a6.5 6.5 0 0 0-1.4 13Z"
            fill="#FFFFFF"
            stroke="#CBD5E1"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </>
      ) : null}

      {kind === 'overcast' ? (
        <>
          <path
            d="M16 26h17.5a6.5 6.5 0 0 0 1-12.9A8.5 8.5 0 0 0 18.2 15a5.5 5.5 0 0 0-2.2 11Z"
            fill="#CBD5E1"
          />
          <path
            d="M12.5 36h22a7.5 7.5 0 0 0 1.2-14.9A10 10 0 0 0 16.2 23a6.5 6.5 0 0 0-3.7 13Z"
            fill="#F1F5F9"
            stroke="#94A3B8"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </>
      ) : null}

      {kind === 'fog' ? (
        <>
          <path
            d="M13 26h22a6.5 6.5 0 0 0 1-12.9A8.8 8.8 0 0 0 18.8 14.8 5.6 5.6 0 0 0 13 26Z"
            fill="#E2E8F0"
            stroke="#94A3B8"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <g stroke="#94A3B8" strokeWidth="3" strokeLinecap="round">
            <line x1="10" y1="32" x2="36" y2="32" />
            <line x1="14" y1="38" x2="34" y2="38" />
          </g>
        </>
      ) : null}

      {kind === 'drizzle' || kind === 'rain' ? (
        <>
          <path
            d="M12.5 28h22.5a6.8 6.8 0 0 0 1-13.5A9.2 9.2 0 0 0 18 16a6 6 0 0 0-5.5 12Z"
            fill="#E2E8F0"
            stroke="#64748B"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <g stroke="#38BDF8" strokeWidth="3" strokeLinecap="round">
            <line x1="16" y1="33" x2="14" y2={kind === 'rain' ? '40' : '37'} />
            <line x1="24" y1="33" x2="22" y2={kind === 'rain' ? '41' : '37'} />
            <line x1="32" y1="33" x2="30" y2={kind === 'rain' ? '40' : '37'} />
          </g>
        </>
      ) : null}

      {kind === 'snow' ? (
        <>
          <path
            d="M12.5 28h22.5a6.8 6.8 0 0 0 1-13.5A9.2 9.2 0 0 0 18 16a6 6 0 0 0-5.5 12Z"
            fill="#F1F5F9"
            stroke="#94A3B8"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <g fill="#60A5FA">
            <circle cx="16" cy="35" r="2.5" />
            <circle cx="24" cy="39" r="2.5" />
            <circle cx="32" cy="35" r="2.5" />
          </g>
        </>
      ) : null}

      {kind === 'storm' ? (
        <>
          <path
            d="M12 27h23a6.8 6.8 0 0 0 1-13.5A9.2 9.2 0 0 0 17.5 15a6 6 0 0 0-5.5 12Z"
            fill="#94A3B8"
            stroke="#475569"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M25 26l-5 9h5l-2 8 9-11h-5l3-6h-5Z"
            fill="#FACC15"
            stroke="#CA8A04"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </>
      ) : null}
    </svg>
  );
}
