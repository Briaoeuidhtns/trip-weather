import React, { useState } from 'react';
import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import {
  colorForMapLayer,
  formatTemp,
  formatTime,
  type MapLayer,
  type RouteWeather,
  type UnitSystem,
} from '@trip-weather/core';
import { createThemedStyles } from '../theme';

type RouteMapProps = {
  route: RouteWeather;
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
  layer: MapLayer;
  onChangeLayer: (layer: MapLayer) => void;
  units: UnitSystem;
};

const LAYERS: Array<{ id: MapLayer; label: string }> = [
  { id: 'temp', label: 'Temp' },
  { id: 'precip', label: 'Rain' },
  { id: 'glare', label: 'Glare' },
  { id: 'wind', label: 'Wind' },
];

/**
 * Crisp, offline-safe interactive Weather Corridor Map rendered with react-native-svg.
 * Draws the real OSRM route geometry projected with cosine-latitude correction,
 * color-coded by the active weather layer with tappable route stops.
 */
export function RouteMap({
  route,
  selectedIndex,
  onSelectIndex,
  layer,
  onChangeLayer,
  units,
}: RouteMapProps) {
  const { styles, colors, isDark } = useStyles();
  const [width, setWidth] = useState(320);
  const height = 220;
  const pad = 28;

  const coords = route.geometry.length >= 2 ? route.geometry : route.points;
  const lats = coords.map((c) => c.lat);
  const lons = coords.map((c) => c.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.25, Math.cos(midLatRad));

  const spanX = Math.max(0.01, (maxLon - minLon) * cosLat);
  const spanY = Math.max(0.01, maxLat - minLat);
  const drawW = Math.max(40, width - pad * 2);
  const drawH = height - pad * 2;
  const scale = Math.min(drawW / spanX, drawH / spanY);
  const offsetX = pad + (drawW - spanX * scale) / 2;
  const offsetY = pad + (drawH - spanY * scale) / 2;

  const project = (lat: number, lon: number) => ({
    x: offsetX + (lon - minLon) * cosLat * scale,
    y: offsetY + (maxLat - lat) * scale,
  });

  // Break geometry into color-coded weather chunks
  const chunkCount = Math.min(route.points.length, 18);
  const segments = Array.from({ length: chunkCount }, (_, segIdx) => {
    const startIdx = Math.floor((segIdx / chunkCount) * (coords.length - 1));
    const endIdx = Math.min(
      coords.length - 1,
      Math.ceil(((segIdx + 1) / chunkCount) * (coords.length - 1)),
    );
    const pointIdx = Math.min(
      route.points.length - 1,
      Math.floor((segIdx / chunkCount) * route.points.length),
    );
    const pts = coords
      .slice(startIdx, endIdx + 1)
      .map((c) => {
        const p = project(c.lat, c.lon);
        return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      })
      .join(' ');
    return {
      key: `${segIdx}-${layer}`,
      color: colorForMapLayer(route.points[pointIdx], layer),
      pts,
    };
  });

  const fullPts = coords
    .map((c) => {
      const p = project(c.lat, c.lon);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  const selected = route.points[selectedIndex] ?? route.points[0];
  const startProj = project(route.fromCoord.lat, route.fromCoord.lon);
  const endProj = project(route.toCoord.lat, route.toCoord.lon);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Route corridor</Text>
          <Text style={styles.sub}>
            {selected.label} · {formatTime(selected.eta)} · {formatTemp(selected.temperature, units)}
          </Text>
        </View>
        <View style={styles.toggleRow}>
          {LAYERS.map((opt) => (
            <Pressable
              key={opt.id}
              style={[styles.toggleBtn, layer === opt.id && styles.toggleBtnActive]}
              onPress={() => {
                onChangeLayer(opt.id);
                void Haptics.selectionAsync();
              }}
            >
              <Text style={[styles.toggleText, layer === opt.id && styles.toggleTextActive]}>
                {opt.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View
        style={styles.mapWrap}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      >
        <Svg width={width} height={height}>
          <Rect x="0" y="0" width={width} height={height} rx={14} fill={isDark ? colors.inset : '#F1F6FC'} />

          {/* Subtle map graticule */}
          {[0.25, 0.5, 0.75].map((r) => (
            <G key={r}>
              <Line
                x1={0}
                y1={height * r}
                x2={width}
                y2={height * r}
                stroke={isDark ? colors.grid : '#E2ECF7'}
                strokeWidth={1}
              />
              <Line
                x1={width * r}
                y1={0}
                x2={width * r}
                y2={height}
                stroke={isDark ? colors.grid : '#E2ECF7'}
                strokeWidth={1}
              />
            </G>
          ))}

          {/* Compass N indicator */}
          <SvgText x={width - 18} y={20} textAnchor="middle" fontSize="10" fontWeight="800" fill={colors.muted}>
            N
          </SvgText>

          {/* Soft route casing */}
          <Polyline
            points={fullPts}
            fill="none"
            stroke={colors.text}
            strokeOpacity={isDark ? 0.32 : 0.14}
            strokeWidth={10}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Weather-colored polyline segments */}
          {segments.map((seg) => (
            <Polyline
              key={seg.key}
              points={seg.pts}
              fill="none"
              stroke={seg.color}
              strokeWidth={6}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}

          {/* Interactive stop dots */}
          {route.points.map((point, idx) => {
            const p = project(point.lat, point.lon);
            const isSelected = idx === selectedIndex;
            const isEndpoint = idx === 0 || idx === route.points.length - 1;
            const color = colorForMapLayer(point, layer);
            return (
              <G
                key={`pt-${idx}`}
                onPress={() => {
                  onSelectIndex(idx);
                  void Haptics.selectionAsync();
                }}
              >
                <Circle cx={p.x} cy={p.y} r={16} fill="transparent" />
                <Circle
                  cx={p.x}
                  cy={p.y}
                  r={isSelected ? 8.5 : isEndpoint ? 6.5 : 4}
                  fill={isSelected ? colors.text : color}
                  stroke={colors.surface}
                  strokeWidth={isSelected ? 3 : 2}
                />
              </G>
            );
          })}

          {/* Origin & Destination labels */}
          <SvgText
            x={Math.max(32, Math.min(width - 32, startProj.x))}
            y={Math.max(16, startProj.y - 12)}
            textAnchor="middle"
            fontSize="10"
            fontWeight="800"
            fill={colors.text}
          >
            {route.fromLabel.split(',')[0]}
          </SvgText>
          <SvgText
            x={Math.max(32, Math.min(width - 32, endProj.x))}
            y={Math.min(height - 8, endProj.y + 18)}
            textAnchor="middle"
            fontSize="10"
            fontWeight="800"
            fill={colors.text}
          >
            {route.toLabel.split(',')[0]}
          </SvgText>
        </Svg>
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
    marginBottom: 12,
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  sub: {
    fontSize: 12,
    color: colors.muted,
    marginTop: 1,
  },
  toggleRow: {
    flexDirection: 'row',
    backgroundColor: colors.track,
    borderRadius: 10,
    padding: 3,
    gap: 2,
  },
  toggleBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
  },
  toggleBtnActive: {
    backgroundColor: colors.surface,
  },
  toggleText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
  },
  toggleTextActive: {
    color: colors.text,
  },
  mapWrap: {
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.grid,
  },
}));
