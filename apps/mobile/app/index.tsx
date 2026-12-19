import React, { useEffect, useMemo, useState } from 'react';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import * as Dialog from '@rn-primitives/dialog';
import * as Popover from '@rn-primitives/popover';
import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useShareIntentContext } from 'expo-share-intent';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ArrowUpDown,
  Bookmark,
  BookmarkCheck,
  ChevronRight,
  Clock,
  CloudRain,
  Compass,
  ExternalLink,
  Eye,
  Info,
  LocateFixed,
  Mountain,
  Navigation,
  Radio,
  Settings,
  Sparkles,
  Square,
  Sun,
  Wind,
  X,
} from 'lucide-react-native';
import {
  buildGoogleMapsNavUrl,
  buildRouteWeather,
  distanceFromStartMiles,
  DRIVING_SCORE_EXPLANATION,
  evaluateRouteAtDeparture,
  FAR_FROM_START_MILES,
  formatDayTime,
  formatDistance,
  formatDuration,
  formatElevation,
  formatOffsetLabel,
  formatTemp,
  formatTime,
  formatVisibility,
  labelPlace,
  resolveGoogleMapsShareUrl,
  searchLocations,
  type CachedRouteBase,
  type GeocodeResult,
  type MapLayer,
  type SavedTrip,
  type UnitSystem,
} from '@trip-weather/core';
import { DisclosureModal, type DisclosureKind } from '../src/components/DisclosureModal';
import { DriveSettingsDialog } from '../src/components/DriveSettingsDialog';
import { LivingSkyRibbon } from '../src/components/LivingSkyRibbon';
import { MapsAutoDetectCard } from '../src/components/MapsAutoDetectCard';
import { RouteMap } from '../src/components/RouteMap';
import { WeatherGlyph } from '../src/components/WeatherGlyph';
import { WeatherSparkChart } from '../src/components/WeatherSparkChart';
import { WindshieldCompass } from '../src/components/WindshieldCompass';
import { createThemedStyles } from '../src/theme';
import {
  startCopilotSession,
  stopCopilotSession,
  subscribeCopilotSession,
} from '../src/services/copilotTask';
import {
  loadCopilotState,
  loadDrivePreferences,
  loadLastRouteBase,
  loadSavedTrips,
  loadUnits,
  saveLastRouteBase,
  saveTripsList,
  saveUnits,
  type PersistedCopilotState,
} from '../src/services/storage';

const SAMPLE_DRIVES = [
  { label: 'Denver → Moab', from: 'Denver, CO', to: 'Moab, UT' },
  { label: 'Seattle → Bend', from: 'Seattle, WA', to: 'Bend, OR' },
  { label: 'SF → Lake Tahoe', from: 'San Francisco, CA', to: 'South Lake Tahoe, CA' },
];

type SubmittedTrip = {
  from: string;
  to: string;
  waypoints: string[];
  departAtMs: number;
};

