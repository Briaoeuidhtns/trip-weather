import React, { useEffect, useMemo, useState } from 'react';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Compass,
  Eye,
  Map as MapIcon,
  Mountain,
  Snowflake,
  Wind,
} from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  buildStopHourlyWindow,
  clampStopIndex,
  formatCompassBearing,
  formatDayTime,
  formatDistance,
  formatElevation,
  formatPrecipitation,
  formatSnowfall,
  formatSpeed,
  formatTemp,
  formatTime,
  formatVisibility,
} from '@trip-weather/core';
import { WeatherGlyph } from '../../src/components/WeatherGlyph';
import { WindshieldCompass } from '../../src/components/WindshieldCompass';
import { useTrip } from '../../src/state/TripContext';
import { createThemedStyles } from '../../src/theme';

export default function StopDetailScreen() {
  const { styles, colors } = useStyles();
  const router = useRouter();
  const params = useLocalSearchParams<{ index?: string }>();
  const { activeRoute, selectedIndex, setSelectedIndex, units } = useTrip();

  const parsedParam = params.index !== undefined ? Number(params.index) : undefined;
  const activeIndex = activeRoute
    ? clampStopIndex(Number.isFinite(parsedParam) ? parsedParam : selectedIndex, activeRoute.points.length)
    : 0;

  const [pickedOffset, setPickedOffset] = useState<number>(0);

  useEffect(() => {
    if (activeRoute && activeIndex !== selectedIndex) {
      setSelectedIndex(activeIndex);
    }
    setPickedOffset(0);
  }, [activeIndex, activeRoute]);

  const basePoint = activeRoute ? activeRoute.points[activeIndex] ?? activeRoute.points[0] : null;

  const hourlyWindow = useMemo(() => {
    if (!activeRoute || !basePoint) return [];
    return buildStopHourlyWindow(activeRoute.base, activeIndex, basePoint.eta, 6);
  }, [activeIndex, activeRoute, basePoint]);

  const activeSample = useMemo(
    () => hourlyWindow.find((h) => h.offsetHours === pickedOffset) ?? hourlyWindow.find((h) => h.isEta) ?? null,
    [hourlyWindow, pickedOffset],
  );

  if (!activeRoute || !basePoint) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={styles.emptyText}>Plan a route on the home screen to inspect stop details.</Text>
      </View>
    );
  }

  const displayPoint = activeSample?.point ?? basePoint;
  const pointCount = activeRoute.points.length;

  function stepStop(delta: number) {
    const next = clampStopIndex(activeIndex + delta, pointCount);
    if (next === activeIndex) return;
    setSelectedIndex(next);
    setPickedOffset(0);
    void Haptics.selectionAsync();
    router.setParams({ index: String(next) });
  }

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      {/* Prev / Next Stepper */}
      <View style={styles.stepperRow}>
        <Pressable
          style={[styles.stepBtn, activeIndex === 0 && styles.stepBtnDisabled]}
          disabled={activeIndex === 0}
          onPress={() => stepStop(-1)}
        >
          <ChevronLeft size={15} color={colors.text} />
          <Text style={styles.stepBtnText}>Prev</Text>
        </Pressable>

        <Pressable
          style={styles.stepCenter}
          onPress={() => {
            void Haptics.selectionAsync();
            router.push('/stops');
          }}
        >
          <Text style={styles.stepCount}>
            Stop {activeIndex + 1} of {pointCount}
          </Text>
          <Text style={styles.stepAllLink}>All stops</Text>
        </Pressable>

        <Pressable
          style={[styles.stepBtn, activeIndex >= pointCount - 1 && styles.stepBtnDisabled]}
          disabled={activeIndex >= pointCount - 1}
          onPress={() => stepStop(1)}
        >
          <Text style={styles.stepBtnText}>Next</Text>
          <ChevronRight size={15} color={colors.text} />
        </Pressable>
      </View>

      {/* Hero Summary Card */}
      <View style={styles.card}>
        <View style={styles.heroTop}>
          <WeatherGlyph kind={displayPoint.weatherKind} isDay={displayPoint.isDay} size={56} />
          <View style={styles.heroCopy}>
            <Text style={styles.stopKicker} numberOfLines={1}>
              {displayPoint.label} · {formatDistance(displayPoint.distanceMiles, units)} in
            </Text>
            <Text style={styles.stopEta}>
              {formatDayTime(displayPoint.eta)}
              {pickedOffset !== 0 ? ` (${pickedOffset > 0 ? `+${pickedOffset}h` : `${pickedOffset}h`} local)` : ''}
            </Text>
            <View style={styles.tempRow}>
              <Text style={styles.bigTemp}>{formatTemp(displayPoint.temperature, units)}</Text>
              <Text style={styles.condText} numberOfLines={2}>
                {displayPoint.weatherLabel} · Feels {formatTemp(displayPoint.apparentTemperature, units)}
              </Text>
            </View>
          </View>
        </View>

        {displayPoint.freezingRisk ? (
          <View style={styles.freezeBanner}>
            <AlertTriangle size={15} color={colors.dangerText} />
            <Text style={styles.freezeText}>
              Freezing road risk — near or below freezing with precipitation expected.
            </Text>
          </View>
        ) : null}

        <View style={styles.bearingRow}>
          <Text style={styles.bearingText}>
            Heading {formatCompassBearing(displayPoint.bearing)}
          </Text>
          <Pressable
            style={styles.mapLinkBtn}
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/map');
            }}
          >
            <MapIcon size={13} color={colors.accent} />
            <Text style={styles.mapLinkText}>View on map</Text>
          </Pressable>
        </View>

        {/* 6-Tile Telemetry Grid (2 cols x 3 rows — zero overflow) */}
        <View style={styles.telemetryGrid}>
          <View style={styles.tile}>
            <View style={styles.tileHead}>
              <CloudRain size={13} color={colors.rain} />
              <Text style={styles.tileLabel}>Precip</Text>
            </View>
            <Text style={styles.tileVal}>
              {displayPoint.precipitationProbability}% · {formatPrecipitation(displayPoint.precipitation, units)}
            </Text>
          </View>

          <View style={styles.tile}>
            <View style={styles.tileHead}>
              <Snowflake size={13} color={colors.accent} />
              <Text style={styles.tileLabel}>Snowfall</Text>
            </View>
            <Text style={styles.tileVal}>{formatSnowfall(displayPoint.snowfall, units)}</Text>
          </View>

          <View style={styles.tile}>
            <View style={styles.tileHead}>
              <Wind size={13} color={colors.secondary} />
              <Text style={styles.tileLabel}>Crosswind</Text>
            </View>
            <Text style={styles.tileVal}>{formatSpeed(displayPoint.crosswindSpeed, units)}</Text>
          </View>

          <View style={styles.tile}>
            <View style={styles.tileHead}>
              <Mountain size={13} color={colors.secondary} />
              <Text style={styles.tileLabel}>Elevation</Text>
            </View>
            <Text style={styles.tileVal}>{formatElevation(displayPoint.elevationFeet, units)}</Text>
          </View>

          <View style={styles.tile}>
            <View style={styles.tileHead}>
              <Eye size={13} color={colors.secondary} />
              <Text style={styles.tileLabel}>Visibility</Text>
            </View>
            <Text style={styles.tileVal}>{formatVisibility(displayPoint.visibilityMeters, units)}</Text>
          </View>

          <View style={styles.tile}>
            <View style={styles.tileHead}>
              <Compass size={13} color={colors.secondary} />
              <Text style={styles.tileLabel}>Cloud cover</Text>
            </View>
            <Text style={styles.tileVal}>{displayPoint.cloudCover}%</Text>
          </View>
        </View>

        <WindshieldCompass point={displayPoint} units={units} />
      </View>

      {/* Killer Feature: Local ±6h Hourly Timeline at This Exact Stretch */}
      {hourlyWindow.length > 0 ? (
        <View style={styles.card}>
          <View style={styles.hourlyHeader}>
            <Text style={styles.hourlyTitle}>If you reach this stop earlier or later</Text>
            <Text style={styles.hourlySub}>
              Tap any hour to preview local conditions at {basePoint.label} (±6h around ETA)
            </Text>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hourlyRow}>
            {hourlyWindow.map((item) => {
              const isPicked = item.offsetHours === pickedOffset;
              const offsetTag = item.isEta
                ? 'ETA'
                : item.offsetHours > 0
                  ? `+${item.offsetHours}h`
                  : `${item.offsetHours}h`;
              return (
                <Pressable
                  key={item.offsetHours}
                  style={[
                    styles.hourPill,
                    item.isEta && styles.hourPillEta,
                    isPicked && styles.hourPillPicked,
                  ]}
                  onPress={() => {
                    setPickedOffset(item.offsetHours);
                    void Haptics.selectionAsync();
                  }}
                >
                  <Text style={[styles.hourOffset, item.isEta && styles.hourOffsetEta]}>{offsetTag}</Text>
                  <Text style={styles.hourClock}>{formatTime(item.time)}</Text>
                  <WeatherGlyph kind={item.point.weatherKind} isDay={item.point.isDay} size={24} />
                  <Text style={styles.hourTemp}>{formatTemp(item.point.temperature, units, false)}</Text>
                  <Text style={styles.hourRain}>{item.point.precipitationProbability}%</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : (
        <View style={styles.card}>
          <View style={styles.freezeBanner}>
            <AlertTriangle size={15} color={colors.dangerText} />
            <Text style={styles.freezeText}>
              Hourly forecast data is unavailable for this stop&apos;s ETA (outside the 7-day forecast horizon or expired offline cache).
            </Text>
          </View>
        </View>
      )}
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
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  stepBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  stepBtnDisabled: {
    opacity: 0.4,
  },
  stepBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  stepCenter: {
    alignItems: 'center',
    gap: 1,
  },
  stepCount: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
  },
  stepAllLink: {
    fontSize: 11,
    fontWeight: '700',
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
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  heroCopy: {
    flex: 1,
    minWidth: 0,
  },
  stopKicker: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.accent,
  },
  stopEta: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.secondary,
    marginTop: 1,
  },
  tempRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  bigTemp: {
    fontSize: 30,
    fontWeight: '800',
    color: colors.text,
  },
  condText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.secondary,
    flexShrink: 1,
  },
  freezeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: colors.danger,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  freezeText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: colors.dangerText,
  },
  bearingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bearingText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
  },
  mapLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  mapLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
  telemetryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tile: {
    width: '47%',
    flexGrow: 1,
    backgroundColor: colors.inset,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  tileHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  tileLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
  },
  tileVal: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
  },
  hourlyHeader: {
    gap: 2,
  },
  hourlyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  hourlySub: {
    fontSize: 12,
    color: colors.secondary,
  },
  hourlyRow: {
    gap: 8,
    paddingVertical: 2,
  },
  hourPill: {
    width: 74,
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 14,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 3,
  },
  hourPillEta: {
    backgroundColor: colors.selected,
    borderColor: colors.infoBorder,
  },
  hourPillPicked: {
    borderColor: colors.accent,
    borderWidth: 2,
  },
  hourOffset: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.muted,
  },
  hourOffsetEta: {
    color: colors.accent,
  },
  hourClock: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.secondary,
  },
  hourTemp: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  hourRain: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.rain,
  },
}));
