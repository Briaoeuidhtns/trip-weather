import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { formatDistance, formatDuration } from '@trip-weather/core';
import { useTrip } from '../state/TripContext';

type SubpageHeaderProps = {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
};

export function SubpageHeader({ title, subtitle, actions }: SubpageHeaderProps) {
  const { search, activeRoute, units, setUnits } = useTrip();

  return (
    <header className="subpage-header">
      <div className="subpage-header-left">
        <Link to="/" search={search} className="back-link-btn">
          <ArrowLeft size={15} />
          <span>Overview</span>
        </Link>
        <div className="subpage-title-block">
          <h1>{title}</h1>
          <p className="subpage-sub">
            {subtitle ??
              (activeRoute
                ? `${activeRoute.fromLabel} → ${activeRoute.toLabel} · ${formatDistance(activeRoute.totalMiles, units)} · ${formatDuration(activeRoute.totalMinutes)}`
                : 'Plan a route on the overview page first')}
          </p>
        </div>
      </div>

      <div className="subpage-header-right">
        {actions}
        <div className="unit-switch" role="group" aria-label="Units">
          <button
            type="button"
            className={units === 'imperial' ? 'is-active' : undefined}
            onClick={() => setUnits('imperial')}
          >
            °F
          </button>
          <button
            type="button"
            className={units === 'metric' ? 'is-active' : undefined}
            onClick={() => setUnits('metric')}
          >
            °C
          </button>
        </div>
      </div>
    </header>
  );
}