export default function HomeScreen() {
  const { styles, colors, isDark } = useStyles();
  const router = useRouter();
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntentContext();

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [waypoints, setWaypoints] = useState<string[]>([]);
  const [departAt, setDepartAt] = useState<Date>(() => new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [units, setUnits] = useState<UnitSystem>('imperial');
  const [submitted, setSubmitted] = useState<SubmittedTrip | null>(null);
  const [offlineBase, setOfflineBase] = useState<CachedRouteBase | null>(null);
  const [savedTrips, setSavedTrips] = useState<SavedTrip[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [mapLayer, setMapLayer] = useState<MapLayer>('temp');
  const [previewOffsetHours, setPreviewOffsetHours] = useState(0);
  const [bannerText, setBannerText] = useState('');
  const [locatingField, setLocatingField] = useState<'from' | 'to' | null>(null);
  const [activeAutocomplete, setActiveAutocomplete] = useState<'from' | 'to' | null>(null);
  const [suggestions, setSuggestions] = useState<GeocodeResult[]>([]);
  const [isSearchingLocations, setIsSearchingLocations] = useState(false);
  const [activeSession, setActiveSession] = useState<PersistedCopilotState | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [disclosureKind, setDisclosureKind] = useState<DisclosureKind | null>(null);
  const pendingDisclosureActionRef = React.useRef<(() => Promise<void>) | null>(null);
  const hasUserEditedFromRef = React.useRef(false);

  async function resolveCurrentLocation(promptPermission: boolean): Promise<{
    coord: { lat: number; lon: number };
    label: string;
  } | null> {
    try {
      const existing = await Location.getForegroundPermissionsAsync();
      let granted = existing.status === 'granted';
      if (!granted && promptPermission) {
        const requested = await Location.requestForegroundPermissionsAsync();
        granted = requested.status === 'granted';
      }
      if (!granted) return null;

      const loc =
        (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null)) ??
        (await Location.getLastKnownPositionAsync());
      if (!loc) return null;

      const coord = { lat: loc.coords.latitude, lon: loc.coords.longitude };
      let prefix = 'Current location';
      try {
        const [place] = await Location.reverseGeocodeAsync({
          latitude: coord.lat,
          longitude: coord.lon,
        });
        const cityRegion = [place?.city ?? place?.subregion, place?.region].filter(Boolean).join(', ');
        if (cityRegion) prefix = cityRegion;
      } catch {
        // Fallback to "Current location"
      }

      return {
        coord,
        label: `${prefix} (${coord.lat.toFixed(4)}, ${coord.lon.toFixed(4)})`,
      };
    } catch {
      return null;
    }
  }

  // Restore saved preferences, offline last trip, active Live Drive state, and default `From` to current GPS
  useEffect(() => {
    void (async () => {
      const [storedUnits, storedTrips, cachedBase, sessionState] = await Promise.all([
        loadUnits(),
        loadSavedTrips(),
        loadLastRouteBase(),
        loadCopilotState(),
      ]);
      setUnits(storedUnits);
      setSavedTrips(storedTrips);
      setActiveSession(sessionState);
      if (cachedBase) {
        setOfflineBase(cachedBase);
      }

      setLocatingField('from');
      const current = await resolveCurrentLocation(true);
      setLocatingField(null);
      if (current && !hasUserEditedFromRef.current) {
        setFrom((prev) => (prev.trim().length === 0 ? current.label : prev));
      }
    })();

    const syncLiveState = () => {
      void Promise.all([loadLastRouteBase(), loadCopilotState()]).then(([nextBase, nextSession]) => {
        if (nextBase) setOfflineBase(nextBase);
        setActiveSession(nextSession);
      });
    };

    const unsubSession = subscribeCopilotSession((nextState) => {
      setActiveSession(nextState);
      void loadLastRouteBase().then((nextBase) => {
        if (nextBase) setOfflineBase(nextBase);
      });
    });
    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncLiveState();
      }
    });
    return () => {
      unsubSession();
      appSub.remove();
    };
  }, []);

  // Handle Google Maps Share Sheet imports (maps.app.goo.gl & full Google Maps URLs)
  useEffect(() => {
    if (!hasShareIntent) return;
    const sharedPayload = shareIntent.webUrl ?? shareIntent.text ?? '';
    if (!sharedPayload) return;

    void (async () => {
      const parsed = await resolveGoogleMapsShareUrl(sharedPayload);
      resetShareIntent();
      if (!parsed || (!parsed.from && !parsed.to)) {
        setBannerText('Could not read route from shared link.');
        return;
      }

      let nextFrom = parsed.from ?? '';
      const nextTo = parsed.to ?? to;

      // If Google Maps only shared a destination, fill origin with current GPS location
      if (!nextFrom) {
        try {
          const perm = await Location.requestForegroundPermissionsAsync();
          if (perm.status === 'granted') {
            const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
            nextFrom = `Current location (${loc.coords.latitude.toFixed(4)}, ${loc.coords.longitude.toFixed(4)})`;
          }
        } catch {
          nextFrom = from;
        }
      }

      const now = new Date();
      setFrom(nextFrom || from);
      setTo(nextTo);
      setWaypoints(parsed.waypoints);
      setDepartAt(now);
      setPreviewOffsetHours(0);
      setSelectedIndex(0);
      setBannerText('Imported route from Google Maps');
      setSubmitted({
        from: nextFrom || from,
        to: nextTo,
        waypoints: parsed.waypoints,
        departAtMs: now.getTime(),
      });
    })();
  }, [hasShareIntent, shareIntent]);

  // Handle deep links from static web app (?from=...&to=...&departAt=...)
  useEffect(() => {
    const handleUrl = (url: string) => {
      const parsed = Linking.parse(url);
      const qFrom = typeof parsed.queryParams?.from === 'string' ? parsed.queryParams.from : undefined;
      const qTo = typeof parsed.queryParams?.to === 'string' ? parsed.queryParams.to : undefined;
      if (qFrom && qTo) {
        const now = new Date();
        setFrom(qFrom);
        setTo(qTo);
        setWaypoints([]);
        setDepartAt(now);
        setPreviewOffsetHours(0);
        setSubmitted({ from: qFrom, to: qTo, waypoints: [], departAtMs: now.getTime() });
      }
    };

    void Linking.getInitialURL().then((url) => {
      if (url) handleUrl(url);
    });
    const sub = Linking.addEventListener('url', ({ url }) => handleUrl(url));
    return () => sub.remove();
  }, []);

  // Debounced location autocomplete
  useEffect(() => {
    if (!activeAutocomplete) {
      setSuggestions([]);
      setIsSearchingLocations(false);
      return;
    }
    const query = (activeAutocomplete === 'from' ? from : to).trim();
    if (query.length < 2 || /\(-?\d+\.\d+,\s*-?\d+\.\d+\)/.test(query)) {
      setSuggestions([]);
      setIsSearchingLocations(false);
      return;
    }

    let isActive = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIsSearchingLocations(true);
      searchLocations(query, controller.signal)
        .then((res) => {
          if (isActive) setSuggestions(res);
        })
        .catch(() => {
          if (isActive) setSuggestions([]);
        })
        .finally(() => {
          if (isActive) setIsSearchingLocations(false);
        });
    }, 200);

    return () => {
      isActive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [activeAutocomplete, from, to]);

  const routeQuery = useQuery({
    queryKey: submitted
      ? ['route-weather', submitted.from, submitted.to, submitted.waypoints.join('|'), submitted.departAtMs]
      : ['route-weather-idle'],
    queryFn: async () => {
      if (!submitted) throw new Error('Missing route');
      const result = await buildRouteWeather(
        submitted.from,
        submitted.to,
        new Date(submitted.departAtMs),
        units,
        submitted.waypoints,
      );
      await saveLastRouteBase(result.base);
      setOfflineBase(result.base);
      return result;
    },
    enabled: submitted !== null,
    staleTime: 10 * 60_000,
  });

  // Active route: live query result, or offline cached fallback if user opens app in a mountain dead zone!
  const activeRoute = useMemo(() => {
    const base = routeQuery.data?.base ?? (submitted ? null : offlineBase);
    if (!base) return null;
    const baseDepart = routeQuery.data?.departAt ?? departAt;
    const targetDepart =
      previewOffsetHours === 0
        ? baseDepart
        : new Date(baseDepart.getTime() + previewOffsetHours * 3_600_000);
    return evaluateRouteAtDeparture(base, targetDepart, units);
  }, [departAt, offlineBase, previewOffsetHours, routeQuery.data, submitted, units]);

  const selectedPoint = activeRoute ? activeRoute.points[selectedIndex] ?? activeRoute.points[0] : null;
  const isSaved = Boolean(
    activeRoute &&
      savedTrips.some((t) => t.from === activeRoute.fromLabel && t.to === activeRoute.toLabel),
  );

  function planTrip(nextFrom: string, nextTo: string, nextDepart: Date = departAt, nextWaypoints: string[] = []) {
    const trimmedFrom = nextFrom.trim();
    const trimmedTo = nextTo.trim();
    if (!trimmedFrom || !trimmedTo) {
      Alert.alert('Enter a route', 'Please enter both a starting location and destination.');
      return;
    }
    hasUserEditedFromRef.current = true;
    setActiveAutocomplete(null);
    setPreviewOffsetHours(0);
    setSelectedIndex(0);
    setBannerText('');
    setFrom(trimmedFrom);
    setTo(trimmedTo);
    setWaypoints(nextWaypoints);
    setDepartAt(nextDepart);
    setSubmitted({
      from: trimmedFrom,
      to: trimmedTo,
      waypoints: nextWaypoints,
      departAtMs: nextDepart.getTime(),
    });
  }

  async function fillCurrentLocation(field: 'from' | 'to') {
    setLocatingField(field);
    try {
      const current = await resolveCurrentLocation(true);
      if (!current) {
        Alert.alert('Location needed', 'Enable location access to use your current position.');
        return;
      }
      if (field === 'from') {
        hasUserEditedFromRef.current = true;
        setFrom(current.label);
      } else {
        setTo(current.label);
      }
    } finally {
      setLocatingField(null);
    }
  }

  async function handleToggleUnits() {
    const next: UnitSystem = units === 'imperial' ? 'metric' : 'imperial';
    setUnits(next);
    await saveUnits(next);
    void Haptics.selectionAsync();
  }

  async function handleToggleSaveTrip() {
    if (!activeRoute) return;
    let next: SavedTrip[];
    if (isSaved) {
      next = savedTrips.filter(
        (t) => !(t.from === activeRoute.fromLabel && t.to === activeRoute.toLabel),
      );
    } else {
      const newTrip: SavedTrip = {
        id: `${Date.now()}`,
        name: `${activeRoute.fromLabel.split(',')[0]} → ${activeRoute.toLabel.split(',')[0]}`,
        from: activeRoute.fromLabel,
        to: activeRoute.toLabel,
        createdAtMs: Date.now(),
      };
      next = [newTrip, ...savedTrips].slice(0, 8);
    }
    setSavedTrips(next);
    await saveTripsList(next);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }

  async function handleRemoveSavedTrip(tripId: string) {
    const next = savedTrips.filter((t) => t.id !== tripId);
    setSavedTrips(next);
    await saveTripsList(next);
    void Haptics.selectionAsync();
  }

  async function confirmStartProximityAndRun(proceed: () => Promise<void>) {
    if (!activeRoute) return;

    const current = await resolveCurrentLocation(false);
    if (current) {
      const milesAway = distanceFromStartMiles(current.coord, activeRoute);
      if (milesAway > FAR_FROM_START_MILES) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        Alert.alert(
          'Far from route start',
          `You're about ${formatDistance(milesAway, units)} from ${activeRoute.fromLabel}. Re-plan from your current location instead?`,
          [
            {
              text: 'Re-plan from here',
              onPress: () => planTrip(current.label, activeRoute.toLabel, new Date()),
            },
            {
              text: 'Start anyway',
              onPress: () => void proceed(),
            },
            { text: 'Cancel', style: 'cancel' },
          ],
        );
        return;
      }
    }

    await proceed();
  }

  async function confirmBgLocationDisclosureAndRun(proceed: () => Promise<void>) {
    const bg = await Location.getBackgroundPermissionsAsync().catch(() => ({
      status: 'undetermined' as const,
    }));
    if (bg.status === 'granted') {
      await proceed();
      return;
    }
    pendingDisclosureActionRef.current = proceed;
    setDisclosureKind('background-location');
  }

  async function launchGoogleMaps(withLiveDrive: boolean) {
    if (!activeRoute) return;
    const navUrl = buildGoogleMapsNavUrl(activeRoute, { startNavigation: true });

    if (withLiveDrive) {
      try {
        const prefs = await loadDrivePreferences();
        await startCopilotSession(activeRoute, {
          voiceEnabled: prefs.voiceEnabled,
          overlayEnabled: prefs.overlayEnabled,
          units,
        });
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not start live drive tracking.';
        Alert.alert('Live Drive setup', message);
        return;
      }
    }

    const canOpen = await Linking.canOpenURL(navUrl);
    if (canOpen) {
      await Linking.openURL(navUrl);
    } else {
      Alert.alert('Google Maps unavailable', 'Could not open Google Maps on this device.');
    }

    if (withLiveDrive) {
      router.push('/copilot');
    }
  }

  function handleOpenGoogleMaps(withLiveDrive: boolean) {
    void confirmStartProximityAndRun(async () => {
      if (withLiveDrive) {
        await confirmBgLocationDisclosureAndRun(() => launchGoogleMaps(true));
      } else {
        await launchGoogleMaps(false);
      }
    });
  }

  function handleOpenLiveDriveOnly() {
    if (!activeRoute) return;
    void confirmStartProximityAndRun(() =>
      confirmBgLocationDisclosureAndRun(async () => {
        try {
          const prefs = await loadDrivePreferences();
          await startCopilotSession(activeRoute, {
            voiceEnabled: prefs.voiceEnabled,
            overlayEnabled: prefs.overlayEnabled,
            units,
          });
          router.push('/copilot');
        } catch (err) {
          Alert.alert(
            'Live Drive setup',
            err instanceof Error ? err.message : 'Could not start live drive tracking.',
          );
        }
      }),
    );
  }

  function openDeparturePicker() {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: departAt,
        mode: 'date',
        onChange: (dateEvent, pickedDate) => {
          if (dateEvent.type !== 'set' || !pickedDate) return;
          const mergedDate = new Date(departAt);
          mergedDate.setFullYear(
            pickedDate.getFullYear(),
            pickedDate.getMonth(),
            pickedDate.getDate(),
          );
          DateTimePickerAndroid.open({
            value: mergedDate,
            mode: 'time',
            onChange: (timeEvent, pickedTime) => {
              if (timeEvent.type !== 'set' || !pickedTime) {
                setDepartAt(mergedDate);
                return;
              }
              const finalDate = new Date(mergedDate);
              finalDate.setHours(pickedTime.getHours(), pickedTime.getMinutes(), 0, 0);
              setDepartAt(finalDate);
              void Haptics.selectionAsync();
            },
          });
        },
      });
      return;
    }
    setShowDatePicker(true);
  }

  function handleCommitPreviewDeparture() {
    if (!activeRoute) return;
    const committed = new Date(activeRoute.departAt);
    setDepartAt(committed);
    setPreviewOffsetHours(0);
    setSubmitted((prev) =>
      prev
        ? { ...prev, departAtMs: committed.getTime() }
        : {
            from: from.trim() || activeRoute.fromLabel,
            to: to.trim() || activeRoute.toLabel,
            waypoints,
            departAtMs: committed.getTime(),
          },
    );
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }

  function applyQuickDepart(preset: 'now' | '+2h' | 'tomorrow8am') {
    const next = new Date();
    if (preset === '+2h') next.setHours(next.getHours() + 2);
    if (preset === 'tomorrow8am') {
      next.setDate(next.getDate() + 1);
      next.setHours(8, 0, 0, 0);
    }
    setDepartAt(next);
    void Haptics.selectionAsync();
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Top Bar */}
        <View style={styles.topbar}>
          <View style={styles.brandRow}>
            <View style={styles.brandBadge}>
              <WeatherGlyph kind="partly-cloudy" isDay size={26} />
            </View>
            <View>
              <Text style={styles.brandTitle}>Trip Weather</Text>
              <Text style={styles.brandSub}>Sky forecast along your drive</Text>
            </View>
          </View>

          <View style={styles.topbarActions}>
            <Pressable style={styles.unitBtn} onPress={() => void handleToggleUnits()}>
              <Text style={styles.unitBtnText}>{units === 'imperial' ? '°F / mi' : '°C / km'}</Text>
            </Pressable>
            <Pressable
              style={styles.settingsBtn}
              onPress={() => {
                setSettingsOpen(true);
                void Haptics.selectionAsync();
              }}
              accessibilityRole="button"
              accessibilityLabel="Drive and alert settings"
            >
              <Settings size={16} color={colors.text} />
            </Pressable>
          </View>
        </View>

        {/* Active Live Drive Banner */}
        {activeSession?.active ? (
          <View style={styles.liveBanner}>
            <Pressable
              style={styles.liveBannerMain}
              onPress={() => router.push('/copilot')}
            >
              <Radio size={17} color={colors.successText} />
              <View style={styles.liveBannerCopy}>
                <Text style={styles.liveBannerTitle}>
                  {activeSession.mode === 'free-drive' ? 'Free-Drive active' : 'Live Drive active'}
                </Text>
                <Text style={styles.liveBannerSub} numberOfLines={1}>
                  {activeSession.detectedDestination ||
                    offlineBase?.toLabel ||
                    'Tap to open live weather screen'}
                </Text>
              </View>
              <Text style={styles.liveBannerOpen}>Open</Text>
              <ChevronRight size={15} color={colors.successText} />
            </Pressable>

            <Pressable
              style={styles.liveBannerStop}
              onPress={() => {
                void Haptics.selectionAsync();
                void stopCopilotSession();
              }}
              accessibilityRole="button"
              accessibilityLabel="Stop Live Drive"
            >
              <Square size={12} color={colors.dangerText} />
            </Pressable>
          </View>
        ) : null}

        {/* Planner Card */}
        <View style={styles.card}>
          <View style={styles.inputRow}>
            <View style={styles.inputCol}>
              <Text style={styles.fieldLabel}>From</Text>
              <View style={styles.inputWrap}>
                <TextInput
                  style={styles.input}
                  selectionColor={colors.accent}
                  keyboardAppearance={isDark ? 'dark' : 'light'}
                  value={from}
                  onChangeText={(text) => {
                    hasUserEditedFromRef.current = true;
                    setFrom(text);
                    setActiveAutocomplete('from');
                  }}
                  onFocus={() => setActiveAutocomplete('from')}
                  placeholder={locatingField === 'from' ? 'Locating you...' : 'Starting city'}
                  placeholderTextColor={colors.muted}
                />
                {activeAutocomplete === 'from' && from.length > 0 ? (
                  <Pressable
                    style={styles.iconAction}
                    onPress={() => {
                      setFrom('');
                      setSuggestions([]);
                    }}
                  >
                    <X size={15} color={colors.muted} />
                  </Pressable>
                ) : null}
                <Pressable
                  style={styles.iconAction}
                  onPress={() => void fillCurrentLocation('from')}
                  disabled={locatingField === 'from'}
                >
                  <LocateFixed size={16} color={colors.secondary} />
                </Pressable>
              </View>
            </View>

            <Pressable
              style={styles.swapBtn}
              onPress={() => {
                setFrom(to);
                setTo(from);
                setActiveAutocomplete(null);
                void Haptics.selectionAsync();
              }}
            >
              <ArrowUpDown size={16} color={colors.secondary} />
            </Pressable>
          </View>

          {activeAutocomplete === 'from' && (isSearchingLocations || suggestions.length > 0) ? (
            <View style={styles.suggestionsBox}>
              {isSearchingLocations && suggestions.length === 0 ? (
                <View style={styles.suggestionRow}>
                  <Text style={styles.suggestionSub}>Searching places...</Text>
                </View>
              ) : null}
              {suggestions.map((place) => {
                const label = labelPlace(place);
                return (
                  <Pressable
                    key={place.id}
                    style={styles.suggestionRow}
                    onPress={() => {
                      setFrom(label);
                      setActiveAutocomplete(null);
                      setSuggestions([]);
                    }}
                  >
                    <Text style={styles.suggestionName}>{place.name}</Text>
                    <Text style={styles.suggestionSub}>
                      {[place.admin1, place.country].filter(Boolean).join(', ')}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <View style={styles.inputCol}>
            <Text style={styles.fieldLabel}>To</Text>
            <View style={styles.inputWrap}>
              <TextInput
                style={styles.input}
                selectionColor={colors.accent}
                keyboardAppearance={isDark ? 'dark' : 'light'}
                value={to}
                onChangeText={(text) => {
                  setTo(text);
                  setActiveAutocomplete('to');
                }}
                onFocus={() => setActiveAutocomplete('to')}
                placeholder="Destination"
                placeholderTextColor={colors.muted}
              />
              {activeAutocomplete === 'to' && to.length > 0 ? (
                <Pressable
                  style={styles.iconAction}
                  onPress={() => {
                    setTo('');
                    setSuggestions([]);
                  }}
                >
                  <X size={15} color={colors.muted} />
                </Pressable>
              ) : null}
              <Pressable
                style={styles.iconAction}
                onPress={() => void fillCurrentLocation('to')}
                disabled={locatingField === 'to'}
              >
                <LocateFixed size={16} color={colors.secondary} />
              </Pressable>
            </View>
          </View>

          {activeAutocomplete === 'to' && (isSearchingLocations || suggestions.length > 0) ? (
            <View style={styles.suggestionsBox}>
              {isSearchingLocations && suggestions.length === 0 ? (
                <View style={styles.suggestionRow}>
                  <Text style={styles.suggestionSub}>Searching places...</Text>
                </View>
              ) : null}
              {suggestions.map((place) => {
                const label = labelPlace(place);
                return (
                  <Pressable
                    key={place.id}
                    style={styles.suggestionRow}
                    onPress={() => {
                      setTo(label);
                      setActiveAutocomplete(null);
                      setSuggestions([]);
                    }}
                  >
                    <Text style={styles.suggestionName}>{place.name}</Text>
                    <Text style={styles.suggestionSub}>
                      {[place.admin1, place.country].filter(Boolean).join(', ')}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {/* Imported multi-stop waypoints */}
          {waypoints.length > 0 ? (
            <View style={styles.waypointsBar}>
              <Text style={styles.waypointsText} numberOfLines={1}>
                Via {waypoints.join(' · ')}
              </Text>
              <Pressable
                style={styles.waypointsClear}
                onPress={() => {
                  setWaypoints([]);
                  void Haptics.selectionAsync();
                }}
                hitSlop={8}
                accessibilityLabel="Clear intermediate stops"
              >
                <X size={14} color={colors.muted} />
              </Pressable>
            </View>
          ) : null}

          {/* Departure Time + Quick Presets */}
          <View style={styles.departRow}>
            <Pressable style={styles.departPill} onPress={openDeparturePicker}>
              <Clock size={15} color={colors.accent} />
              <Text style={styles.departText}>Leave {formatDayTime(departAt)}</Text>
            </Pressable>
            <View style={styles.quickRow}>
              <Pressable style={styles.quickChip} onPress={() => applyQuickDepart('now')}>
                <Text style={styles.quickChipText}>Now</Text>
              </Pressable>
              <Pressable style={styles.quickChip} onPress={() => applyQuickDepart('+2h')}>
                <Text style={styles.quickChipText}>+2h</Text>
              </Pressable>
              <Pressable style={styles.quickChip} onPress={() => applyQuickDepart('tomorrow8am')}>
                <Text style={styles.quickChipText}>Tmrw 8 AM</Text>
              </Pressable>
            </View>
          </View>

          <Pressable
            style={[styles.primaryBtn, routeQuery.isFetching && styles.primaryBtnDisabled]}
            onPress={() => planTrip(from, to, departAt, waypoints)}
            disabled={routeQuery.isFetching}
          >
            {routeQuery.isFetching ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.primaryBtnText}>Check trip weather</Text>
            )}
          </Pressable>
        </View>

        {/* Android Google Maps auto-detect setup & live status */}
        <MapsAutoDetectCard />

        {/* Saved trips strip */}
        {savedTrips.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.savedStrip}>
            {savedTrips.map((trip) => (
              <View key={trip.id} style={styles.savedChip}>
                <Pressable
                  style={styles.savedChipMain}
                  onPress={() => planTrip(trip.from, trip.to, new Date())}
                >
                  <BookmarkCheck size={13} color={colors.accent} />
                  <Text style={styles.savedChipText}>{trip.name}</Text>
                </Pressable>
                <Pressable
                  style={styles.savedChipDelete}
                  onPress={() => void handleRemoveSavedTrip(trip.id)}
                  hitSlop={6}
                  accessibilityLabel={`Remove saved trip ${trip.name}`}
                >
                  <X size={12} color={colors.muted} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}

        {bannerText ? (
          <View style={styles.noticeBanner}>
            <Text style={styles.noticeText}>{bannerText}</Text>
          </View>
        ) : null}

        {routeQuery.error instanceof Error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{routeQuery.error.message}</Text>
          </View>
        ) : null}

        {/* Empty state when no trip planned or cached yet */}
        {!activeRoute && !routeQuery.isFetching ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Pick a drive or share from Google Maps</Text>
            <Text style={styles.emptyBody}>
              Tap Share in Google Maps → Trip Weather to import any route, or try one below:
            </Text>
            <View style={styles.sampleWrap}>
              {SAMPLE_DRIVES.map((sample) => (
                <Pressable
                  key={sample.label}
                  style={styles.samplePill}
                  onPress={() => planTrip(sample.from, sample.to, new Date())}
                >
                  <Text style={styles.sampleText}>{sample.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {/* Active Trip Dashboard */}
        {activeRoute && selectedPoint ? (
          <View style={styles.workspace}>
            {/* Route Header & Save Button */}
            <View style={styles.routeHeader}>
              <View style={styles.routeHeaderText}>
                <Text style={styles.routeTitle}>
                  {activeRoute.fromLabel.split(',')[0]} → {activeRoute.toLabel.split(',')[0]}
                </Text>
                <Text style={styles.routeMeta}>
                  {formatDistance(activeRoute.totalMiles, units)} · {formatDuration(activeRoute.totalMinutes)} ·{' '}
                  {formatDayTime(activeRoute.departAt)}
                  {!routeQuery.data && offlineBase ? ' (cached offline)' : ''}
                </Text>
              </View>
              <Pressable style={styles.saveBtn} onPress={() => void handleToggleSaveTrip()}>
                {isSaved ? <BookmarkCheck size={18} color={colors.accent} /> : <Bookmark size={18} color={colors.secondary} />}
              </Pressable>
            </View>

            {/* Google Maps Handoff + Live Drive Action Bar */}
            <View style={styles.actionRow}>
              <Pressable style={styles.copilotCta} onPress={() => void handleOpenGoogleMaps(true)}>
                <Navigation size={16} color="#FFFFFF" />
                <Text style={styles.copilotCtaText}>Drive + Maps</Text>
              </Pressable>

              <Pressable style={styles.secondaryBtn} onPress={() => void handleOpenLiveDriveOnly()}>
                <Radio size={15} color={colors.accent} />
                <Text style={styles.secondaryBtnText}>Live</Text>
              </Pressable>

              <Pressable style={styles.secondaryBtn} onPress={() => void handleOpenGoogleMaps(false)}>
                <ExternalLink size={15} color={colors.text} />
                <Text style={styles.secondaryBtnText}>Maps</Text>
              </Pressable>
            </View>

            {/* Plain-English Callouts */}
            <View style={styles.calloutsList}>
              {activeRoute.callouts.map((c) => {
                const isInteractive =
                  typeof c.pointIndex === 'number' || typeof c.recommendedOffsetHours === 'number';
                const actionHint =
                  typeof c.pointIndex === 'number'
                    ? 'View'
                    : typeof c.recommendedOffsetHours === 'number'
                      ? 'Preview'
                      : null;
                return (
                  <Pressable
                    key={c.id}
                    disabled={!isInteractive}
                    style={[
                      styles.calloutCard,
                      c.severity === 'good' && styles.calloutGood,
                      c.severity === 'info' && styles.calloutInfo,
                      c.severity === 'caution' && styles.calloutCaution,
                      c.severity === 'alert' && styles.calloutAlert,
                    ]}
                    onPress={() => {
                      if (typeof c.pointIndex === 'number') setSelectedIndex(c.pointIndex);
                      else if (typeof c.recommendedOffsetHours === 'number') {
                        setPreviewOffsetHours(c.recommendedOffsetHours);
                      }
                      void Haptics.selectionAsync();
                    }}
                  >
                    <View style={styles.calloutTitleRow}>
                      {c.kind === 'timing' ? <Sparkles size={14} color={colors.successText} /> : null}
                      {c.kind === 'rain' ? <CloudRain size={14} color={colors.rain} /> : null}
                      {c.kind === 'glare' ? <Sun size={14} color={colors.warningText} /> : null}
                      {c.kind === 'wind' ? <Wind size={14} color={colors.infoText} /> : null}
                      <Text style={styles.calloutTitle}>{c.title}</Text>
                      {actionHint ? (
                        <View style={styles.calloutActionHint}>
                          <Text style={styles.calloutActionText}>{actionHint}</Text>
                          <ChevronRight size={13} color={colors.muted} />
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.calloutDetail}>{c.detail}</Text>
                  </Pressable>
                );
              })}
            </View>

            {/* The Living Sky Ribbon */}
            <LivingSkyRibbon
              points={activeRoute.points}
              selectedIndex={selectedIndex}
              onSelectIndex={setSelectedIndex}
              units={units}
            />

            {/* Best Time to Leave Strip */}
            {activeRoute.departureOptions.length > 1 ? (
              <View style={styles.card}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionTitle}>Compare departure times</Text>
                  <Popover.Root>
                    <Popover.Trigger asChild>
                      <Pressable
                        style={styles.scoreInfoBtn}
                        onPress={() => void Haptics.selectionAsync()}
                        accessibilityRole="button"
                        accessibilityLabel="What does the driving score mean?"
                      >
                        <Info size={13} color={colors.infoText} />
                        <Text style={styles.scoreInfoBtnText}>Score info</Text>
                      </Pressable>
                    </Popover.Trigger>
                    <Popover.Portal>
                      <Popover.Overlay style={styles.popoverOverlay}>
                        <Popover.Content
                          side="bottom"
                          align="end"
                          sideOffset={6}
                          avoidCollisions
                          style={styles.popoverContent}
                        >
                          <View style={styles.popoverHeader}>
                            <Text style={styles.popoverTitle}>Driving score (0–100)</Text>
                            <Popover.Close asChild>
                              <Pressable hitSlop={8} accessibilityLabel="Dismiss score info">
                                <X size={14} color={colors.muted} />
                              </Pressable>
                            </Popover.Close>
                          </View>
                          <Text style={styles.popoverBody}>{DRIVING_SCORE_EXPLANATION}</Text>
                        </Popover.Content>
                      </Popover.Overlay>
                    </Popover.Portal>
                  </Popover.Root>
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.timingRow}
                >
                  {activeRoute.departureOptions.map((opt) => {
                    const isSelected = opt.offsetHours === previewOffsetHours;
                    return (
                      <Pressable
                        key={opt.offsetHours}
                        style={[styles.timingPill, isSelected && styles.timingPillSelected]}
                        onPress={() => {
                          setPreviewOffsetHours(opt.offsetHours);
                          void Haptics.selectionAsync();
                        }}
                      >
                        <View style={styles.timingTop}>
                          <Text style={styles.timingOffset}>{formatOffsetLabel(opt.offsetHours)}</Text>
                          {opt.isRecommended ? (
                            <View style={styles.bestBadge}>
                              <Text style={styles.bestBadgeText}>Best</Text>
                            </View>
                          ) : (
                            <Text style={styles.timingScore}>{opt.score}/100</Text>
                          )}
                        </View>
                        <View style={styles.timingMid}>
                          <WeatherGlyph kind={opt.dominantKind} isDay size={22} />
                          <Text style={styles.timingTime}>{formatTime(opt.departAt)}</Text>
                        </View>
                        <Text style={styles.timingMeta}>
                          {opt.peakPrecip}% rain · {formatTemp(opt.minTemp, units, false)}–
                          {formatTemp(opt.maxTemp, units, false)}
                        </Text>
                        {opt.isRecommended ? (
                          <Text style={styles.timingScoreBest}>Score {opt.score}/100</Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {previewOffsetHours !== 0 ? (
                  <Pressable
                    style={styles.commitDepartBtn}
                    onPress={handleCommitPreviewDeparture}
                  >
                    <Clock size={14} color="#FFFFFF" />
                    <Text style={styles.commitDepartText}>
                      Use {formatTime(activeRoute.departAt)} departure
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {/* Selected Stop Spotlight + Windshield Compass */}
            <View style={styles.card}>
              <View style={styles.spotlightTop}>
                <WeatherGlyph kind={selectedPoint.weatherKind} isDay={selectedPoint.isDay} size={52} />
                <View style={styles.spotlightMeta}>
                  <Text style={styles.spotlightStop}>
                    {selectedPoint.label} · {formatDayTime(selectedPoint.eta)}
                  </Text>
                  <View style={styles.spotlightTempRow}>
                    <Text style={styles.spotlightTemp}>{formatTemp(selectedPoint.temperature, units)}</Text>
                    <Text style={styles.spotlightCond}>
                      {selectedPoint.weatherLabel} · Feels {formatTemp(selectedPoint.apparentTemperature, units)}
                    </Text>
                  </View>
                </View>
              </View>

              <View style={styles.statGrid}>
                <View style={styles.statTile}>
                  <CloudRain size={14} color={colors.rain} />
                  <Text style={styles.statLabel}>Rain</Text>
                  <Text style={styles.statVal}>{selectedPoint.precipitationProbability}%</Text>
                </View>
                <View style={styles.statTile}>
                  <Mountain size={14} color={colors.secondary} />
                  <Text style={styles.statLabel}>Elevation</Text>
                  <Text style={styles.statVal}>{formatElevation(selectedPoint.elevationFeet, units)}</Text>
                </View>
                <View style={styles.statTile}>
                  <Eye size={14} color={colors.secondary} />
                  <Text style={styles.statLabel}>Visibility</Text>
                  <Text style={styles.statVal}>{formatVisibility(selectedPoint.visibilityMeters, units)}</Text>
                </View>
                <View style={styles.statTile}>
                  <Compass size={14} color={colors.secondary} />
                  <Text style={styles.statLabel}>Clouds</Text>
                  <Text style={styles.statVal}>{selectedPoint.cloudCover}%</Text>
                </View>
              </View>

              <WindshieldCompass point={selectedPoint} units={units} />
            </View>

            {/* Interactive Weather Route Map */}
            <RouteMap
              route={activeRoute}
              selectedIndex={selectedIndex}
              onSelectIndex={setSelectedIndex}
              layer={mapLayer}
              onChangeLayer={setMapLayer}
              units={units}
            />

            {/* Native SVG Forecast Curves */}
            <WeatherSparkChart points={activeRoute.points} selectedIndex={selectedIndex} units={units} />
          </View>
        ) : null}
      </ScrollView>

      <DriveSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />

      {Platform.OS === 'ios' ? (
        <Dialog.Root open={showDatePicker} onOpenChange={setShowDatePicker}>
          <Dialog.Portal>
            <Dialog.Overlay style={styles.dialogBackdrop}>
              <Dialog.Content style={styles.dateDialogSheet}>
                <View style={styles.dateDialogHeader}>
                  <Dialog.Title style={styles.dateDialogTitle}>Departure time</Dialog.Title>
                  <Dialog.Close asChild>
                    <Pressable style={styles.dateDialogDoneBtn}>
                      <Text style={styles.dateDialogDoneText}>Done</Text>
                    </Pressable>
                  </Dialog.Close>
                </View>
                <DateTimePicker
                  value={departAt}
                  mode="datetime"
                  display="spinner"
                  themeVariant={isDark ? 'dark' : 'light'}
                  onChange={(_, selectedDate) => {
                    if (selectedDate) setDepartAt(selectedDate);
                  }}
                />
              </Dialog.Content>
            </Dialog.Overlay>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}

      <DisclosureModal
        kind={disclosureKind}
        onCancel={() => {
          pendingDisclosureActionRef.current = null;
          setDisclosureKind(null);
        }}
        onConfirm={() => {
          const action = pendingDisclosureActionRef.current;
          pendingDisclosureActionRef.current = null;
          setDisclosureKind(null);
          if (action) void action();
        }}
      />
    </SafeAreaView>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  scroll: {
    padding: 16,
    paddingBottom: 42,
    gap: 14,
  },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#8FD0FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
  },
  brandSub: {
    fontSize: 12,
    color: colors.secondary,
  },
  topbarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  unitBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  unitBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.text,
  },
  settingsBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.success,
    borderWidth: 1,
    borderColor: colors.successBorder,
    borderRadius: 16,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 10,
  },
  liveBannerMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  liveBannerCopy: {
    flex: 1,
  },
  liveBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.successText,
  },
  liveBannerSub: {
    fontSize: 11.5,
    color: colors.successText,
  },
  liveBannerOpen: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.successText,
  },
  liveBannerStop: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: colors.danger,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waypointsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  waypointsText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: colors.secondary,
  },
  waypointsClear: {
    padding: 2,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  inputCol: {
    flex: 1,
    gap: 5,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.secondary,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: 12,
    paddingLeft: 12,
    paddingRight: 6,
  },
  input: {
    flex: 1,
    height: 42,
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  iconAction: {
    padding: 6,
  },
  swapBtn: {
    width: 40,
    height: 42,
    borderRadius: 12,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestionsBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  suggestionRow: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.grid,
  },
  suggestionName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  suggestionSub: {
    fontSize: 12,
    color: colors.muted,
  },
  departRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  departPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.raised,
  },
  departText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.infoText,
  },
  quickRow: {
    flexDirection: 'row',
    gap: 6,
  },
  quickChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inset,
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.secondary,
  },
  primaryBtn: {
    backgroundColor: '#1D7FE2',
    height: 46,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnDisabled: {
    opacity: 0.7,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  savedStrip: {
    gap: 8,
  },
  savedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 7,
    borderRadius: 999,
    gap: 6,
  },
  savedChipMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  savedChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  savedChipDelete: {
    padding: 2,
  },
  noticeBanner: {
    backgroundColor: colors.success,
    borderWidth: 1,
    borderColor: colors.successBorder,
    borderRadius: 14,
    padding: 12,
  },
  noticeText: {
    color: colors.successText,
    fontWeight: '700',
    fontSize: 13,
  },
  errorBanner: {
    backgroundColor: colors.danger,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: 14,
    padding: 12,
  },
  errorText: {
    color: colors.dangerText,
    fontWeight: '600',
    fontSize: 13,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    gap: 10,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
  },
  emptyBody: {
    fontSize: 13,
    color: colors.secondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  sampleWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 6,
  },
  samplePill: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  sampleText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.infoText,
  },
  workspace: {
    gap: 14,
  },
  routeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  routeHeaderText: {
    flex: 1,
  },
  routeTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.text,
  },
  routeMeta: {
    fontSize: 13,
    color: colors.secondary,
    marginTop: 2,
  },
  saveBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  copilotCta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#0F1E2E',
  },
  copilotCtaText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    height: 44,
    borderRadius: 13,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
  },
  secondaryBtnActive: {
    backgroundColor: colors.raised,
    borderColor: colors.accent,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
  },
  secondaryBtnTextActive: {
    color: colors.accent,
  },
  calloutsList: {
    gap: 8,
  },
  calloutCard: {
    padding: 13,
    borderRadius: 15,
    borderWidth: 1,
    backgroundColor: colors.surface,
    borderColor: colors.border,
  },
  calloutGood: {
    backgroundColor: colors.success,
    borderColor: colors.successBorder,
  },
  calloutInfo: {
    backgroundColor: colors.raised,
    borderColor: colors.infoBorder,
  },
  calloutCaution: {
    backgroundColor: colors.warning,
    borderColor: colors.warningBorder,
  },
  calloutAlert: {
    backgroundColor: colors.danger,
    borderColor: colors.dangerBorder,
  },
  calloutTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 3,
  },
  calloutTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  calloutActionHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  calloutActionText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.muted,
  },
  calloutDetail: {
    fontSize: 12,
    color: colors.secondary,
    lineHeight: 17,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  scoreInfoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.infoBorder,
  },
  scoreInfoBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.infoText,
  },
  popoverOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 90,
  },
  popoverContent: {
    width: 286,
    padding: 13,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    shadowColor: '#0F1E2E',
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
    gap: 6,
  },
  popoverHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  popoverTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
  },
  popoverBody: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.secondary,
  },
  commitDepartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 40,
    borderRadius: 11,
    backgroundColor: '#1D7FE2',
  },
  commitDepartText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  dialogBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(10, 18, 30, 0.58)',
    justifyContent: 'center',
    padding: 20,
    zIndex: 100,
  },
  dateDialogSheet: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  dateDialogHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dateDialogTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.text,
  },
  dateDialogDoneBtn: {
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
  },
  dateDialogDoneText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.infoText,
  },
  timingRow: {
    gap: 8,
  },
  timingPill: {
    width: 132,
    padding: 10,
    borderRadius: 14,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 5,
  },
  timingPillSelected: {
    backgroundColor: colors.selected,
    borderColor: colors.accent,
  },
  timingTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  timingOffset: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.secondary,
  },
  timingScore: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.muted,
  },
  timingScoreBest: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.successText,
  },
  bestBadge: {
    backgroundColor: colors.successBadge,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  bestBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.successText,
  },
  timingMid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timingTime: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  timingMeta: {
    fontSize: 11,
    color: colors.secondary,
  },
  spotlightTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  spotlightMeta: {
    flex: 1,
  },
  spotlightStop: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
  },
  spotlightTempRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: 8,
  },
  spotlightTemp: {
    fontSize: 28,
    fontWeight: '800',
    color: colors.text,
  },
  spotlightCond: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.secondary,
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statTile: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 10,
    borderRadius: 12,
    backgroundColor: colors.inset,
    borderWidth: 1,
    borderColor: colors.border,
  },
  statLabel: {
    fontSize: 12,
    color: colors.muted,
    fontWeight: '600',
  },
  statVal: {
    marginLeft: 'auto',
    fontSize: 13,
    fontWeight: '800',
    color: colors.text,
  },
}));
