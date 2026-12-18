import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { formatTime, toCelsius, type UnitSystem, type WeatherPoint } from '@trip-weather/core';
import { createThemedStyles } from '../theme';

type MetricTab = 'temp' | 'precip' | 'glare' | 'wind';

type WeatherSparkChartProps = {
  points: WeatherPoint[];
  selectedIndex: number;
  units: UnitSystem;
};

const TABS: Array<{ id: MetricTab; label: string; color: string }> = [
  { id: 'temp', label: 'Temp', color: '#F97316' },
  { id: 'precip', label: 'Rain %', color: '#0284C7' },
  { id: 'glare', label: 'Glare %', color: '#EF4444' },
  { id: 'wind', label: 'Gusts', color: '#8B5CF6' },
];

export function WeatherSparkChart({ points, selectedIndex, units }: WeatherSparkChartProps) {
  const { styles, colors, isDark } = useStyles();
  const [tab, setTab] = useState<MetricTab>('temp');
  const [width, setWidth] = useState(300);
  const height = 148;
  const padX = 12;
  const padY = 18;

  if (points.length < 2) return null;

  const activeMeta = TABS.find((t) => t.id === tab) ?? TABS[0];
  const activeColor = isDark && tab === 'precip' ? '#38BDF8' : activeMeta.color;
  const values = points.map((p) => {
    if (tab === 'temp') return units === 'metric' ? toCelsius(p.temperature) : p.temperature;
    if (tab === 'precip') return p.precipitationProbability;
    if (tab === 'glare') return p.glareRisk;
    return units === 'metric' ? p.windGusts * 1.60934 : p.windGusts;
  });

  const minVal = tab === 'precip' || tab === 'glare' ? 0 : Math.min(...values) - 3;
  const maxVal = tab === 'precip' || tab === 'glare' ? 100 : Math.max(...values) + 3;
  const span = Math.max(1, maxVal - minVal);

  const coords = values.map((val, idx) => {
    const x = padX + (idx / (values.length - 1)) * (width - padX * 2);
    const y = padY + (1 - (val - minVal) / span) * (height - padY * 2);
    return { x, y, val };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${height - padY} L ${coords[0].x.toFixed(1)} ${height - padY} Z`;
  const activeCoord = coords[selectedIndex] ?? coords[0];

  const unitSuffix =
    tab === 'temp'
      ? units === 'metric'
        ? '°C'
        : '°F'
      : tab === 'wind'
        ? units === 'metric'
          ? ' km/h'
          : ' mph'
        : '%';

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>Forecast curve</Text>
        <Text style={[styles.valueBadge, { color: activeColor }]}>
          {Math.round(activeCoord.val)}
          {unitSuffix}
        </Text>
      </View>

      <View style={styles.tabs}>
        {TABS.map((t) => (
          <Pressable
            key={t.id}
            style={[styles.tabBtn, tab === t.id && styles.tabBtnActive]}
            onPress={() => setTab(t.id)}
          >
            <Text style={[styles.tabText, tab === t.id && styles.tabTextActive]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={activeColor} stopOpacity="0.32" />
              <Stop offset="100%" stopColor={activeColor} stopOpacity="0.02" />
            </LinearGradient>
          </Defs>

          <Line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke={colors.grid} strokeDasharray="3 3" />
          <Line
            x1={padX}
            y1={height / 2}
            x2={width - padX}
            y2={height / 2}
            stroke={colors.grid}
            strokeDasharray="3 3"
          />
          <Line
            x1={padX}
            y1={height - padY}
            x2={width - padX}
            y2={height - padY}
            stroke={colors.grid}
          />

          <Path d={areaPath} fill="url(#sparkFill)" />
          <Path d={linePath} fill="none" stroke={activeColor} strokeWidth={3} strokeLinejoin="round" />

          <Line
            x1={activeCoord.x}
            y1={padY}
            x2={activeCoord.x}
            y2={height - padY}
            stroke={colors.text}
            strokeWidth={1.5}
            strokeDasharray="3 3"
          />
          <Circle
            cx={activeCoord.x}
            cy={activeCoord.y}
            r={5.5}
            fill={activeColor}
            stroke={colors.surface}
            strokeWidth={2.5}
          />
        </Svg>
      </View>

      <View style={styles.axisRow}>
        <Text style={styles.axisLabel}>{formatTime(points[0].eta)}</Text>
        <Text style={styles.axisLabel}>
          Range: {Math.round(Math.min(...values))}–{Math.round(Math.max(...values))}
          {unitSuffix}
        </Text>
        <Text style={styles.axisLabel}>{formatTime(points[points.length - 1].eta)}</Text>
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  valueBadge: {
    fontSize: 16,
    fontWeight: '800',
  },
  tabs: {
    flexDirection: 'row',
    backgroundColor: colors.track,
    borderRadius: 10,
    padding: 3,
    gap: 2,
    marginBottom: 10,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: colors.surface,
  },
  tabText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  tabTextActive: {
    color: colors.text,
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  axisLabel: {
    fontSize: 11,
    color: colors.muted,
    fontWeight: '600',
  },
}));
