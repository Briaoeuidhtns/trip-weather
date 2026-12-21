import React from 'react';
import * as Dialog from '@rn-primitives/dialog';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ShieldCheck } from 'lucide-react-native';
import { createThemedStyles } from '../theme';

export type DisclosureKind = 'background-location' | 'notification-access' | 'overlay';

type DisclosureContent = {
  title: string;
  body: string;
  bullets: string[];
  confirmLabel: string;
};

const DISCLOSURES: Record<DisclosureKind, DisclosureContent> = {
  'background-location': {
    title: 'Allow background location',
    body: 'Trip Weather collects location data in the background — even when the app is closed or not in use — to track your progress along your drive and alert you to upcoming rain, snow, wind, or sun glare while you navigate in Google Maps.',
    bullets: [
      'Used only while live drive alerts are active',
      'Route coordinates are sent to OSRM (routing), Open-Meteo (weather), and Nominatim/OpenStreetMap (address lookup fallback)',
      'No location history is stored on a server or shared for ads',
    ],
    confirmLabel: 'Continue',
  },
  'notification-access': {
    title: 'Allow Notification access',
    body: 'Trip Weather uses Notification access while Auto-start is enabled to detect when Google Maps starts or ends turn-by-turn navigation and, if shown in the navigation banner, read the destination name to load your route weather.',
    bullets: [
      'Runs only while Auto-start with Google Maps is turned on; notifications from all other apps are ignored immediately',
      'If a destination name is present in the Maps banner, it may be geocoded (device geocoder, Open-Meteo, or Nominatim) to fetch your forecast and is cleared when navigation ends',
      'No raw notification text is logged, stored on a remote server, or shared for ads',
    ],
    confirmLabel: 'Open Settings',
  },
  overlay: {
    title: 'Allow floating weather pill',
    body: 'Trip Weather uses "Display over other apps" to show a small, draggable weather badge on top of Google Maps while you drive.',
    bullets: [
      'Tap × or Cancel in the notification to dismiss it anytime',
      'Never captures taps or screen content outside the weather pill',
    ],
    confirmLabel: 'Open Settings',
  },
};

type DisclosureModalProps = {
  kind: DisclosureKind | null;
  onCancel: () => void;
  onConfirm: () => void;
};

export function DisclosureModal({ kind, onCancel, onConfirm }: DisclosureModalProps) {
  const { styles, colors } = useStyles();
  const content = kind ? DISCLOSURES[kind] : null;

  return (
    <Dialog.Root
      open={Boolean(kind)}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay style={styles.backdrop}>
          {content ? (
            <Dialog.Content style={styles.sheet}>
              <View style={styles.iconRow}>
                <View style={styles.iconCircle}>
                  <ShieldCheck size={20} color={colors.accent} />
                </View>
                <Dialog.Title style={styles.title}>{content.title}</Dialog.Title>
              </View>

              <Dialog.Description style={styles.body}>{content.body}</Dialog.Description>

              <View style={styles.bulletBox}>
                {content.bullets.map((item) => (
                  <View key={item} style={styles.bulletRow}>
                    <Text style={styles.bulletDot}>•</Text>
                    <Text style={styles.bulletText}>{item}</Text>
                  </View>
                ))}
              </View>

              <View style={styles.actions}>
                <Dialog.Close asChild>
                  <Pressable style={styles.cancelBtn} onPress={onCancel}>
                    <Text style={styles.cancelText}>Not now</Text>
                  </Pressable>
                </Dialog.Close>
                <Pressable style={styles.confirmBtn} onPress={onConfirm}>
                  <Text style={styles.confirmText}>{content.confirmLabel}</Text>
                </Pressable>
              </View>
            </Dialog.Content>
          ) : null}
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    backdrop: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: 'rgba(10, 18, 30, 0.62)',
      justifyContent: 'center',
      padding: 20,
      zIndex: 100,
    },
    sheet: {
      backgroundColor: colors.surface,
      borderRadius: 22,
      padding: 20,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 14,
    },
    iconRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    iconCircle: {
      width: 36,
      height: 36,
      borderRadius: 12,
      backgroundColor: colors.raised,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      flex: 1,
      fontSize: 17,
      fontWeight: '800',
      color: colors.text,
    },
    body: {
      fontSize: 14,
      lineHeight: 20,
      color: colors.secondary,
    },
    bulletBox: {
      backgroundColor: colors.inset,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 12,
      gap: 6,
    },
    bulletRow: {
      flexDirection: 'row',
      gap: 8,
    },
    bulletDot: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.accent,
      lineHeight: 18,
    },
    bulletText: {
      flex: 1,
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.text,
    },
    actions: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 2,
    },
    cancelBtn: {
      flex: 1,
      height: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.inset,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cancelText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.secondary,
    },
    confirmBtn: {
      flex: 1,
      height: 44,
      borderRadius: 12,
      backgroundColor: '#1D7FE2',
      alignItems: 'center',
      justifyContent: 'center',
    },
    confirmText: {
      fontSize: 14,
      fontWeight: '800',
      color: '#FFFFFF',
    },
  }),
);
