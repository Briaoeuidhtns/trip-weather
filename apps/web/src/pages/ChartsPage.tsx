import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildChartPointRows,
  buildPointsForDeparture,
  formatElevation,
  formatOffsetLabel,
  formatSnowfall,
  formatSpeed,
  formatTemp,
  formatTime,
  parseChartTooltipIndex,
} from '@trip-weather/core';
import { SubpageHeader } from '../components/SubpageHeader';
import { useTrip } from '../state/TripContext';

type AxisMode = 'eta' | 'dist';

export default function ChartsPage() {
  const { search, activeRoute, selectedIndex, selectedPoint, setSelectedIndex, units, isPlanning, showSkeleton } = useTrip();
  const [axisMode, setAxisMode] = useState<AxisMode>('eta');
  const [compareBest, setCompareBest] = useState(false);

  const recommendedOpt = useMemo(
    () => activeRoute?.departureOptions.find((o) => o.isRecommended && o.offsetHours !== 0) ?? null,
    [activeRoute],
  );

  const mergedData = useMemo(() => {
    if (!activeRoute) return [];
    const baseRows = buildChartPointRows(activeRoute.points, units);
    const compareRows =
      compareBest && recommendedOpt
        ? buildChartPointRows(buildPointsForDeparture(activeRoute.base, recommendedOpt.departAt), units)
        : null;

    return baseRows.map((row, idx) => ({
      ...row,
      axis: axisMode === 'eta' ? row.etaLabel : row.distLabel,
      cmpTemp: compareRows?.[idx]?.temp,
      cmpPrecip: compareRows?.[idx]?.precip,
      cmpGlare: compareRows?.[idx]?.glare,
      cmpGusts: compareRows?.[idx]?.gusts,
    }));
  }, [activeRoute, axisMode, compareBest, recommendedOpt, units]);

  const selectedAxis = mergedData[selectedIndex]?.axis;
  const tempUnit = units === 'metric' ? '°C' : '°F';
  const speedUnit = units === 'metric' ? 'km/h' : 'mph';
  const elevUnit = units === 'metric' ? 'm' : 'ft';

  const tooltipStyle = {
    background: 'var(--surface)',
    border: '1px solid var(--border-strong)',
    borderRadius: 12,
    boxShadow: 'var(--shadow-card)',
    color: 'var(--ink)',
  };

  function handleChartClick(state: { activeTooltipIndex?: number | string | null }) {
    const idx = parseChartTooltipIndex(state?.activeTooltipIndex, mergedData.length);
    if (idx !== null) {
      setSelectedIndex(idx);
    }
  }

  return (
    <div className="page-shell">
      <SubpageHeader title="Synchronized Forecast Curves" />

      {showSkeleton || !activeRoute || !selectedPoint || mergedData.length < 2 ? (
        <section className="card subpage-empty">
          <p>{showSkeleton || isPlanning ? 'Loading forecast curves...' : 'Plan a drive on the overview page to inspect synchronized charts.'}</p>
          <Link to="/" search={search} className="primary-btn subpage-empty-btn">
            Back to planner
          </Link>
        </section>
      ) : (
        <div className="stack-lg">
          <div className="filter-bar">
            <div className="pill-toggle" role="tablist" aria-label="X-axis mode">
              <button
                type="button"
                role="tab"
                aria-selected={axisMode === 'eta'}
                className={`pill-toggle-btn${axisMode === 'eta' ? ' is-active' : ''}`}
                onClick={() => setAxisMode('eta')}
              >
                X: ETA Time
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={axisMode === 'dist'}
                className={`pill-toggle-btn${axisMode === 'dist' ? ' is-active' : ''}`}
                onClick={() => setAxisMode('dist')}
              >
                X: Distance
              </button>
            </div>

            {recommendedOpt ? (
              <button
                type="button"
                className={`filter-pill${compareBest ? ' is-active' : ''}`}
                onClick={() => setCompareBest((v) => !v)}
              >
                Compare {formatOffsetLabel(recommendedOpt.offsetHours)} Best (dashed green)
              </button>
            ) : null}
          </div>

          <section className="card">
            <div className="card-header">
              <div>
                <h3>
                  {selectedPoint.label} · {formatTime(selectedPoint.eta)}
                </h3>
                <p className="card-sub">Click any point on a curve to lock the active stop across all 4 bands</p>
              </div>
              <Link
                to="/stops/$index"
                params={{ index: String(selectedIndex) }}
                search={search}
                className="expand-pill-btn"
              >
                <span>Stop details</span>
                <ChevronRight size={14} />
              </Link>
            </div>

            <div className="sync-readout-grid">
              <div className="readout-tile">
                <span>Temp / Elevation</span>
                <strong className="mono" style={{ color: '#F97316' }}>
                  {formatTemp(selectedPoint.temperature, units)} · {formatElevation(selectedPoint.elevationFeet, units)}
                </strong>
              </div>
              <div className="readout-tile">
                <span>Rain / Snowfall</span>
                <strong className="mono" style={{ color: 'var(--chart-rain)' }}>
                  {selectedPoint.precipitationProbability}% · {formatSnowfall(selectedPoint.snowfall, units)}
                </strong>
              </div>
              <div className="readout-tile">
                <span>Sun Glare</span>
                <strong className="mono" style={{ color: '#EF4444' }}>
                  {selectedPoint.isDay ? `${selectedPoint.glareRisk}% (${selectedPoint.sunDirection})` : 'Night'}
                </strong>
              </div>
              <div className="readout-tile">
                <span>Gusts / Crosswind</span>
                <strong className="mono" style={{ color: '#8B5CF6' }}>
                  {formatSpeed(selectedPoint.windGusts, units)} / {formatSpeed(selectedPoint.crosswindSpeed, units)}
                </strong>
              </div>
            </div>

            <div className="stacked-charts-wrap">
              {/* Band 1: Temp & Elevation */}
              <div className="stacked-band">
                <div className="stacked-band-head">
                  <strong>Temperature &amp; Elevation</strong>
                  <span className="mono" style={{ color: '#F97316' }}>
                    {formatTemp(selectedPoint.temperature, units)} · Feels {formatTemp(selectedPoint.apparentTemperature, units)}
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={185}>
                  <LineChart
                    data={mergedData}
                    syncId="trip-weather-sync"
                    onClick={handleChartClick}
                    margin={{ left: -8, right: 8, top: 8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                    <XAxis dataKey="axis" stroke="var(--chart-axis)" fontSize={11} />
                    <YAxis yAxisId="temp" stroke="var(--chart-axis)" fontSize={11} unit={tempUnit} />
                    <YAxis yAxisId="elev" orientation="right" stroke="var(--chart-secondary)" fontSize={11} unit={` ${elevUnit}`} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <ReferenceLine yAxisId="temp" y={units === 'metric' ? 0 : 32} stroke="#3B82F6" strokeDasharray="4 4" />
                    {selectedAxis ? <ReferenceLine yAxisId="temp" x={selectedAxis} stroke="var(--chart-reference)" strokeDasharray="4 4" /> : null}
                    <Line yAxisId="temp" type="monotone" dataKey="temp" name={`Temp (${tempUnit})`} stroke="#F97316" strokeWidth={2.8} dot={{ r: 3 }} />
                    <Line yAxisId="temp" type="monotone" dataKey="feels" name={`Feels like (${tempUnit})`} stroke="#FB7185" strokeWidth={1.8} strokeDasharray="4 4" dot={false} />
                    <Line yAxisId="elev" type="monotone" dataKey="elevation" name={`Elevation (${elevUnit})`} stroke="var(--chart-secondary)" strokeWidth={1.8} dot={false} />
                    {compareBest ? (
                      <Line yAxisId="temp" type="monotone" dataKey="cmpTemp" name="Best departure temp" stroke="#16A34A" strokeWidth={2} strokeDasharray="5 4" dot={false} />
                    ) : null}
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {/* Band 2: Precip & Clouds */}
              <div className="stacked-band">
                <div className="stacked-band-head">
                  <strong>Rain Chance &amp; Cloud Cover</strong>
                  <span className="mono" style={{ color: 'var(--chart-rain)' }}>
                    {selectedPoint.precipitationProbability}% rain · {selectedPoint.cloudCover}% clouds
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={175}>
                  <AreaChart
                    data={mergedData}
                    syncId="trip-weather-sync"
                    onClick={handleChartClick}
                    margin={{ left: -8, right: 8, top: 8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                    <XAxis dataKey="axis" stroke="var(--chart-axis)" fontSize={11} />
                    <YAxis stroke="var(--chart-axis)" fontSize={11} domain={[0, 100]} unit="%" />
                    <Tooltip contentStyle={tooltipStyle} />
                    {selectedAxis ? <ReferenceLine x={selectedAxis} stroke="var(--chart-reference)" strokeDasharray="4 4" /> : null}
                    <Area type="monotone" dataKey="cloud" name="Cloud cover %" stroke="var(--chart-secondary)" fill="rgba(148,163,184,0.16)" strokeWidth={1.8} />
                    <Area type="monotone" dataKey="precip" name="Precip chance %" stroke="var(--chart-rain)" fill="rgba(14,165,233,0.22)" strokeWidth={2.8} />
                    {compareBest ? (
                      <Line type="monotone" dataKey="cmpPrecip" name="Best departure rain %" stroke="#16A34A" strokeWidth={2} strokeDasharray="5 4" dot={false} />
                    ) : null}
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Band 3: Sun & Glare */}
              <div className="stacked-band">
                <div className="stacked-band-head">
                  <strong>Forward Sun Glare &amp; Sunlight</strong>
                  <span className="mono" style={{ color: '#EF4444' }}>
                    {selectedPoint.isDay ? `${selectedPoint.glareRisk}% glare` : 'Night'}
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={175}>
                  <AreaChart
                    data={mergedData}
                    syncId="trip-weather-sync"
                    onClick={handleChartClick}
                    margin={{ left: -8, right: 8, top: 8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                    <XAxis dataKey="axis" stroke="var(--chart-axis)" fontSize={11} />
                    <YAxis yAxisId="glare" stroke="#EF4444" fontSize={11} domain={[0, 100]} unit="%" />
                    <YAxis yAxisId="sun" orientation="right" stroke="var(--chart-axis)" fontSize={11} />
                    <Tooltip contentStyle={tooltipStyle} />
                    {selectedAxis ? <ReferenceLine yAxisId="glare" x={selectedAxis} stroke="var(--chart-reference)" strokeDasharray="4 4" /> : null}
                    <Area yAxisId="sun" type="monotone" dataKey="sun" name="Sunlight (W/m²)" stroke="#F59E0B" fill="rgba(245,158,11,0.16)" strokeWidth={1.8} />
                    <Area yAxisId="glare" type="monotone" dataKey="glare" name="Forward glare %" stroke="#EF4444" fill="rgba(239,68,68,0.22)" strokeWidth={2.8} />
                    {compareBest ? (
                      <Line yAxisId="glare" type="monotone" dataKey="cmpGlare" name="Best departure glare %" stroke="#16A34A" strokeWidth={2} strokeDasharray="5 4" dot={false} />
                    ) : null}
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Band 4: Wind & Crosswind */}
              <div className="stacked-band">
                <div className="stacked-band-head">
                  <strong>Wind Gusts, Steady Wind &amp; Crosswind</strong>
                  <span className="mono" style={{ color: '#EC4899' }}>
                    {formatSpeed(selectedPoint.windGusts, units)} gusts · {formatSpeed(selectedPoint.crosswindSpeed, units)} cross
                  </span>
                </div>
                <ResponsiveContainer width="100%" height={185}>
                  <LineChart
                    data={mergedData}
                    syncId="trip-weather-sync"
                    onClick={handleChartClick}
                    margin={{ left: -8, right: 8, top: 8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                    <XAxis dataKey="axis" stroke="var(--chart-axis)" fontSize={11} />
                    <YAxis stroke="var(--chart-axis)" fontSize={11} unit={` ${speedUnit}`} />
                    <Tooltip contentStyle={tooltipStyle} />
                    {selectedAxis ? <ReferenceLine x={selectedAxis} stroke="var(--chart-reference)" strokeDasharray="4 4" /> : null}
                    <Line type="monotone" dataKey="gusts" name={`Gusts (${speedUnit})`} stroke="#EC4899" strokeWidth={2.8} dot={{ r: 2.5 }} />
                    <Line type="monotone" dataKey="wind" name={`Steady (${speedUnit})`} stroke="#0EA5E9" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="crosswind" name={`Crosswind (${speedUnit})`} stroke="#8B5CF6" strokeWidth={2} strokeDasharray="4 4" dot={false} />
                    {compareBest ? (
                      <Line type="monotone" dataKey="cmpGusts" name="Best departure gusts" stroke="#16A34A" strokeWidth={2} strokeDasharray="5 4" dot={false} />
                    ) : null}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
