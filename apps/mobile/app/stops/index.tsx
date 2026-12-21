import React from 'react';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  formatDistance,
  formatTemp,
  formatTime,
  getStopHazardBadge,
  type StopHazardBadge,
} from '@trip-weather/core';
import { WeatherGlyph } from '../../src/components/WeatherGlyph';
import { useTrip } from '../../src/state/TripContext';
import { createThemedStyles } from '../../src/theme';

export default function StopsRoadbookScreen() {
  const { styles, colors } = useStyles();
  const router = useRouter();
  const { activeRoute, selectedIndex, setSelectedIndex, units } = useTrip();

  if (!activeRoute) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>Plan a route on the home screen to inspect stop-by-stop weather.</Text>
      </View>
    );
  }

  function badgePalette(tone: StopHazardBadge['tone']) {
    if (tone === 'alert') return { bg: colors.danger, fg: colors.dangerText, bd: colors.dangerBorder };
    if (tone === 'caution') return { bg: colors.warning, fg: colors.warningText, bd: colors.warningBorder };
    if (tone === 'info') return { bg: colors.raised, fg: colors.infoText, bd: colors.infoBorder };
    return { bg: colors.success, fg: colors.successText, bd: colors.successBorder };
  }

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <View style={styles.headerBlock}>
        <Text style={styles.routeTitle} numberOfLines={1}>
          {activeRoute.fromLabel.split(',')[0]} → {activeRoute.toLabel.split(',')[0]}
        </Text>
        <Text style={styles.routeSub}>
          {activeRoute.points.length} stops · Tap any stretch for full telemetry &amp; ±6h hourly forecast
        </Text>
      </View>

      {activeRoute.points.map((point, idx) => {
        const isSelected = idx === selectedIndex;
        const badge = getStopHazardBadge(point, units);
        const pal = badgePalette(badge.tone);
        return (
          <Pressable
            key={`${point.lat}-${point.lon}-${idx}`}
            style={[styles.rowCard, isSelected && styles.rowCardSelected]}
            onPress={() => {
              setSelectedIndex(idx);
              void Haptics.selectionAsync();
              router.push(`/stops/${idx}`);
            }}
          >
            <View style={[styles.skyDot, { backgroundColor: point.skyColors[0] }]} />
            <WeatherGlyph kind={point.weatherKind} isDay={point.isDay} size={30} />

            <View style={styles.rowBody}>
              <Text style={styles.stopName} numberOfLines={1}>
                {point.label}
              </Text>
              <Text style={styles.stopMeta} numberOfLines={1}>
                {formatTime(point.eta)} · {formatDistance(point.distanceMiles, units)} · {point.weatherLabel}
              </Text>
            </View>

            <View style={styles.rowRight}>
              <Text style={styles.tempText}>{formatTemp(point.temperature, units)}</Text>
              <View style={[styles.badge, { backgroundColor: pal.bg, borderColor: pal.bd }]}>
                <Text style={[styles.badgeText, { color: pal.fg }]}>{badge.label}</Text>
              </View>
            </View>

            <ChevronRight size={16} color={colors.muted} />
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  scroll: {
    padding: 16,
    paddingBottom: 42,
    gap: 10,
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
  headerBlock: {
    marginBottom: 4,
    gap: 2,
  },
  routeTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.text,
  },
  routeSub: {
    fontSize: 12,
    color: colors.secondary,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  rowCardSelected: {
    backgroundColor: colors.selected,
    borderColor: colors.accent,
  },
  skyDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  stopName: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  stopMeta: {
    fontSize: 12,
    color: colors.secondary,
  },
  rowRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  tempText: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
}));
