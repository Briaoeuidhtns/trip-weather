import React, { useEffect, useMemo, useState } from 'react';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Calendar, Check, Clock, Map as MapIcon, Snowflake, Sparkles, Sun } from 'lucide-react-native';
import {
  buildDepartureMatrix,
  buildPointsForDeparture,
  formatDayTime,
  formatDistance,
  formatDuration,
  formatTemp,
  formatTime,
  matchesDepartureFilters,
  scoreRoutePoints,
  type DepartureFilters,
  type DepartureMatrixSlot,
  type ScoreTier,
} from '@trip-weather/core';
import { LivingSkyRibbon } from '../src/components/LivingSkyRibbon';
import { WeatherGlyph } from '../src/components/WeatherGlyph';
import { useTrip } from '../src/state/TripContext';
import { createThemedStyles } from '../src/theme';

export default function DeparturesScreen() {
  const { styles, colors } = useStyles();
  const router = useRouter();
  const { activeRoute, units, commitDepartureDate, setPreviewOffsetHours } = useTrip();

  const [filters, setFilters] = useState<DepartureFilters>({
    avoidFreeze: false,
    daylightOnly: false,
    lowGlare: false,
  });

  const matrix = useMemo(() => {
    if (!activeRoute) return null;
    return buildDepartureMatrix(activeRoute.base, activeRoute.departAt, units);
  }, [activeRoute, units]);

  const [selectedDayIndex, setSelectedDayIndex] = useState(0);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);

  useEffect(() => {
    if (!matrix || matrix.days.length === 0) return;
    const defaultSlot = matrix.bestSlot ?? matrix.days[0].slots.find((s) => s.available) ?? null;
    if (defaultSlot) {
      setSelectedDayIndex(defaultSlot.dayIndex);
      setSelectedSlotId(defaultSlot.id);
    }
  }, [matrix]);

  const activeDay = useMemo(() => {
    if (!matrix || matrix.days.length === 0) return null;
    return matrix.days.find((d) => d.dayIndex === selectedDayIndex) ?? matrix.days[0];
  }, [matrix, selectedDayIndex]);

  const selectedSlot: DepartureMatrixSlot | null = useMemo(() => {
    if (!matrix) return null;
    for (const day of matrix.days) {
      const found = day.slots.find((s) => s.id === selectedSlotId && s.available);
      if (found) return found;
    }
    return matrix.bestSlot ?? activeDay?.slots.find((s) => s.available) ?? null;
  }, [activeDay, matrix, selectedSlotId]);

  const currentSummary = useMemo(
    () => (activeRoute ? scoreRoutePoints(activeRoute.points) : null),
    [activeRoute],
  );

  const selectedPoints = useMemo(() => {
    if (!activeRoute || !selectedSlot) return null;
    return buildPointsForDeparture(activeRoute.base, selectedSlot.departAt);
  }, [activeRoute, selectedSlot]);

  if (!activeRoute || !matrix) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>Plan a route on the home screen to compare 7-day departure windows.</Text>
      </View>
    );
  }

  function tierColors(tier: ScoreTier) {
    if (tier === 'great') return { bg: colors.success, fg: colors.successText, bd: colors.successBorder };
    if (tier === 'good') return { bg: colors.raised, fg: colors.infoText, bd: colors.infoBorder };
    if (tier === 'fair') return { bg: colors.warning, fg: colors.warningText, bd: colors.warningBorder };
    return { bg: colors.danger, fg: colors.dangerText, bd: colors.dangerBorder };
  }

  function toggleFilter(key: keyof DepartureFilters) {
    setFilters((prev) => ({ ...prev, [key]: !prev[key] }));
    void Haptics.selectionAsync();
  }

  function handleSelectDay(dayIndex: number) {
    setSelectedDayIndex(dayIndex);
    const day = matrix?.days.find((d) => d.dayIndex === dayIndex);
    if (day?.bestSlotId) {
      setSelectedSlotId(day.bestSlotId);
    }
    void Haptics.selectionAsync();
  }

  function handleLockIn() {
    if (!selectedSlot) return;
    commitDepartureDate(selectedSlot.departAt);
    router.back();
  }

  function handlePreviewOnMap() {
    if (!selectedSlot) return;
    setPreviewOffsetHours(selectedSlot.offsetHours);
    void Haptics.selectionAsync();
    router.push('/map');
  }

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      {/* Route Summary Header */}
      <View style={styles.routeMetaCard}>
        <Text style={styles.routeTitle} numberOfLines={1}>
          {activeRoute.fromLabel.split(',')[0]} → {activeRoute.toLabel.split(',')[0]}
        </Text>
        <Text style={styles.routeSub}>
          {formatDistance(activeRoute.totalMiles, units)} · {formatDuration(activeRoute.totalMinutes)} · 7-day local forecast
        </Text>
      </View>

      {/* Filter Pills */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
        <Pressable
          style={[styles.filterChip, filters.avoidFreeze && styles.filterChipActive]}
          onPress={() => toggleFilter('avoidFreeze')}
        >
          <Snowflake size={13} color={filters.avoidFreeze ? colors.accent : colors.secondary} />
          <Text style={[styles.filterText, filters.avoidFreeze && styles.filterTextActive]}>Avoid freeze</Text>
        </Pressable>

        <Pressable
          style={[styles.filterChip, filters.daylightOnly && styles.filterChipActive]}
          onPress={() => toggleFilter('daylightOnly')}
        >
          <Sun size={13} color={filters.daylightOnly ? colors.accent : colors.secondary} />
          <Text style={[styles.filterText, filters.daylightOnly && styles.filterTextActive]}>Daylight only</Text>
        </Pressable>

        <Pressable
          style={[styles.filterChip, filters.lowGlare && styles.filterChipActive]}
          onPress={() => toggleFilter('lowGlare')}
        >
          <Sparkles size={13} color={filters.lowGlare ? colors.accent : colors.secondary} />
          <Text style={[styles.filterText, filters.lowGlare && styles.filterTextActive]}>Low glare</Text>
        </Pressable>
      </ScrollView>

      {/* 7-Day Selector Strip */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardHeaderLeft}>
            <Calendar size={15} color={colors.accent} />
            <Text style={styles.cardTitle}>Pick a day</Text>
          </View>
          {matrix.bestSlot ? (
            <Pressable
              style={styles.bestJumpChip}
              onPress={() => {
                setSelectedDayIndex(matrix.bestSlot!.dayIndex);
                setSelectedSlotId(matrix.bestSlot!.id);
                void Haptics.selectionAsync();
              }}
            >
              <Text style={styles.bestJumpText}>
                Best: {matrix.days.find((d) => d.dayIndex === matrix.bestSlot!.dayIndex)?.dayLabel} {matrix.bestSlot.timeLabel} ({matrix.bestSlot.score})
              </Text>
            </Pressable>
          ) : null}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayStrip}>
          {matrix.days.map((day) => {
            const isSelected = activeDay?.dayIndex === day.dayIndex;
            const bestTier = day.bestScore !== null ? tierColors(day.bestScore >= 85 ? 'great' : day.bestScore >= 70 ? 'good' : day.bestScore >= 55 ? 'fair' : 'poor') : null;
            return (
              <Pressable
                key={day.dayIndex}
                style={[styles.dayPill, isSelected && styles.dayPillSelected]}
                onPress={() => handleSelectDay(day.dayIndex)}
              >
                <Text style={[styles.dayName, isSelected && styles.dayNameSelected]}>{day.dayLabel}</Text>
                <Text style={styles.dayDate}>{day.dateLabel}</Text>
                {day.bestScore !== null && bestTier ? (
                  <View style={[styles.dayScoreBadge, { backgroundColor: bestTier.bg, borderColor: bestTier.bd }]}>
                    <Text style={[styles.dayScoreText, { color: bestTier.fg }]}>{day.bestScore}</Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Time Slots Grid (2 rows of 4 cleanly sized tiles — zero overflow) */}
        {activeDay ? (
          <View style={styles.slotGrid}>
            {activeDay.slots.map((slot) => {
              const isSelected = selectedSlot?.id === slot.id;
              const matches = matchesDepartureFilters(slot, filters);
              const palette = slot.available ? tierColors(slot.tier) : null;
              return (
                <Pressable
                  key={slot.id}
                  disabled={!slot.available}
                  style={[
                    styles.slotTile,
                    slot.available && palette
                      ? { backgroundColor: palette.bg, borderColor: isSelected ? colors.text : palette.bd }
                      : styles.slotTileDisabled,
                    isSelected && styles.slotTileSelected,
                    slot.available && !matches && styles.slotTileDimmed,
                  ]}
                  onPress={() => {
                    setSelectedSlotId(slot.id);
                    void Haptics.selectionAsync();
                  }}
                >
                  <Text style={styles.slotTime}>{slot.timeLabel}</Text>
                  {slot.available && palette ? (
                    <>
                      <Text style={[styles.slotScore, { color: palette.fg }]}>{slot.score}</Text>
                      <Text style={[styles.slotSub, { color: palette.fg }]} numberOfLines={1}>
                        {slot.isBest ? 'Best' : `${slot.summary?.peakPrecip ?? 0}% rain`}
                      </Text>
                    </>
                  ) : (
                    <Text style={styles.slotNA}>—</Text>
                  )}
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>

      {/* Window Inspector Card */}
      {selectedSlot && selectedSlot.summary && selectedPoints ? (
        <View style={styles.card}>
          <View style={styles.inspectorTop}>
            <View style={styles.inspectorCopy}>
              <Text style={styles.inspectorTitle}>Leave {formatDayTime(selectedSlot.departAt)}</Text>
              <Text style={styles.inspectorSub}>
                Arrive {formatTime(selectedSlot.arriveAt)} · {formatTemp(selectedSlot.summary.minTemp, units, false)}–
                {formatTemp(selectedSlot.summary.maxTemp, units)}
              </Text>
            </View>
            <View style={styles.inspectorScoreWrap}>
              <WeatherGlyph kind={selectedSlot.dominantKind} isDay={!selectedSlot.summary.hasNightDriving} size={26} />
              <Text style={styles.inspectorScore}>{selectedSlot.score}/100</Text>
            </View>
          </View>

          {/* Driving Score Factor Breakdown */}
          <View style={styles.factorsSection}>
            <Text style={styles.sectionKicker}>DRIVING SCORE BREAKDOWN</Text>
            {selectedSlot.factors.map((factor) => (
              <View key={factor.key} style={styles.factorRow}>
                <Text style={styles.factorLabel}>{factor.label}</Text>
                <View style={styles.factorTrack}>
                  <View
                    style={[
                      styles.factorFill,
                      { width: `${Math.max(4, factor.severityPct)}%`, backgroundColor: factor.color },
                    ]}
                  />
                </View>
                <Text style={styles.factorVal}>{factor.valueLabel}</Text>
              </View>
            ))}
          </View>

          {/* Side-by-Side Stacked Sky Comparison */}
          <View style={styles.compareSection}>
            <Text style={styles.sectionKicker}>SKY COMPARISON</Text>
            <LivingSkyRibbon
              points={activeRoute.points}
              selectedIndex={0}
              units={units}
              compact
              label={`Current plan (${formatDayTime(activeRoute.departAt)})`}
              trailingLabel={currentSummary ? `${currentSummary.score}/100` : undefined}
            />
            <LivingSkyRibbon
              points={selectedPoints}
              selectedIndex={0}
              units={units}
              compact
              label={`Selected (${formatDayTime(selectedSlot.departAt)})`}
              trailingLabel={`${selectedSlot.score}/100`}
            />
          </View>

          {/* Actions */}
          <View style={styles.actionStack}>
            <Pressable style={styles.primaryBtn} onPress={handleLockIn}>
              <Check size={16} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>Lock in {formatDayTime(selectedSlot.departAt)}</Text>
            </Pressable>
            <Pressable style={styles.secondaryBtn} onPress={handlePreviewOnMap}>
              <MapIcon size={15} color={colors.accent} />
              <Text style={styles.secondaryBtnText}>Preview this departure on Map</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={styles.footerNote}>
        <Clock size={13} color={colors.muted} />
        <Text style={styles.footerNoteText}>
          Scores evaluate rain, storms, freezing temps, forward sun glare, and crosswind gusts along every stretch.
        </Text>
      </View>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  scroll: {
    padding: 16,
    paddingBottom: 42,
    gap: 14,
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
  routeMetaCard: {
    gap: 2,
  },
  routeTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.text,
  },
  routeSub: {
    fontSize: 13,
    color: colors.secondary,
  },
  filterRow: {
    gap: 8,
    paddingVertical: 2,
  },
  filterChip: {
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
  filterChipActive: {
    backgroundColor: colors.selected,
    borderColor: colors.accent,
  },
  filterText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.secondary,
  },
  filterTextActive: {
    color: colors.accent,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  bestJumpChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.success,
    borderWidth: 1,
    borderColor: colors.successBorder,
  },
  bestJumpText: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.successText,
  },
  dayStrip: {
    gap: 8,
  },
  dayPill: {
    width: 72,
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 14,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 3,
  },
  dayPillSelected: {
    backgroundColor: colors.selected,
    borderColor: colors.accent,
    borderWidth: 1.5,
  },
  dayName: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.text,
  },
  dayNameSelected: {
    color: colors.accent,
  },
  dayDate: {
    fontSize: 11,
    color: colors.muted,
    fontWeight: '600',
  },
  dayScoreBadge: {
    marginTop: 2,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  dayScoreText: {
    fontSize: 11,
    fontWeight: '800',
  },
  slotGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  slotTile: {
    width: '22%',
    flexGrow: 1,
    minWidth: 62,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 4,
    alignItems: 'center',
    borderWidth: 1.5,
    gap: 2,
  },
  slotTileDisabled: {
    backgroundColor: colors.inset,
    borderColor: colors.border,
    opacity: 0.45,
  },
  slotTileSelected: {
    borderWidth: 2,
  },
  slotTileDimmed: {
    opacity: 0.3,
  },
  slotTime: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text,
  },
  slotScore: {
    fontSize: 17,
    fontWeight: '800',
  },
  slotSub: {
    fontSize: 10,
    fontWeight: '700',
  },
  slotNA: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.muted,
    paddingVertical: 6,
  },
  inspectorTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  inspectorCopy: {
    flex: 1,
    minWidth: 0,
  },
  inspectorTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  inspectorSub: {
    fontSize: 12,
    color: colors.secondary,
    marginTop: 2,
  },
  inspectorScoreWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inspectorScore: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.accent,
  },
  sectionKicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: colors.muted,
  },
  factorsSection: {
    gap: 8,
    paddingTop: 4,
  },
  factorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  factorLabel: {
    width: 92,
    fontSize: 12,
    fontWeight: '700',
    color: colors.secondary,
  },
  factorTrack: {
    flex: 1,
    height: 8,
    borderRadius: 999,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  factorFill: {
    height: '100%',
    borderRadius: 999,
  },
  factorVal: {
    width: 68,
    textAlign: 'right',
    fontSize: 11,
    fontWeight: '800',
    color: colors.text,
  },
  compareSection: {
    gap: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  actionStack: {
    gap: 8,
    marginTop: 4,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: 14,
    backgroundColor: '#1D7FE2',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  secondaryBtnText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '800',
  },
  footerNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    paddingHorizontal: 4,
  },
  footerNoteText: {
    flex: 1,
    fontSize: 12,
    color: colors.muted,
    lineHeight: 17,
  },
}));
