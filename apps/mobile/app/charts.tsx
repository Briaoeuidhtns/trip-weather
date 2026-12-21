import React, { useMemo, useRef, useState } from 'react';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import {
  buildChartPointRows,
  buildPointsForDeparture,
  formatElevation,
  formatOffsetLabel,
  formatSnowfall,
  formatSpeed,
  formatTemp,
  formatTime,
} from '@trip-weather/core';
import { useTrip } from '../src/state/TripContext';
import { createThemedStyles } from '../src/theme';

type AxisMode = 'eta' | 'dist';

type BandProps = {
  title: string;
  valueLabel: string;
  accentColor: string;
  secondaryColor?: string;
  secondaryLabel?: string;
  values: number[];
  secondaryValues?: number[];
  compareValues?: number[];
  minVal: number;
  maxVal: number;
  selectedIndex: number;
  width: number;
  axisLabels?: string[];
  freezingThreshold?: number;
  onSelectIndex: (idx: number) => void;
};

function SyncChartBand({
  title,
  valueLabel,
  accentColor,
  secondaryColor,
  secondaryLabel,
  values,
  secondaryValues,
  compareValues,
  minVal,
  maxVal,
  selectedIndex,
  width,
  axisLabels,
  freezingThreshold,
  onSelectIndex,
}: BandProps) {
  const { styles, colors } = useStyles();
  const lastIdxRef = useRef(selectedIndex);
  lastIdxRef.current = selectedIndex;

  const padX = 12;
  const padY = 12;
  const plotHeight = 94;
  const totalHeight = axisLabels ? plotHeight + 22 : plotHeight;
  const span = Math.max(1, maxVal - minVal);
  const count = values.length;

  const toCoords = (arr: number[]) =>
    arr.map((v, i) => ({
      x: padX + (i / Math.max(1, count - 1)) * Math.max(10, width - padX * 2),
      y: padY + (1 - Math.max(0, Math.min(1, (v - minVal) / span))) * (plotHeight - padY * 2),
    }));

  const primaryCoords = toCoords(values);
  const primaryPath = primaryCoords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  const secPath = secondaryValues
    ? toCoords(secondaryValues)
        .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
        .join(' ')
    : null;

  const cmpPath = compareValues
    ? toCoords(compareValues)
        .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
        .join(' ')
    : null;

  const active = primaryCoords[selectedIndex] ?? primaryCoords[0];

  const handleTouch = (locationX: number) => {
    if (width <= padX * 2 || count <= 1) return;
    const ratio = Math.max(0, Math.min(1, (locationX - padX) / (width - padX * 2)));
    const idx = Math.round(ratio * (count - 1));
    if (idx !== lastIdxRef.current) {
      lastIdxRef.current = idx;
      void Haptics.selectionAsync();
      onSelectIndex(idx);
    }
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, g) =>
          Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => handleTouch(evt.nativeEvent.locationX),
        onPanResponderMove: (evt) => handleTouch(evt.nativeEvent.locationX),
      }),
    [width, count],
  );

  const freezeY =
    typeof freezingThreshold === 'number' &&
    freezingThreshold >= minVal &&
    freezingThreshold <= maxVal
      ? padY + (1 - (freezingThreshold - minVal) / span) * (plotHeight - padY * 2)
      : null;

  return (
    <View style={styles.bandCard}>
      <View style={styles.bandHeader}>
        <View style={styles.bandTitleWrap}>
          <Text style={styles.bandTitle}>{title}</Text>
          {secondaryLabel ? <Text style={styles.bandSecondary}>{secondaryLabel}</Text> : null}
        </View>
        <Text style={[styles.bandValue, { color: accentColor }]}>{valueLabel}</Text>
      </View>

      <Pressable
        onPress={(e) => handleTouch(e.nativeEvent.locationX)}
        {...panResponder.panHandlers}
      >
        <Svg width={width} height={totalHeight}>
          <Line x1={padX} y1={padY} x2={width - padX} y2={padY} stroke={colors.grid} strokeDasharray="3 3" />
          <Line x1={padX} y1={plotHeight / 2} x2={width - padX} y2={plotHeight / 2} stroke={colors.grid} strokeDasharray="3 3" />
          <Line x1={padX} y1={plotHeight - padY} x2={width - padX} y2={plotHeight - padY} stroke={colors.grid} />

          {freezeY !== null ? (
            <Line
              x1={padX}
              y1={freezeY}
              x2={width - padX}
              y2={freezeY}
              stroke="#3B82F6"
              strokeWidth={1.2}
              strokeDasharray="4 4"
            />
          ) : null}

          {secPath && secondaryColor ? (
            <Path d={secPath} fill="none" stroke={secondaryColor} strokeWidth={1.8} strokeDasharray="4 3" opacity={0.75} />
          ) : null}

          {cmpPath ? (
            <Path d={cmpPath} fill="none" stroke="#16A34A" strokeWidth={2} strokeDasharray="5 4" />
          ) : null}

          <Path d={primaryPath} fill="none" stroke={accentColor} strokeWidth={2.8} strokeLinejoin="round" />

          {active ? (
            <>
              <Line
                x1={active.x}
                y1={padY - 4}
                x2={active.x}
                y2={plotHeight - padY + 4}
                stroke={colors.text}
                strokeWidth={1.4}
                strokeDasharray="3 3"
              />
              <Circle cx={active.x} cy={active.y} r={5} fill={accentColor} stroke={colors.surface} strokeWidth={2.2} />
            </>
          ) : null}

          {axisLabels && count >= 2
            ? [0, Math.floor((count - 1) / 2), count - 1].map((idx, slot) => {
                const pt = primaryCoords[idx];
                if (!pt) return null;
                return (
                  <SvgText
                    key={`${idx}-${slot}`}
                    x={slot === 0 ? padX : slot === 2 ? width - padX : pt.x}
                    y={plotHeight + 14}
                    textAnchor={slot === 0 ? 'start' : slot === 2 ? 'end' : 'middle'}
                    fontSize="10"
                    fontWeight="700"
                    fill={colors.muted}
                  >
                    {axisLabels[idx]}
                  </SvgText>
                );
              })
            : null}
        </Svg>
      </Pressable>
    </View>
  );
}

