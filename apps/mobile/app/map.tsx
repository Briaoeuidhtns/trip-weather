import React from 'react';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { ChevronRight, Clock, CloudRain, Mountain, Wind } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import {
  formatDayTime,
  formatDistance,
  formatElevation,
  formatOffsetLabel,
  formatSpeed,
  formatTemp,
  formatTime,
  isSameDepartureMinute,
} from '@trip-weather/core';
import { LivingSkyRibbon } from '../src/components/LivingSkyRibbon';
import { RouteMap } from '../src/components/RouteMap';
import { WeatherGlyph } from '../src/components/WeatherGlyph';
import { useTrip } from '../src/state/TripContext';
import { createThemedStyles } from '../src/theme';

export default function MapScreen() {
  const { styles, colors } = useStyles();
  const router = useRouter();
  const { height: windowHeight } = useWindowDimensions();
  const {
    activeRoute,
    departAt,
    selectedIndex,
    selectedPoint,
    setSelectedIndex,
    mapLayer,
    setMapLayer,
    isPreviewing,
    setPreviewDepartAt,
    commitPreviewDeparture,
    units,
  } = useTrip();

  if (!activeRoute || !selectedPoint) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>Plan a route on the home screen to explore the interactive corridor map.</Text>
      </View>
    );
  }

  const mapHeight = Math.max(260, Math.min(380, Math.round(windowHeight * 0.38)));

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      {/* Departure offset quick-shift strip */}
      {activeRoute.departureOptions.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.offsetRow}>
          {activeRoute.departureOptions.map((opt) => {
            const isSelected = isSameDepartureMinute(opt.departAt, activeRoute.departAt);
            return (
              <Pressable
                key={opt.offsetHours}
                style={[styles.offsetChip, isSelected && styles.offsetChipActive]}
                onPress={() => {
                  setPreviewDepartAt(isSameDepartureMinute(opt.departAt, departAt) ? null : opt.departAt);
                  void Haptics.selectionAsync();
                }}
              >
                <Text style={[styles.offsetText, isSelected && styles.offsetTextActive]}>
                  {formatOffsetLabel(opt.offsetHours)} · {formatTime(opt.departAt)}
                </Text>
                {opt.isRecommended ? <Text style={styles.bestTag}>Best</Text> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* Full Route Map with Color Scale Legend (no overlapping overlays) */}
      <RouteMap
        route={activeRoute}
        selectedIndex={selectedIndex}
        onSelectIndex={setSelectedIndex}
        layer={mapLayer}
        onChangeLayer={setMapLayer}
        units={units}
        mapHeight={mapHeight}
        showLegend
      />

      {/* Docked Living Sky Timeline Scrubber */}
      <View style={styles.card}>
        <LivingSkyRibbon
          points={activeRoute.points}
          selectedIndex={selectedIndex}
          onSelectIndex={setSelectedIndex}
          units={units}
          compact
          label={`Scrub drive · ${selectedPoint.label}`}
          trailingLabel={`${formatDistance(selectedPoint.distanceMiles, units)} / ${formatDistance(activeRoute.totalMiles, units)}`}
        />
      </View>

      {/* Selected Stop Summary Card */}
      <View style={styles.card}>
        <View style={styles.stopHeader}>
          <WeatherGlyph kind={selectedPoint.weatherKind} isDay={selectedPoint.isDay} size={42} />
          <View style={styles.stopCopy}>
            <Text style={styles.stopLabel} numberOfLines={1}>
              {selectedPoint.label} · {formatDayTime(selectedPoint.eta)}
            </Text>
            <View style={styles.stopTempRow}>
              <Text style={styles.stopTemp}>{formatTemp(selectedPoint.temperature, units)}</Text>
              <Text style={styles.stopCond} numberOfLines={1}>
                {selectedPoint.weatherLabel}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.miniStats}>
          <View style={styles.miniStat}>
            <CloudRain size={13} color={colors.rain} />
            <Text style={styles.miniStatText}>{selectedPoint.precipitationProbability}%</Text>
          </View>
          <View style={styles.miniStat}>
            <Wind size={13} color={colors.secondary} />
            <Text style={styles.miniStatText}>{formatSpeed(selectedPoint.windGusts, units)}</Text>
          </View>
          <View style={styles.miniStat}>
            <Mountain size={13} color={colors.secondary} />
            <Text style={styles.miniStatText}>{formatElevation(selectedPoint.elevationFeet, units)}</Text>
          </View>
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            style={styles.detailBtn}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push(`/stops/${selectedIndex}`);
            }}
          >
            <Text style={styles.detailBtnText}>Stop deep-dive (±6h)</Text>
            <ChevronRight size={15} color={colors.accent} />
          </Pressable>

          {isPreviewing ? (
            <Pressable
              style={styles.lockBtn}
              onPress={() => {
                commitPreviewDeparture();
              }}
            >
              <Clock size={14} color="#FFFFFF" />
              <Text style={styles.lockBtnText}>Lock {formatDayTime(activeRoute.departAt)}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  scroll: {
    padding: 16,
    paddingBottom: 40,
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
  offsetRow: {
    gap: 8,
    paddingVertical: 2,
  },
  offsetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  offsetChipActive: {
    backgroundColor: colors.selected,
    borderColor: colors.accent,
  },
  offsetText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.secondary,
  },
  offsetTextActive: {
    color: colors.accent,
  },
  bestTag: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.successText,
    backgroundColor: colors.successBadge,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    overflow: 'hidden',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  stopHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stopCopy: {
    flex: 1,
    minWidth: 0,
  },
  stopLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
  stopTempRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 2,
  },
  stopTemp: {
    fontSize: 26,
    fontWeight: '800',
    color: colors.text,
  },
  stopCond: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.secondary,
  },
  miniStats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  miniStat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
  },
  miniStatText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  detailBtn: {
    flex: 1,
    minWidth: 150,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 42,
    borderRadius: 12,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  detailBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.accent,
  },
  lockBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#0F766E',
  },
  lockBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
}));
