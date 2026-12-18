import React, { useEffect, useState } from 'react';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { AlertTriangle, ExternalLink, Layers, Radio, Square, Volume2 } from 'lucide-react-native';
import {
  buildGoogleMapsNavUrl,
  detectUpcomingAlerts,
  evaluateRouteAtDeparture,
  formatDistance,
  formatDuration,
  formatTemp,
  locateOnRoute,
  type CopilotAlert,
  type CopilotProgress,
  type RouteWeather,
  type UnitSystem,
} from '@trip-weather/core';
import { WeatherGlyph } from '../src/components/WeatherGlyph';
import { WindshieldCompass } from '../src/components/WindshieldCompass';
import { createThemedStyles } from '../src/theme';
import {
  handleLocationSample,
  setCopilotOverlayEnabled,
  setCopilotVoiceEnabled,
  stopCopilotSession,
  subscribeCopilotProgress,
} from '../src/services/copilotTask';
import {
  buildOverlayPayload,
  canDrawOverlays,
  hideWeatherOverlay,
  isOverlaySupported,
  isOverlayVisible,
  requestOverlayPermission,
  showWeatherOverlay,
  subscribeOverlayCancelled,
} from '../src/services/overlay';
import { loadCopilotState, loadLastRouteBase } from '../src/services/storage';