export default function ChartsScreen() {
  const { styles, colors } = useStyles();
  const router = useRouter();
  const { activeRoute, selectedIndex, selectedPoint, setSelectedIndex, units } = useTrip();
  const [axisMode, setAxisMode] = useState<AxisMode>('eta');
  const [compareBest, setCompareBest] = useState(false);
  const [chartWidth, setChartWidth] = useState(300);

  const rows = useMemo(
    () => (activeRoute ? buildChartPointRows(activeRoute.points, units) : []),
    [activeRoute, units],
  );

  const recommendedOpt = useMemo(
    () => activeRoute?.departureOptions.find((o) => o.isRecommended && o.offsetHours !== 0) ?? null,
    [activeRoute],
  );

  const compareRows = useMemo(() => {
    if (!activeRoute || !compareBest || !recommendedOpt) return null;
    const altPoints = buildPointsForDeparture(activeRoute.base, recommendedOpt.departAt);
    return buildChartPointRows(altPoints, units);
  }, [activeRoute, compareBest, recommendedOpt, units]);

  if (!activeRoute || !selectedPoint || rows.length < 2) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>Plan a route on the home screen to view synchronized forecast curves.</Text>
      </View>
    );
  }

  const activeRow = rows[selectedIndex] ?? rows[0];
  const temps = rows.map((r) => r.temp);
  const feels = rows.map((r) => r.feels);
  const allTemps = [...temps, ...feels, ...(compareRows?.map((r) => r.temp) ?? [])];
  const tempMin = Math.min(...allTemps) - 4;
  const tempMax = Math.max(...allTemps) + 4;

  const winds = rows.map((r) => r.gusts);
  const crosswinds = rows.map((r) => r.crosswind);
  const windMax = Math.max(20, ...winds, ...(compareRows?.map((r) => r.gusts) ?? [])) + 5;

  const axisLabels = rows.map((r) => (axisMode === 'eta' ? r.etaLabel : r.distLabel));

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      {/* Controls Row */}
      <View style={styles.controlsRow}>
        <View style={styles.segment}>
          <Pressable
            style={[styles.segBtn, axisMode === 'eta' && styles.segBtnActive]}
            onPress={() => {
              setAxisMode('eta');
              void Haptics.selectionAsync();
            }}
          >
            <Text style={[styles.segText, axisMode === 'eta' && styles.segTextActive]}>ETA Time</Text>
          </Pressable>
          <Pressable
            style={[styles.segBtn, axisMode === 'dist' && styles.segBtnActive]}
            onPress={() => {
              setAxisMode('dist');
              void Haptics.selectionAsync();
            }}
          >
            <Text style={[styles.segText, axisMode === 'dist' && styles.segTextActive]}>Distance</Text>
          </Pressable>
        </View>

        {recommendedOpt ? (
          <Pressable
            style={[styles.compareChip, compareBest && styles.compareChipActive]}
            onPress={() => {
              setCompareBest((v) => !v);
              void Haptics.selectionAsync();
            }}
          >
            <Text style={[styles.compareText, compareBest && styles.compareTextActive]}>
              Compare {formatOffsetLabel(recommendedOpt.offsetHours)} Best
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* Active Stop Synchronized Readout Card */}
      <View style={styles.readoutCard}>
        <View style={styles.readoutHeader}>
          <View style={styles.readoutTitleWrap}>
            <Text style={styles.readoutStop} numberOfLines={1}>
              {selectedPoint.label} · {formatTime(selectedPoint.eta)}
            </Text>
            <Text style={styles.readoutSub}>{selectedPoint.weatherLabel} · Drag any chart to scrub</Text>
          </View>
          <Pressable
            style={styles.stopLinkBtn}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push(`/stops/${selectedIndex}`);
            }}
          >
            <Text style={styles.stopLinkText}>Details</Text>
            <ChevronRight size={13} color={colors.accent} />
          </Pressable>
        </View>

        <View style={styles.readoutGrid}>
          <View style={styles.readoutTile}>
            <Text style={styles.tileLabel}>Temp / Elev</Text>
            <Text style={[styles.tileVal, { color: '#F97316' }]}>
              {formatTemp(selectedPoint.temperature, units)} · {formatElevation(selectedPoint.elevationFeet, units)}
            </Text>
          </View>
          <View style={styles.readoutTile}>
            <Text style={styles.tileLabel}>Rain / Snow</Text>
            <Text style={[styles.tileVal, { color: colors.rain }]}>
              {selectedPoint.precipitationProbability}% · {formatSnowfall(selectedPoint.snowfall, units)}
            </Text>
          </View>
          <View style={styles.readoutTile}>
            <Text style={styles.tileLabel}>Sun Glare</Text>
            <Text style={[styles.tileVal, { color: '#EF4444' }]}>
              {selectedPoint.isDay ? `${selectedPoint.glareRisk}% (${selectedPoint.sunDirection})` : 'Night'}
            </Text>
          </View>
          <View style={styles.readoutTile}>
            <Text style={styles.tileLabel}>Gusts / Cross</Text>
            <Text style={[styles.tileVal, { color: '#8B5CF6' }]}>
              {formatSpeed(selectedPoint.windGusts, units)} / {formatSpeed(selectedPoint.crosswindSpeed, units)}
            </Text>
          </View>
        </View>
      </View>

      {/* 4 Synchronized Stacked Chart Bands */}
      <View
        style={styles.bandsStack}
        onLayout={(e) => {
          const inner = Math.max(220, e.nativeEvent.layout.width - 28);
          setChartWidth(inner);
        }}
      >
        <SyncChartBand
          title="Temperature"
          secondaryLabel="dashed: feels like"
          valueLabel={`${activeRow.temp}°${units === 'metric' ? 'C' : 'F'}`}
          accentColor="#F97316"
          secondaryColor="#FB7185"
          values={temps}
          secondaryValues={feels}
          compareValues={compareRows?.map((r) => r.temp)}
          minVal={tempMin}
          maxVal={tempMax}
          freezingThreshold={units === 'metric' ? 0 : 32}
          selectedIndex={selectedIndex}
          width={chartWidth}
          onSelectIndex={setSelectedIndex}
        />

        <SyncChartBand
          title="Precip chance %"
          secondaryLabel="dashed: cloud cover"
          valueLabel={`${activeRow.precip}%`}
          accentColor="#0284C7"
          secondaryColor="#94A3B8"
          values={rows.map((r) => r.precip)}
          secondaryValues={rows.map((r) => r.cloud)}
          compareValues={compareRows?.map((r) => r.precip)}
          minVal={0}
          maxVal={100}
          selectedIndex={selectedIndex}
          width={chartWidth}
          onSelectIndex={setSelectedIndex}
        />

        <SyncChartBand
          title="Forward sun glare %"
          valueLabel={`${activeRow.glare}%`}
          accentColor="#EF4444"
          values={rows.map((r) => r.glare)}
          compareValues={compareRows?.map((r) => r.glare)}
          minVal={0}
          maxVal={100}
          selectedIndex={selectedIndex}
          width={chartWidth}
          onSelectIndex={setSelectedIndex}
        />

        <SyncChartBand
          title="Wind gusts"
          secondaryLabel="dashed: crosswind"
          valueLabel={`${activeRow.gusts} ${units === 'metric' ? 'km/h' : 'mph'}`}
          accentColor="#EC4899"
          secondaryColor="#8B5CF6"
          values={winds}
          secondaryValues={crosswinds}
          compareValues={compareRows?.map((r) => r.gusts)}
          minVal={0}
          maxVal={windMax}
          selectedIndex={selectedIndex}
          width={chartWidth}
          axisLabels={axisLabels}
          onSelectIndex={setSelectedIndex}
        />
      </View>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  scroll: {
    padding: 16,
    paddingBottom: 42,
    gap: 12,
  },
  emptyWrap: {
    flex: 1,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: 15,
    color: colors.secondary,
    textAlign: 'center',
    lineHeight: 22,
  },
  controlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.track,
    borderRadius: 10,
    padding: 3,
    gap: 2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 7,
  },
  segBtnActive: {
    backgroundColor: colors.surface,
  },
  segText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  segTextActive: {
    color: colors.text,
  },
  compareChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  compareChipActive: {
    backgroundColor: colors.success,
    borderColor: colors.successBorder,
  },
  compareText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.secondary,
  },
  compareTextActive: {
    color: colors.successText,
  },
  readoutCard: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  readoutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  readoutTitleWrap: {
    flex: 1,
    minWidth: 0,
  },
  readoutStop: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  readoutSub: {
    fontSize: 12,
    color: colors.muted,
    marginTop: 1,
  },
  stopLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  stopLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
  readoutGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  readoutTile: {
    width: '47%',
    flexGrow: 1,
    backgroundColor: colors.inset,
    borderRadius: 12,
    padding: 9,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 2,
  },
  tileLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
  },
  tileVal: {
    fontSize: 13,
    fontWeight: '800',
  },
  bandsStack: {
    gap: 10,
  },
  bandCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  bandHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  bandTitleWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  bandTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  bandSecondary: {
    fontSize: 11,
    color: colors.muted,
    fontWeight: '600',
  },
  bandValue: {
    fontSize: 15,
    fontWeight: '800',
  },
}));
