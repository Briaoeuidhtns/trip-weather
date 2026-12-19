import React, { useCallback, useEffect, useState } from 'react';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { AppState, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Navigation,
  Settings,
} from 'lucide-react-native';
import {
  getMapsAutoDetectStatus,
  isMapsAutoDetectSupported,
  openAppDetailsSettings,
  openNotificationAccessSettings,
  setMapsAutoDetectEnabled,
  subscribeMapsAutoDetectStatus,
  type MapsAutoDetectStatus,
} from '../services/mapsAutoDetect';
import { canDrawOverlays, requestOverlayPermission } from '../services/overlay';
import { createThemedStyles } from '../theme';
import { DisclosureModal, type DisclosureKind } from './DisclosureModal';

type PermissionSnapshot = {
  overlayGranted: boolean;
  bgLocationGranted: boolean;
};

export function MapsAutoDetectCard() {
  const { styles, colors } = useStyles();
  const [status, setStatus] = useState<MapsAutoDetectStatus | null>(null);
  const [perms, setPerms] = useState<PermissionSnapshot>({
    overlayGranted: false,
    bgLocationGranted: false,
  });
  const [expanded, setExpanded] = useState(false);
  const [pendingDisclosure, setPendingDisclosure] = useState<DisclosureKind | null>(null);

  const refresh = useCallback(async () => {
    if (!isMapsAutoDetectSupported()) return;
    const [nextStatus, overlayGranted, bgPerm] = await Promise.all([
      getMapsAutoDetectStatus(),
      canDrawOverlays(),
      Location.getBackgroundPermissionsAsync().catch(() => ({ status: 'undetermined' as const })),
    ]);
    setStatus(nextStatus);
    setPerms({
      overlayGranted,
      bgLocationGranted: bgPerm.status === 'granted',
    });
  }, []);

  useEffect(() => {
    if (!isMapsAutoDetectSupported()) return;
    void refresh();

    const unsubNative = subscribeMapsAutoDetectStatus(() => {
      void refresh();
    });
    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refresh();
      }
    });

    return () => {
      unsubNative();
      appSub.remove();
    };
  }, [refresh]);

  if (!isMapsAutoDetectSupported() || !status) {
    return null;
  }

  const needsRequiredSetup = status.enabled && !status.notificationAccess;
  const needsAnySetup =
    !status.notificationAccess ||
    !perms.bgLocationGranted ||
    !perms.overlayGranted;
  const showDetails = expanded || needsRequiredSetup;

  async function handleToggle(next: boolean) {
    void Haptics.selectionAsync();
    await setMapsAutoDetectEnabled(next);
    if (next && needsAnySetup) {
      setExpanded(true);
    }
    await refresh();
  }

  async function handleConfirmDisclosure() {
    const kind = pendingDisclosure;
    setPendingDisclosure(null);
    if (!kind) return;

    if (kind === 'notification-access') {
      await openNotificationAccessSettings();
    } else if (kind === 'background-location') {
      const fg = await Location.requestForegroundPermissionsAsync();
      if (fg.status === 'granted') {
        await Location.requestBackgroundPermissionsAsync();
      }
    } else if (kind === 'overlay') {
      await requestOverlayPermission();
    }
    await refresh();
  }

  let subtitle = 'Start live alerts & floating pill when Google Maps navigates';
  if (status.navActive && status.autoStartedSession) {
    subtitle = status.lastStatusNote ? `Live · ${status.lastStatusNote}` : 'Live · Tracking Google Maps drive';
  } else if (status.enabled) {
    if (!status.notificationAccess) {
      subtitle = 'Grant Notification access below to detect Maps';
    } else {
      subtitle = 'Ready · Resumes planned routes or tracks weather ahead as you drive';
    }
  }

  return (
    <>
      <View style={[styles.card, status.navActive && status.autoStartedSession && styles.cardActive]}>
        <View style={styles.headerRow}>
          <Pressable
            style={styles.headerLeft}
            onPress={() => {
              setExpanded((prev) => !prev);
              void Haptics.selectionAsync();
            }}
          >
            <View style={[styles.iconBadge, status.enabled && styles.iconBadgeOn]}>
              <Navigation
                size={15}
                color={status.enabled ? colors.accent : colors.secondary}
              />
            </View>
            <View style={styles.headerCopy}>
              <View style={styles.titleLine}>
                <Text style={styles.title}>Auto-start with Google Maps</Text>
                {showDetails ? (
                  <ChevronUp size={15} color={colors.muted} />
                ) : (
                  <ChevronDown size={15} color={colors.muted} />
                )}
              </View>
              <Text
                style={[
                  styles.subtitle,
                  status.navActive && status.autoStartedSession && styles.subtitleLive,
                ]}
                numberOfLines={2}
              >
                {subtitle}
              </Text>
            </View>
          </Pressable>

          <Switch
            value={status.enabled}
            onValueChange={(val) => void handleToggle(val)}
            trackColor={{ false: colors.border, true: colors.accent }}
            thumbColor={colors.surface}
          />
        </View>

        {showDetails ? (
          <View style={styles.checklist}>
            <PermissionRow
              styles={styles}
              colors={colors}
              label="Navigation detector"
              detail="Notification access · detects Google Maps start & stop (Required)"
              granted={status.notificationAccess}
              actionLabel="Grant"
              onPress={() => setPendingDisclosure('notification-access')}
            />

            <PermissionRow
              styles={styles}
              colors={colors}
              label="Background GPS"
              detail="Allow all the time · tracks weather while Google Maps is on screen"
              granted={perms.bgLocationGranted}
              actionLabel="Allow"
              onPress={() => setPendingDisclosure('background-location')}
            />

            <PermissionRow
              styles={styles}
              colors={colors}
              label="Floating weather pill"
              detail="Display over other apps · mini weather badge over Google Maps"
              granted={perms.overlayGranted}
              actionLabel="Allow"
              onPress={() => setPendingDisclosure('overlay')}
            />

            <View style={styles.tipBox}>
              <Text style={styles.tipText}>
                Tip: For full trip forecasts, plan here or share a route from Google Maps. Otherwise,
                Trip Weather watches ~30 miles ahead along your live heading.
              </Text>
            </View>

            {!status.notificationAccess ? (
              <Pressable
                style={styles.restrictedHint}
                onPress={() => void openAppDetailsSettings()}
              >
                <Settings size={13} color={colors.secondary} />
                <Text style={styles.restrictedHintText}>
                  Sideloaded APK grayed out? Tap here → ⋮ → Allow restricted settings
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      <DisclosureModal
        kind={pendingDisclosure}
        onCancel={() => setPendingDisclosure(null)}
        onConfirm={() => void handleConfirmDisclosure()}
      />
    </>
  );
}

type PermissionRowProps = {
  styles: ReturnType<typeof useStyles>['styles'];
  colors: ReturnType<typeof useStyles>['colors'];
  label: string;
  detail: string;
  granted: boolean;
  actionLabel: string;
  onPress: () => void;
};

function PermissionRow({
  styles,
  colors,
  label,
  detail,
  granted,
  actionLabel,
  onPress,
}: PermissionRowProps) {
  return (
    <View style={styles.permRow}>
      {granted ? (
        <CheckCircle2 size={16} color={colors.successText} />
      ) : (
        <CircleAlert size={16} color={colors.warningText} />
      )}
      <View style={styles.permCopy}>
        <Text style={styles.permLabel}>{label}</Text>
        <Text style={styles.permDetail}>{detail}</Text>
      </View>
      {granted ? (
        <Text style={styles.permDone}>On</Text>
      ) : (
        <Pressable style={styles.permBtn} onPress={onPress}>
          <Text style={styles.permBtnText}>{actionLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 12,
    },
    cardActive: {
      borderColor: colors.successBorder,
      backgroundColor: colors.success,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    headerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flex: 1,
    },
    iconBadge: {
      width: 32,
      height: 32,
      borderRadius: 10,
      backgroundColor: colors.inset,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconBadgeOn: {
      backgroundColor: colors.raised,
      borderColor: colors.infoBorder,
    },
    headerCopy: {
      flex: 1,
      gap: 2,
    },
    titleLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    title: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.text,
    },
    subtitle: {
      fontSize: 12,
      color: colors.secondary,
      lineHeight: 16,
    },
    subtitleLive: {
      color: colors.successText,
      fontWeight: '700',
    },
    checklist: {
      borderTopWidth: 1,
      borderTopColor: colors.grid,
      paddingTop: 10,
      gap: 10,
    },
    permRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
    },
    permCopy: {
      flex: 1,
      gap: 1,
    },
    permLabel: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text,
    },
    permDetail: {
      fontSize: 11,
      color: colors.muted,
      lineHeight: 15,
    },
    permDone: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.successText,
      paddingHorizontal: 8,
    },
    permBtn: {
      backgroundColor: colors.raised,
      borderWidth: 1,
      borderColor: colors.infoBorder,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    permBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.infoText,
    },
    tipBox: {
      backgroundColor: colors.inset,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    tipText: {
      fontSize: 11.5,
      color: colors.secondary,
      lineHeight: 16,
    },
    restrictedHint: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.inset,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    restrictedHintText: {
      flex: 1,
      fontSize: 11,
      color: colors.secondary,
      lineHeight: 15,
    },
  }),
);
