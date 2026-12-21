import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatTime, toCelsius, type UnitSystem, type WeatherPoint } from '@trip-weather/core';

type WeatherChartsProps = {
  points: WeatherPoint[];
  selectedIndex: number;
  units: UnitSystem;
  onExpand?: () => void;
};

type ChartTab = 'temp' | 'precip' | 'sun' | 'wind';

const TABS: Array<{ id: ChartTab; label: string }> = [
  { id: 'temp', label: 'Temp & Elevation' },
  { id: 'precip', label: 'Rain & Clouds' },
  { id: 'sun', label: 'Sun & Glare' },
  { id: 'wind', label: 'Wind & Gusts' },
];

export default function WeatherCharts({ points, selectedIndex, units, onExpand }: WeatherChartsProps) {
  const [activeTab, setActiveTab] = useState<ChartTab>('temp');

  const data = points.map((p) => ({
    eta: formatTime(p.eta),
    label: p.label,
    temp: Math.round(units === 'metric' ? toCelsius(p.temperature) : p.temperature),
    feels: Math.round(units === 'metric' ? toCelsius(p.apparentTemperature) : p.apparentTemperature),
    elevation: Math.round(units === 'metric' ? p.elevationFeet * 0.3048 : p.elevationFeet),
    precip: p.precipitationProbability,
    cloud: p.cloudCover,
    sun: Math.round(p.sunExposure),
    glare: p.glareRisk,
    wind: Math.round(units === 'metric' ? p.windSpeed * 1.60934 : p.windSpeed),
    gusts: Math.round(units === 'metric' ? p.windGusts * 1.60934 : p.windGusts),
    crosswind: Math.round(units === 'metric' ? p.crosswindSpeed * 1.60934 : p.crosswindSpeed),
  }));

  const selectedEta = data[selectedIndex]?.eta;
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

  return (
    <section className="card charts-card">
      <div className="card-header">
        <div>
          <h3>Forecast curves</h3>
          <p className="card-sub">Aligned to your estimated arrival time at every stop</p>
        </div>
        <div className="card-header-actions">
          <div className="pill-toggle" role="tablist" aria-label="Chart view">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`pill-toggle-btn${activeTab === tab.id ? ' is-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {onExpand ? (
            <button type="button" className="expand-pill-btn" onClick={onExpand}>
              <span>All 4 curves</span>
              <ChevronRight size={14} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="chart-stage">
        {activeTab === 'temp' ? (
          <ResponsiveContainer width="100%" height={290}>
            <LineChart data={data} margin={{ left: -8, right: 8, top: 12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
              <XAxis dataKey="eta" stroke="var(--chart-axis)" fontSize={12} />
              <YAxis yAxisId="temp" stroke="var(--chart-axis)" fontSize={12} unit={tempUnit} />
              <YAxis yAxisId="elev" orientation="right" stroke="var(--chart-secondary)" fontSize={11} unit={` ${elevUnit}`} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend />
              {selectedEta ? <ReferenceLine yAxisId="temp" x={selectedEta} stroke="var(--chart-reference)" strokeDasharray="4 4" /> : null}
              <Line yAxisId="temp" type="monotone" dataKey="temp" name={`Temp (${tempUnit})`} stroke="#F97316" strokeWidth={3} dot={{ r: 3.5 }} />
              <Line yAxisId="temp" type="monotone" dataKey="feels" name={`Feels like (${tempUnit})`} stroke="#FB7185" strokeWidth={2} strokeDasharray="4 4" dot={false} />
              <Line yAxisId="elev" type="monotone" dataKey="elevation" name={`Elevation (${elevUnit})`} stroke="var(--chart-secondary)" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        ) : null}

        {activeTab === 'precip' ? (
          <ResponsiveContainer width="100%" height={290}>
            <AreaChart data={data} margin={{ left: -8, right: 8, top: 12, bottom: 0 }}>
              <defs>
                <linearGradient id="rainFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="5%" stopColor="#0EA5E9" stopOpacity={0.45} />
                  <stop offset="95%" stopColor="#0EA5E9" stopOpacity={0.04} />
                </linearGradient>
                <linearGradient id="cloudFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="5%" stopColor="#94A3B8" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#94A3B8" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
              <XAxis dataKey="eta" stroke="var(--chart-axis)" fontSize={12} />
              <YAxis stroke="var(--chart-axis)" fontSize={12} domain={[0, 100]} unit="%" />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend />
              {selectedEta ? <ReferenceLine x={selectedEta} stroke="var(--chart-reference)" strokeDasharray="4 4" /> : null}
              <Area type="monotone" dataKey="cloud" name="Cloud cover %" stroke="var(--chart-secondary)" fill="url(#cloudFill)" strokeWidth={2} />
              <Area type="monotone" dataKey="precip" name="Precip chance %" stroke="var(--chart-rain)" fill="url(#rainFill)" strokeWidth={3} />
            </AreaChart>
          </ResponsiveContainer>
        ) : null}

        {activeTab === 'sun' ? (
          <ResponsiveContainer width="100%" height={290}>
            <AreaChart data={data} margin={{ left: -8, right: 8, top: 12, bottom: 0 }}>
              <defs>
                <linearGradient id="sunFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.42} />
                  <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.03} />
                </linearGradient>
                <linearGradient id="glareFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="5%" stopColor="#EF4444" stopOpacity={0.4} />
                  <stop offset="95%" stopColor="#EF4444" stopOpacity={0.03} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
              <XAxis dataKey="eta" stroke="var(--chart-axis)" fontSize={12} />
              <YAxis yAxisId="sun" stroke="var(--chart-axis)" fontSize={12} />
              <YAxis yAxisId="glare" orientation="right" stroke="#EF4444" fontSize={12} domain={[0, 100]} unit="%" />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend />
              {selectedEta ? <ReferenceLine yAxisId="sun" x={selectedEta} stroke="var(--chart-reference)" strokeDasharray="4 4" /> : null}
              <Area yAxisId="sun" type="monotone" dataKey="sun" name="Sunlight (W/m²)" stroke="#F59E0B" fill="url(#sunFill)" strokeWidth={2.5} />
              <Area yAxisId="glare" type="monotone" dataKey="glare" name="Forward glare %" stroke="#EF4444" fill="url(#glareFill)" strokeWidth={3} />
            </AreaChart>
          </ResponsiveContainer>
        ) : null}

        {activeTab === 'wind' ? (
          <ResponsiveContainer width="100%" height={290}>
            <LineChart data={data} margin={{ left: -8, right: 8, top: 12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
              <XAxis dataKey="eta" stroke="var(--chart-axis)" fontSize={12} />
              <YAxis stroke="var(--chart-axis)" fontSize={12} unit={` ${speedUnit}`} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend />
              {selectedEta ? <ReferenceLine x={selectedEta} stroke="var(--chart-reference)" strokeDasharray="4 4" /> : null}
              <Line type="monotone" dataKey="gusts" name={`Gusts (${speedUnit})`} stroke="#EC4899" strokeWidth={3} dot={{ r: 3 }} />
              <Line type="monotone" dataKey="wind" name={`Steady wind (${speedUnit})`} stroke="#0EA5E9" strokeWidth={2.5} dot={false} />
              <Line type="monotone" dataKey="crosswind" name={`Crosswind (${speedUnit})`} stroke="#8B5CF6" strokeWidth={2} strokeDasharray="4 4" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        ) : null}
      </div>
    </section>
  );
}
