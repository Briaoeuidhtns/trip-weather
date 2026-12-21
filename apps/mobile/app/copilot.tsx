import React, { useEffect, useState } from 'react';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  Play,
  Radio,
  Square,
  Volume2,
} from 'lucide-react-native';
import {
  buildGoogleMapsNavUrl,
  detectUpcomingAlerts,
  evaluateRouteAtDeparture,
  formatDistance,
  formatDuration,
  formatTemp,
  getAlertLookaheadMiles,
  locateOnRoute,
  metersToMiles,
  type CopilotAlert,
  type CopilotProgress,
  type RouteWeather,
  type UnitSystem,
} from '@trip-weather/core';
import { DisclosureModal } from '../src/components/DisclosureModal';
import { WeatherGlyph } from '../src/components/WeatherGlyph';
import { WindshieldCompass } from '../src/components/WindshieldCompass';
import { createThemedStyles } from '../src/theme';
import {
  handleLocationSample,
  setCopilotOverlayEnabled,
  setCopilotVoiceEnabled,
  stopCopilotSession,
  subscribeCopilotProgress,
  subscribeCopilotSession,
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
import {
  loadActiveCopilotRouteBase,
  loadCopilotState,
  loadLastRouteBase,
  loadVoiceId,
  saveVoiceId,
  type CopilotMode,
  type CopilotTrackingMode,
} from '../src/services/storage';
import { getRankedEnglishVoices, previewVoice, stopSpeaking, type VoiceOption } from '../src/services/voice';

const MAX_PICKER_VOICES = 24;

export default function CopilotScreen() {
  const { styles, colors } = useStyles();
  const router = useRouter();
  const [route, setRoute] = useState<RouteWeather | null>(null);
  const [units, setUnits] = useState<UnitSystem>('imperial');
  const [mode, setMode] = useState<CopilotMode>('route');
  const [trackingMode, setTrackingMode] = useState<CopilotTrackingMode>('background');
  const [autoStarted, setAutoStarted] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string | null>(null);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [showOverlayDisclosure, setShowOverlayDisclosure] = useState(false);
  const [progress, setProgress] = useState<CopilotProgress | null>(null);
  const [upcomingAlerts, setUpcomingAlerts] = useState<CopilotAlert[]>([]);

  useEffect(() => {
    let fgSub: Location.LocationSubscription | null = null;
    let isMounted = true;
    let currentUnits: UnitSystem = 'imperial';

    async function syncFromStorage() {
      const [activeBase, lastBase, state, visible] = await Promise.all([
        loadActiveCopilotRouteBase(),
        loadLastRouteBase(),
        loadCopilotState(),
        isOverlayVisible(),
      ]);
      const base = state?.active ? activeBase : activeBase ?? lastBase;
      if (!isMounted || !base) return null;

      const activeUnits = state?.units ?? 'imperial';
      currentUnits = activeUnits;
      setUnits(activeUnits);
      setMode(state?.mode ?? 'route');
      setTrackingMode(state?.trackingMode ?? 'background');
      setAutoStarted(Boolean(state?.autoStarted));
      setVoiceEnabled(state?.voiceEnabled ?? true);
      setOverlayVisible(visible);

      const evaluated = evaluateRouteAtDeparture(
        base,
        new Date(state?.departAtMs ?? Date.now()),
        activeUnits,
      );
      setRoute(evaluated);
      return { evaluated, activeUnits };
    }

    const unsubProgress = subscribeCopilotProgress((nextProgress) => {
      if (!isMounted) return;
      setProgress(nextProgress);
      setUpcomingAlerts(detectUpcomingAlerts(nextProgress, new Set(), currentUnits));
    });

    const unsubSession = subscribeCopilotSession(() => {
      void syncFromStorage();
    });

    const unsubCancelled = subscribeOverlayCancelled(() => {
      if (!isMounted) return;
      setOverlayVisible(false);
    });

    void (async () => {
      const [loaded, availableVoices, savedVoiceId] = await Promise.all([
        syncFromStorage(),
        getRankedEnglishVoices(true),
        loadVoiceId(),
      ]);
      if (!isMounted) return;
      setVoices(availableVoices.slice(0, MAX_PICKER_VOICES));
      setSelectedVoiceId(savedVoiceId);
      if (!loaded) return;
      const { evaluated, activeUnits } = loaded;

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
            const heading =
              typeof loc.coords.heading === 'number' && Number.isFinite(loc.coords.heading) && loc.coords.heading >= 0
                ? loc.coords.heading
                : null;
            const speedMph =
              typeof loc.coords.speed === 'number' && Number.isFinite(loc.coords.speed) && loc.coords.speed >= 0
                ? loc.coords.speed * 2.23694
                : null;
            void handleLocationSample(
              { lat: loc.coords.latitude, lon: loc.coords.longitude },
              new Date(loc.timestamp || Date.now()),
              { heading, speedMph },
            );
          },
        );
      }
    })();

    return () => {
      isMounted = false;
      unsubProgress();
      unsubSession();
      unsubCancelled();
      fgSub?.remove();
    };
  }, []);

  async function handleToggleVoice(next: boolean) {
    setVoiceEnabled(next);
    if (!next) {
      setVoicePickerOpen(false);
      void stopSpeaking();
    }
    await setCopilotVoiceEnabled(next);
  }

  async function handleSelectVoice(voiceId: string | null) {
    setSelectedVoiceId(voiceId);
    await saveVoiceId(voiceId);
    await previewVoice(voiceId);
  }

  async function handleTestVoice() {
    await previewVoice(selectedVoiceId);
  }

  const autoVoice = voices[0] ?? null;
  const activeVoice =
    (selectedVoiceId ? voices.find((v) => v.identifier === selectedVoiceId) : null) ?? autoVoice;
  const activeVoiceLabel = selectedVoiceId && activeVoice
    ? `${activeVoice.displayName} (${activeVoice.subtitle})`
    : autoVoice
      ? `Auto · ${autoVoice.displayName}`
      : 'System default';

  async function handleToggleOverlay(next: boolean) {
    if (!next) {
      setOverlayVisible(false);
      await setCopilotOverlayEnabled(false);
      await hideWeatherOverlay();
      return;
    }

    const allowed = await canDrawOverlays();
    if (!allowed) {
      setShowOverlayDisclosure(true);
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
  const lookaheadMiles = route ? getAlertLookaheadMiles(route.points) : 35;
  const pctComplete =
    route && progress
      ? Math.max(0, Math.min(100, (progress.distanceTraveledMiles / Math.max(1, route.totalMiles)) * 100))
      : 0;

  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <View style={styles.statusBanner}>
        <Radio size={18} color={colors.successText} />
        <View style={styles.statusCopy}>
          <Text style={styles.statusTitle}>
            {mode === 'free-drive'
              ? 'Free-Drive Active'
              : trackingMode === 'foreground-only'
                ? 'Live Drive Active (Foreground Only)'
                : 'Live Drive Active'}
          </Text>
          <Text style={styles.statusSub}>
            {trackingMode === 'foreground-only'
              ? 'Background location is off — keep this screen open for live GPS weather updates'
              : autoStarted
                ? mode === 'free-drive'
                  ? `Auto-started with Google Maps · watching ${formatDistance(30, units)} ahead along your heading`
                  : 'Auto-started with Google Maps · stops automatically when navigation ends'
                : 'Monitors skies in the background while you navigate in Google Maps'}
          </Text>
        </View>
      </View>

      {trackingMode === 'foreground-only' ? (
        <View style={styles.offRouteCard}>
          <AlertTriangle size={18} color={colors.warningText} />
          <View style={styles.statusCopy}>
            <Text style={styles.offRouteText}>
              Background GPS is not enabled. Allow &ldquo;All the time&rdquo; location access in Settings to keep weather alerts updating while using Google Maps.
            </Text>
          </View>
          <Pressable
            style={styles.voiceTestBtn}
            onPress={() => void Linking.openSettings()}
          >
            <Text style={styles.voiceTestText}>Settings</Text>
          </Pressable>
        </View>
      ) : null}

      {mode !== 'free-drive' && progress?.isOffRoute ? (
        <View style={styles.offRouteCard}>
          <AlertTriangle size={18} color={colors.warningText} />
          <Text style={styles.offRouteText}>
            You appear off the planned route ({formatDistance(metersToMiles(progress.offRouteMeters), units)} away).
            Re-plan if Google Maps took a different highway.
          </Text>
        </View>
      ) : null}

      {route && currentPoint ? (
        <>
          {/* Remaining trip progress (Route mode) or live heading summary (Free-Drive) */}
          <View style={styles.card}>
            <Text style={styles.destination}>{route.toLabel}</Text>
            {mode === 'free-drive' ? (
              <Text style={styles.clearAhead}>
                Tracking local sky and projecting ~{formatDistance(30, units)} ahead along your live GPS heading.
              </Text>
            ) : (
              <>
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
              </>
            )}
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

          {/* Upcoming hazards ahead */}
          <View style={styles.card}>
            <Text style={styles.kicker}>AHEAD OF YOU (NEXT {formatDistance(lookaheadMiles, units).toUpperCase()})</Text>
            {upcomingAlerts.length === 0 ? (
              <Text style={styles.clearAhead}>
                Clear stretch ahead — no major rain, glare, wind, or freezing alerts in the next {formatDistance(lookaheadMiles, units)}.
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

          {/* Voice callouts toggle + voice picker */}
          <View style={styles.voiceCard}>
            <View style={styles.toggleRow}>
              <View style={styles.toggleLeft}>
                <Volume2 size={18} color={colors.accent} />
                <View style={styles.toggleCopy}>
                  <Text style={styles.toggleTitle}>Spoken weather alerts</Text>
                  <Text style={styles.toggleSub}>Reads weather changes aloud (works over Bluetooth)</Text>
                </View>
              </View>
              <Switch
                value={voiceEnabled}
                onValueChange={(v) => void handleToggleVoice(v)}
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor={colors.surface}
              />
            </View>

            {voiceEnabled ? (
              <>
                <View style={styles.voiceDivider} />
                <View style={styles.voiceControlsRow}>
                  <Pressable
                    style={styles.voiceSelectorBtn}
                    onPress={() => setVoicePickerOpen((open) => !open)}
                  >
                    <View style={styles.voiceSelectorCopy}>
                      <Text style={styles.voiceLabel}>Voice</Text>
                      <Text style={styles.voiceValue} numberOfLines={1}>
                        {activeVoiceLabel}
                      </Text>
                    </View>
                    {voicePickerOpen ? (
                      <ChevronUp size={16} color={colors.muted} />
                    ) : (
                      <ChevronDown size={16} color={colors.muted} />
                    )}
                  </Pressable>

                  <Pressable style={styles.voiceTestBtn} onPress={() => void handleTestVoice()}>
                    <Play size={13} color={colors.accent} />
                    <Text style={styles.voiceTestText}>Test</Text>
                  </Pressable>
                </View>

                {voicePickerOpen ? (
                  <View style={styles.voiceList}>
                    <Pressable
                      style={[
                        styles.voiceOptionRow,
                        selectedVoiceId === null && styles.voiceOptionRowSelected,
                      ]}
                      onPress={() => void handleSelectVoice(null)}
                    >
                      <View style={styles.voiceOptionCopy}>
                        <Text style={styles.voiceOptionName}>Auto (Best available)</Text>
                        <Text style={styles.voiceOptionSub}>
                          {autoVoice
                            ? `${autoVoice.displayName} · ${autoVoice.subtitle}`
                            : 'Uses highest-quality device voice'}
                        </Text>
                      </View>
                      {selectedVoiceId === null ? (
                        <Check size={16} color={colors.accent} />
                      ) : null}
                    </Pressable>

                    {voices.map((voice) => {
                      const isSelected = selectedVoiceId === voice.identifier;
                      return (
                        <Pressable
                          key={voice.identifier}
                          style={[
                            styles.voiceOptionRow,
                            isSelected && styles.voiceOptionRowSelected,
                          ]}
                          onPress={() => void handleSelectVoice(voice.identifier)}
                        >
                          <View style={styles.voiceOptionCopy}>
                            <Text style={styles.voiceOptionName}>{voice.displayName}</Text>
                            <Text style={styles.voiceOptionSub}>{voice.subtitle}</Text>
                          </View>
                          {isSelected ? <Check size={16} color={colors.accent} /> : null}
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </>
            ) : null}
          </View>

          {/* Floating overlay pill toggle (Android, requires background GPS) */}
          {isOverlaySupported() && trackingMode === 'background' ? (
            <View style={styles.toggleCard}>
              <View style={styles.toggleLeft}>
                <Layers size={18} color={colors.accent} />
                <View>
                  <Text style={styles.toggleTitle}>Floating weather pill</Text>
                  <Text style={styles.toggleSub}>Draggable mini forecast badge over Google Maps</Text>
                </View>
              </View>
              <Switch value={overlayVisible} onValueChange={(v) => void handleToggleOverlay(v)} trackColor={{ false: colors.border, true: colors.accent }} thumbColor={colors.surface} />
            </View>
          ) : null}

          {/* Controls */}
          <View style={styles.controls}>
            {mode !== 'free-drive' ? (
              <Pressable style={styles.mapsBtn} onPress={() => void handleReturnToMaps()}>
                <ExternalLink size={16} color="#FFFFFF" />
                <Text style={styles.mapsBtnText}>Switch back to Google Maps</Text>
              </Pressable>
            ) : null}

            <Pressable style={styles.stopBtn} onPress={() => void handleStop()}>
              <Square size={15} color={colors.dangerText} />
              <Text style={styles.stopBtnText}>Stop Live Drive</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <View style={styles.card}>
          <Text style={styles.clearAhead}>Plan a route on the home screen to start live weather alerts.</Text>
        </View>
      )}

      <DisclosureModal
        kind={showOverlayDisclosure ? 'overlay' : null}
        onCancel={() => setShowOverlayDisclosure(false)}
        onConfirm={() => {
          setShowOverlayDisclosure(false);
          void requestOverlayPermission();
        }}
      />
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
  voiceCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  toggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  toggleCopy: {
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
  voiceDivider: {
    height: 1,
    backgroundColor: colors.border,
  },
  voiceControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  voiceSelectorBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  voiceSelectorCopy: {
    flex: 1,
    gap: 1,
  },
  voiceLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  voiceValue: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  voiceTestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  voiceTestText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.accent,
  },
  voiceList: {
    gap: 6,
  },
  voiceOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  voiceOptionRowSelected: {
    backgroundColor: colors.selected,
    borderColor: colors.infoBorder,
  },
  voiceOptionCopy: {
    flex: 1,
    gap: 1,
  },
  voiceOptionName: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  voiceOptionSub: {
    fontSize: 11,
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
