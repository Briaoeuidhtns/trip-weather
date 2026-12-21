import React, { useId, useMemo, useRef, useState } from 'react';
import * as Haptics from 'expo-haptics';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import {
  formatDistance,
  formatTemp,
  formatTime,
  type UnitSystem,
  type WeatherPoint,
} from '@trip-weather/core';
import { WeatherGlyph } from './WeatherGlyph';
import { createThemedStyles } from '../theme';

type LivingSkyRibbonProps = {
  points: WeatherPoint[];
  selectedIndex: number;
  onSelectIndex?: (index: number) => void;
  units: UnitSystem;
  compact?: boolean;
  label?: string;
  trailingLabel?: string;
};

export function LivingSkyRibbon({
  points,
  selectedIndex,
  onSelectIndex,
  units,
  compact = false,
  label,
  trailingLabel,
}: LivingSkyRibbonProps) {
  const { styles } = useStyles();
  const uid = useId().replace(/:/g, '');
  const [ribbonWidth, setRibbonWidth] = useState(320);
  const lastIndexRef = useRef(selectedIndex);
  lastIndexRef.current = selectedIndex;

  const lastIndex = Math.max(1, points.length - 1);
  const selected = points[selectedIndex] ?? points[0];
  const interactive = typeof onSelectIndex === 'function';

  const handleTouchX = (locationX: number) => {
    if (!interactive || ribbonWidth <= 0 || points.length <= 1) return;
    const clamped = Math.max(0, Math.min(ribbonWidth, locationX));
    const idx = Math.round((clamped / ribbonWidth) * lastIndex);
    if (idx !== lastIndexRef.current) {
      lastIndexRef.current = idx;
      void Haptics.selectionAsync();
      onSelectIndex(idx);
    }
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          interactive && Math.abs(gesture.dx) > 6 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.2,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => handleTouchX(evt.nativeEvent.locationX),
        onPanResponderMove: (evt) => handleTouchX(evt.nativeEvent.locationX),
      }),
    [interactive, ribbonWidth, points.length],
  );

  if (points.length === 0) return null;

  const ribbonHeight = compact ? 64 : 138;
  const maxGlyphs = Math.min(points.length, compact ? 4 : 5);
  const glyphIndices: number[] = [];
  for (let slot = 0; slot < maxGlyphs; slot += 1) {
    const idx = Math.round((slot / Math.max(1, maxGlyphs - 1)) * lastIndex);
    if (!glyphIndices.includes(idx)) glyphIndices.push(idx);
  }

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

  const selectedLeftPct = (selectedIndex / lastIndex) * 100;
  const topGradId = `skyTop-${uid}`;
  const bottomGradId = `skyBottom-${uid}`;
  const horizonGradId = `horizonFade-${uid}`;

  if (compact) {
    return (
      <View style={styles.compactWrap}>
        {label || trailingLabel ? (
          <View style={styles.compactHeader}>
            <Text style={styles.compactLabel} numberOfLines={1}>
              {label ?? `${selected.label} · ${formatTime(selected.eta)}`}
            </Text>
            {trailingLabel ? <Text style={styles.compactTrail}>{trailingLabel}</Text> : null}
          </View>
        ) : null}

        <Pressable
          style={[styles.ribbonWrap, { height: ribbonHeight, borderRadius: 12 }]}
          onLayout={(e) => setRibbonWidth(e.nativeEvent.layout.width)}
          onPress={interactive ? (e) => handleTouchX(e.nativeEvent.locationX) : undefined}
          {...(interactive ? panResponder.panHandlers : {})}
        >
          <Svg width="100%" height={ribbonHeight} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id={topGradId} x1="0" y1="0" x2="1" y2="0">
                {points.map((p, i) => (
                  <Stop key={`t-${i}`} offset={`${(i / lastIndex) * 100}%`} stopColor={p.skyColors[0]} />
                ))}
              </LinearGradient>
              <LinearGradient id={bottomGradId} x1="0" y1="0" x2="1" y2="0">
                {points.map((p, i) => (
                  <Stop key={`b-${i}`} offset={`${(i / lastIndex) * 100}%`} stopColor={p.skyColors[1]} />
                ))}
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height={ribbonHeight} fill={`url(#${topGradId})`} />
            <Rect x="0" y={ribbonHeight * 0.45} width="100%" height={ribbonHeight * 0.55} fill={`url(#${bottomGradId})`} opacity={0.65} />
          </Svg>

          <View style={styles.glyphRow} pointerEvents="none">
            {glyphIndices.map((idx) => {
              const p = points[idx];
              return (
                <View key={idx} style={styles.compactGlyphCol}>
                  <WeatherGlyph kind={p.weatherKind} isDay={p.isDay} size={22} />
                  <Text style={styles.compactGlyphTemp}>{formatTemp(p.temperature, units, false)}</Text>
                </View>
              );
            })}
          </View>

          {interactive ? (
            <View style={[styles.needle, { left: `${selectedLeftPct}%` }]} pointerEvents="none">
              <View style={styles.needleKnob} />
            </View>
          ) : null}
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.kicker}>SKY ALONG YOUR DRIVE</Text>
        <Text style={styles.summary}>
          {selected.label} · {formatTime(selected.eta)} · {selected.weatherLabel} ·{' '}
          {formatTemp(selected.temperature, units)}
        </Text>
      </View>

      <Pressable
        style={styles.ribbonWrap}
        onLayout={(e) => setRibbonWidth(e.nativeEvent.layout.width)}
        onPress={(e) => handleTouchX(e.nativeEvent.locationX)}
        {...panResponder.panHandlers}
      >
        <Svg width="100%" height={138} style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id={topGradId} x1="0" y1="0" x2="1" y2="0">
              {points.map((p, i) => (
                <Stop key={`t-${i}`} offset={`${(i / lastIndex) * 100}%`} stopColor={p.skyColors[0]} />
              ))}
            </LinearGradient>
            <LinearGradient id={bottomGradId} x1="0" y1="0" x2="1" y2="0">
              {points.map((p, i) => (
                <Stop key={`b-${i}`} offset={`${(i / lastIndex) * 100}%`} stopColor={p.skyColors[1]} />
              ))}
            </LinearGradient>
            <LinearGradient id={horizonGradId} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
              <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.22" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="138" fill={`url(#${topGradId})`} />
          <Rect x="0" y="64" width="100%" height="74" fill={`url(#${bottomGradId})`} opacity={0.65} />
          <Rect x="0" y="0" width="100%" height="138" fill={`url(#${horizonGradId})`} />
        </Svg>

        {transitions.map((t) => (
          <View
            key={`${t.label}-${t.index}`}
            style={[styles.transitionPill, { left: `${(t.index / lastIndex) * 100}%` }]}
            pointerEvents="none"
          >
            <Text style={styles.transitionText}>{t.label === 'Sunrise' ? '☀ Sunrise' : '☾ Sunset'}</Text>
          </View>
        ))}

        {/* Weather glyphs */}
        <View style={styles.glyphRow} pointerEvents="none">
          {glyphIndices.map((idx) => {
            const p = points[idx];
            const isSelected = idx === selectedIndex;
            return (
              <View key={idx} style={styles.glyphCol}>
                <WeatherGlyph kind={p.weatherKind} isDay={p.isDay} size={isSelected ? 36 : 30} />
                <Text style={styles.glyphTemp}>{formatTemp(p.temperature, units, false)}</Text>
                {p.precipitationProbability >= 20 ? (
                  <View style={styles.rainBadge}>
                    <Text style={styles.rainBadgeText}>{p.precipitationProbability}%</Text>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>

        {/* Active scrub needle */}
        <View style={[styles.needle, { left: `${selectedLeftPct}%` }]} pointerEvents="none">
          <View style={styles.needleKnob} />
        </View>
      </Pressable>

      <View style={styles.footer}>
        <Text style={styles.tick}>Start · {formatTime(points[0].eta)}</Text>
        <Text style={styles.tickStrong}>
          {formatDistance(selected.distanceMiles, units)} / {formatDistance(points[lastIndex].distanceMiles, units)}
        </Text>
        <Text style={styles.tick}>Arrive · {formatTime(points[lastIndex].eta)}</Text>
      </View>
      <Text style={styles.scrubHint}>Drag across the sky to scrub your drive</Text>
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
    marginBottom: 10,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: colors.accent,
    marginBottom: 2,
  },
  summary: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  ribbonWrap: {
    height: 138,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
  },
  transitionPill: {
    position: 'absolute',
    top: 8,
    transform: [{ translateX: -34 }],
    backgroundColor: 'rgba(15, 30, 46, 0.56)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  transitionText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  glyphRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  glyphCol: {
    alignItems: 'center',
    gap: 2,
  },
  glyphTemp: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
    textShadowColor: 'rgba(15, 30, 46, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  rainBadge: {
    backgroundColor: 'rgba(15, 30, 46, 0.45)',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  rainBadgeText: {
    color: '#E0F2FE',
    fontSize: 10,
    fontWeight: '700',
  },
  needle: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 6,
  },
  needleKnob: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    borderColor: '#0F1E2E',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  tick: {
    fontSize: 11,
    color: colors.muted,
    fontWeight: '600',
  },
  tickStrong: {
    fontSize: 11,
    color: colors.text,
    fontWeight: '700',
  },
  scrubHint: {
    marginTop: 4,
    fontSize: 11,
    color: colors.muted,
    textAlign: 'center',
  },
  compactWrap: {
    gap: 6,
  },
  compactHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  compactLabel: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: colors.secondary,
  },
  compactTrail: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.text,
  },
  compactGlyphCol: {
    alignItems: 'center',
    gap: 1,
  },
  compactGlyphTemp: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 11,
    textShadowColor: 'rgba(15, 30, 46, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
}));