export default function CopilotScreen() {
  const { styles, colors } = useStyles();
  const router = useRouter();
  const [route, setRoute] = useState<RouteWeather | null>(null);
  const [units, setUnits] = useState<UnitSystem>('imperial');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [progress, setProgress] = useState<CopilotProgress | null>(null);
  const [upcomingAlerts, setUpcomingAlerts] = useState<CopilotAlert[]>([]);

  useEffect(() => {
    let fgSub: Location.LocationSubscription | null = null;
    let isMounted = true;

    const unsubProgress = subscribeCopilotProgress((nextProgress) => {
      if (!isMounted) return;
      setProgress(nextProgress);
      setUpcomingAlerts(detectUpcomingAlerts(nextProgress, new Set(), units));
    });

    const unsubCancelled = subscribeOverlayCancelled(() => {
      if (!isMounted) return;
      setOverlayVisible(false);
    });

    void (async () => {
      const [base, state, visible] = await Promise.all([
        loadLastRouteBase(),
        loadCopilotState(),
        isOverlayVisible(),
      ]);
      if (!isMounted || !base) return;

      const activeUnits = state?.units ?? 'imperial';
      setUnits(activeUnits);
      setVoiceEnabled(state?.voiceEnabled ?? true);
      setOverlayVisible(visible);

      const evaluated = evaluateRouteAtDeparture(
        base,
        new Date(state?.departAtMs ?? Date.now()),
        activeUnits,
      );
      setRoute(evaluated);

      // Start foreground GPS watcher for snappy live HUD updates while screen is visible
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status === 'granted' && isMounted) {
        const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        const initial = locateOnRoute(
          { lat: current.coords.latitude, lon: current.coords.longitude },
          evaluated,
          new Date(),
          activeUnits,
        );
        if (isMounted) {
          setProgress(initial);
          setUpcomingAlerts(detectUpcomingAlerts(initial, new Set(), activeUnits));
        }

        fgSub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 250, timeInterval: 10_000 },
          (loc) => {
            void handleLocationSample(
              { lat: loc.coords.latitude, lon: loc.coords.longitude },
              new Date(loc.timestamp || Date.now()),
            );
          },
        );
      }
    })();

    return () => {
      isMounted = false;
      unsubProgress();
      unsubCancelled();
      fgSub?.remove();
    };
  }, []);

  async function handleToggleVoice(next: boolean) {
    setVoiceEnabled(next);
    await setCopilotVoiceEnabled(next);
  }

  async function handleToggleOverlay(next: boolean) {
    if (!next) {
      setOverlayVisible(false);
      await setCopilotOverlayEnabled(false);
      await hideWeatherOverlay();
      return;
    }

    const allowed = await canDrawOverlays();
    if (!allowed) {
      Alert.alert(
        'Allow floating overlay',
        'Grant "Display over other apps" for Trip Weather so the weather pill can float over Google Maps, then toggle this back on.',
        [
          { text: 'Open Settings', onPress: () => void requestOverlayPermission() },
          { text: 'Cancel', style: 'cancel' },
        ],
      );
      return;
    }

    await setCopilotOverlayEnabled(true);
    const point = progress?.currentWeather ?? route?.points[0];
    if (point) {
      const shown = await showWeatherOverlay(
        buildOverlayPayload(point, upcomingAlerts, units),
      );
      setOverlayVisible(shown);
    }
  }

  async function handleStop() {
    await stopCopilotSession();
    router.back();
  }

  async function handleReturnToMaps() {
    if (!route) return;
    const url = buildGoogleMapsNavUrl(route, { startNavigation: true });
    await Linking.openURL(url);
  }

  const currentPoint = progress?.currentWeather ?? route?.points[0] ?? null;
  const pctComplete =
    route && progress
      ? Math.max(0, Math.min(100, (progress.distanceTraveledMiles / Math.max(1, route.totalMiles)) * 100))
      : 0;

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <View style={styles.statusBanner}>
        <Radio size={18} color={colors.successText} />
        <View style={styles.statusCopy}>
          <Text style={styles.statusTitle}>Co-Pilot Active</Text>
          <Text style={styles.statusSub}>
            Monitors skies in the background while you navigate in Google Maps
          </Text>
        </View>
      </View>

      {progress?.isOffRoute ? (
        <View style={styles.offRouteCard}>
          <AlertTriangle size={18} color={colors.warningText} />
          <Text style={styles.offRouteText}>
            You appear off the planned corridor ({Math.round(progress.offRouteMeters / 1609.34)} mi away).
            Re-plan if Google Maps detoured onto a new highway.
          </Text>
        </View>
      ) : null}

      {route && currentPoint ? (
        <>
          {/* Remaining trip progress */}
          <View style={styles.card}>
            <Text style={styles.destination}>{route.toLabel}</Text>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${pctComplete}%` }]} />
            </View>
            <View style={styles.progressStats}>
              <Text style={styles.statBig}>
                {formatDistance(progress?.distanceRemainingMiles ?? route.totalMiles, units)} left
              </Text>
              <Text style={styles.statSub}>
                ~{formatDuration(progress?.minutesRemaining ?? route.totalMinutes)} remaining
              </Text>
            </View>
          </View>

          {/* Right now at your milepost */}
          <View style={styles.card}>
            <Text style={styles.kicker}>AROUND YOU NOW</Text>
            <View style={styles.nowRow}>
              <WeatherGlyph kind={currentPoint.weatherKind} isDay={currentPoint.isDay} size={56} />
              <View>
                <Text style={styles.bigTemp}>{formatTemp(currentPoint.temperature, units)}</Text>
                <Text style={styles.nowCond}>
                  {currentPoint.weatherLabel} · {currentPoint.precipitationProbability}% rain chance
                </Text>
              </View>
            </View>
            <WindshieldCompass point={currentPoint} units={units} />
          </View>

          {/* Upcoming hazards 3–35 mi ahead */}
          <View style={styles.card}>
            <Text style={styles.kicker}>AHEAD OF YOU (NEXT 35 MI)</Text>
            {upcomingAlerts.length === 0 ? (
              <Text style={styles.clearAhead}>
                Clear stretch ahead — no major rain, glare, wind, or freezing alerts in the next 35 miles.
              </Text>
            ) : (
              upcomingAlerts.map((alert) => (
                <View key={alert.id} style={styles.alertRow}>
                  <Text style={styles.alertTitle}>{alert.title}</Text>
                  <Text style={styles.alertBody}>{alert.body}</Text>
                </View>
              ))
            )}
          </View>

          {/* Voice callouts toggle */}
          <View style={styles.toggleCard}>
            <View style={styles.toggleLeft}>
              <Volume2 size={18} color={colors.accent} />
              <View>
                <Text style={styles.toggleTitle}>Hands-free spoken alerts</Text>
                <Text style={styles.toggleSub}>Speaks weather changes over car Bluetooth</Text>
              </View>
            </View>
            <Switch value={voiceEnabled} onValueChange={(v) => void handleToggleVoice(v)} trackColor={{ false: colors.border, true: colors.accent }} thumbColor={colors.surface} />
          </View>

          {/* Floating overlay pill toggle (Android) */}
          {isOverlaySupported() ? (
            <View style={styles.toggleCard}>
              <View style={styles.toggleLeft}>
                <Layers size={18} color={colors.accent} />
                <View>
                  <Text style={styles.toggleTitle}>Floating pill over Maps</Text>
                  <Text style={styles.toggleSub}>Draggable mini weather badge over other apps</Text>
                </View>
              </View>
              <Switch value={overlayVisible} onValueChange={(v) => void handleToggleOverlay(v)} trackColor={{ false: colors.border, true: colors.accent }} thumbColor={colors.surface} />
            </View>
          ) : null}

          {/* Controls */}
          <View style={styles.controls}>
            <Pressable style={styles.mapsBtn} onPress={() => void handleReturnToMaps()}>
              <ExternalLink size={16} color="#FFFFFF" />
              <Text style={styles.mapsBtnText}>Switch back to Google Maps</Text>
            </Pressable>

            <Pressable style={styles.stopBtn} onPress={() => void handleStop()}>
              <Square size={15} color={colors.dangerText} />
              <Text style={styles.stopBtnText}>End Co-Pilot</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <View style={styles.card}>
          <Text style={styles.clearAhead}>Plan a route on the home screen to start Co-Pilot.</Text>
        </View>
      )}
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  scroll: {
    padding: 16,
    paddingBottom: 42,
    gap: 14,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.success,
    borderWidth: 1,
    borderColor: colors.successBorder,
    borderRadius: 16,
    padding: 14,
  },
  statusCopy: {
    flex: 1,
  },
  statusTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.successText,
  },
  statusSub: {
    fontSize: 12,
    color: colors.successText,
  },
  offRouteCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.warning,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: 14,
    padding: 12,
  },
  offRouteText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: colors.warningText,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  destination: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  progressTrack: {
    height: 10,
    borderRadius: 999,
    backgroundColor: colors.grid,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#1D7FE2',
    borderRadius: 999,
  },
  progressStats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  statBig: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  statSub: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: colors.accent,
  },
  nowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  bigTemp: {
    fontSize: 34,
    fontWeight: '800',
    color: colors.text,
  },
  nowCond: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.secondary,
  },
  clearAhead: {
    fontSize: 14,
    color: colors.secondary,
    lineHeight: 20,
  },
  alertRow: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.danger,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    gap: 3,
  },
  alertTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.dangerText,
  },
  alertBody: {
    fontSize: 12,
    color: colors.dangerText,
  },
  toggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  toggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  toggleSub: {
    fontSize: 12,
    color: colors.muted,
  },
  controls: {
    gap: 10,
  },
  mapsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 48,
    borderRadius: 14,
    backgroundColor: '#1D7FE2',
  },
  mapsBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 15,
  },
  stopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: 14,
    backgroundColor: colors.danger,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  stopBtnText: {
    color: colors.dangerText,
    fontWeight: '800',
    fontSize: 14,
  },
}));
