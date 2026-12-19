import React, { useEffect, useState } from 'react';
import * as Dialog from '@rn-primitives/dialog';
import * as Linking from 'expo-linking';
import * as Updates from 'expo-updates';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  Play,
  ShieldCheck,
  Volume2,
  X,
} from 'lucide-react-native';
import {
  setCopilotOverlayEnabled,
  setCopilotVoiceEnabled,
} from '../services/copilotTask';
import { isOverlaySupported } from '../services/overlay';
import { loadDrivePreferences, loadVoiceId, saveVoiceId } from '../services/storage';
import {
  getRankedEnglishVoices,
  previewVoice,
  stopSpeaking,
  type VoiceOption,
} from '../services/voice';
import { createThemedStyles } from '../theme';

const MAX_PICKER_VOICES = 20;

type DriveSettingsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function DriveSettingsDialog({ open, onOpenChange }: DriveSettingsDialogProps) {
  const { styles, colors } = useStyles();
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [overlayEnabled, setOverlayEnabled] = useState(true);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string | null>(null);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);

  useEffect(() => {
    if (!open) {
      setVoicePickerOpen(false);
      return;
    }

    let isMounted = true;
    void (async () => {
      const [prefs, savedVoiceId, availableVoices] = await Promise.all([
        loadDrivePreferences(),
        loadVoiceId(),
        getRankedEnglishVoices(false),
      ]);
      if (!isMounted) return;
      setVoiceEnabled(prefs.voiceEnabled);
      setOverlayEnabled(prefs.overlayEnabled);
      setSelectedVoiceId(savedVoiceId);
      setVoices(availableVoices.slice(0, MAX_PICKER_VOICES));
    })();

    return () => {
      isMounted = false;
    };
  }, [open]);

  const autoVoice = voices[0] ?? null;
  const activeVoice =
    (selectedVoiceId ? voices.find((v) => v.identifier === selectedVoiceId) : null) ?? autoVoice;
  const activeVoiceLabel =
    selectedVoiceId && activeVoice
      ? `${activeVoice.displayName} (${activeVoice.subtitle})`
      : autoVoice
        ? `Auto · ${autoVoice.displayName}`
        : 'System default';

  async function handleToggleVoice(next: boolean) {
    setVoiceEnabled(next);
    if (!next) {
      setVoicePickerOpen(false);
      void stopSpeaking();
    }
    await setCopilotVoiceEnabled(next);
  }

  async function handleToggleOverlay(next: boolean) {
    setOverlayEnabled(next);
    await setCopilotOverlayEnabled(next);
  }

  async function handleSelectVoice(voiceId: string | null) {
    setSelectedVoiceId(voiceId);
    await saveVoiceId(voiceId);
    await previewVoice(voiceId);
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay style={styles.backdrop}>
          <Dialog.Content style={styles.sheet}>
            <View style={styles.header}>
              <Dialog.Title style={styles.title}>Drive & Alert Settings</Dialog.Title>
              <Dialog.Close asChild>
                <Pressable style={styles.closeBtn} hitSlop={8} accessibilityLabel="Close settings">
                  <X size={18} color={colors.secondary} />
                </Pressable>
              </Dialog.Close>
            </View>

            <ScrollView
              style={styles.bodyScroll}
              contentContainerStyle={styles.bodyContent}
              showsVerticalScrollIndicator={false}
            >
              {/* Spoken alerts + voice picker */}
              <View style={styles.sectionCard}>
                <View style={styles.toggleRow}>
                  <View style={styles.toggleLeft}>
                    <Volume2 size={17} color={colors.accent} />
                    <View style={styles.toggleCopy}>
                      <Text style={styles.toggleTitle}>Spoken weather alerts</Text>
                      <Text style={styles.toggleSub}>
                        Reads upcoming hazards aloud while driving
                      </Text>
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
                    <View style={styles.divider} />
                    <View style={styles.voiceRow}>
                      <Pressable
                        style={styles.voicePickerBtn}
                        onPress={() => setVoicePickerOpen((v) => !v)}
                      >
                        <View style={styles.voiceCopy}>
                          <Text style={styles.voiceLabel}>Voice</Text>
                          <Text style={styles.voiceValue} numberOfLines={1}>
                            {activeVoiceLabel}
                          </Text>
                        </View>
                        {voicePickerOpen ? (
                          <ChevronUp size={15} color={colors.muted} />
                        ) : (
                          <ChevronDown size={15} color={colors.muted} />
                        )}
                      </Pressable>

                      <Pressable
                        style={styles.testBtn}
                        onPress={() => void previewVoice(selectedVoiceId)}
                      >
                        <Play size={12} color={colors.accent} />
                        <Text style={styles.testBtnText}>Test</Text>
                      </Pressable>
                    </View>

                    {voicePickerOpen ? (
                      <View style={styles.voiceList}>
                        <Pressable
                          style={[
                            styles.voiceOption,
                            selectedVoiceId === null && styles.voiceOptionSelected,
                          ]}
                          onPress={() => void handleSelectVoice(null)}
                        >
                          <View style={styles.voiceCopy}>
                            <Text style={styles.voiceOptionName}>Auto (Best available)</Text>
                            <Text style={styles.voiceOptionSub}>
                              {autoVoice
                                ? `${autoVoice.displayName} · ${autoVoice.subtitle}`
                                : 'Uses highest-quality device voice'}
                            </Text>
                          </View>
                          {selectedVoiceId === null ? (
                            <Check size={15} color={colors.accent} />
                          ) : null}
                        </Pressable>

                        {voices.map((voice) => {
                          const selected = selectedVoiceId === voice.identifier;
                          return (
                            <Pressable
                              key={voice.identifier}
                              style={[
                                styles.voiceOption,
                                selected && styles.voiceOptionSelected,
                              ]}
                              onPress={() => void handleSelectVoice(voice.identifier)}
                            >
                              <View style={styles.voiceCopy}>
                                <Text style={styles.voiceOptionName}>{voice.displayName}</Text>
                                <Text style={styles.voiceOptionSub}>{voice.subtitle}</Text>
                              </View>
                              {selected ? <Check size={15} color={colors.accent} /> : null}
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : null}
                  </>
                ) : null}
              </View>

              {/* Floating pill default (Android) */}
              {isOverlaySupported() ? (
                <View style={styles.sectionCard}>
                  <View style={styles.toggleRow}>
                    <View style={styles.toggleLeft}>
                      <Layers size={17} color={colors.accent} />
                      <View style={styles.toggleCopy}>
                        <Text style={styles.toggleTitle}>Floating weather pill</Text>
                        <Text style={styles.toggleSub}>
                          Show mini forecast badge over Google Maps during Live Drive
                        </Text>
                      </View>
                    </View>
                    <Switch
                      value={overlayEnabled}
                      onValueChange={(v) => void handleToggleOverlay(v)}
                      trackColor={{ false: colors.border, true: colors.accent }}
                      thumbColor={colors.surface}
                    />
                  </View>
                </View>
              ) : null}

              {/* Privacy & Data Transparency */}
              <View style={styles.privacyCard}>
                <View style={styles.privacyHeader}>
                  <ShieldCheck size={16} color={colors.accent} />
                  <Text style={styles.privacyTitle}>Privacy & Data</Text>
                </View>
                <Text style={styles.privacyBody}>
                  Trip Weather has no accounts, analytics, or ads. Your routes and saved trips stay
                  on your device. Coordinates are sent only to OSRM for routing and Open-Meteo for
                  weather forecasts. On Android, Notification access only checks whether Google Maps
                  navigation is active — all other notifications are ignored and never stored or
                  transmitted.
                </Text>
                <Pressable
                  style={styles.privacyLinkBtn}
                  onPress={() => void Linking.openURL('https://trip-weather.lowork.dev/privacy')}
                >
                  <Text style={styles.privacyLinkText}>Read Privacy Policy</Text>
                  <ExternalLink size={12} color={colors.infoText} />
                </Pressable>
                <Text style={styles.versionMeta}>
                  Version {Updates.runtimeVersion ?? '0.2.1'}
                  {Updates.updateId ? ` · OTA ${Updates.updateId.slice(0, 8)}` : ' · Built-in bundle'}
                </Text>
              </View>
            </ScrollView>
          </Dialog.Content>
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
      padding: 18,
      zIndex: 100,
    },
    sheet: {
      backgroundColor: colors.surface,
      borderRadius: 22,
      padding: 18,
      borderWidth: 1,
      borderColor: colors.border,
      maxHeight: '84%',
      gap: 12,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    title: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.text,
    },
    closeBtn: {
      padding: 4,
    },
    bodyScroll: {
      flexGrow: 0,
    },
    bodyContent: {
      gap: 12,
      paddingBottom: 4,
    },
    sectionCard: {
      backgroundColor: colors.inset,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 16,
      padding: 12,
      gap: 10,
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
      gap: 1,
    },
    toggleTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text,
    },
    toggleSub: {
      fontSize: 12,
      color: colors.muted,
      lineHeight: 16,
    },
    divider: {
      height: 1,
      backgroundColor: colors.grid,
    },
    voiceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    voicePickerBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 8,
    },
    voiceCopy: {
      flex: 1,
    },
    voiceLabel: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.muted,
    },
    voiceValue: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.text,
    },
    testBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: colors.raised,
      borderWidth: 1,
      borderColor: colors.infoBorder,
      borderRadius: 12,
      paddingHorizontal: 11,
      paddingVertical: 11,
    },
    testBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.infoText,
    },
    voiceList: {
      gap: 6,
    },
    voiceOption: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 8,
    },
    voiceOptionSelected: {
      borderColor: colors.accent,
      backgroundColor: colors.selected,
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
    privacyCard: {
      backgroundColor: colors.inset,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 16,
      padding: 12,
      gap: 6,
    },
    privacyHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    privacyTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: colors.text,
    },
    privacyBody: {
      fontSize: 12,
      lineHeight: 17,
      color: colors.secondary,
    },
    privacyLinkBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      alignSelf: 'flex-start',
      marginTop: 2,
    },
    privacyLinkText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.infoText,
    },
    versionMeta: {
      fontSize: 11,
      color: colors.muted,
      marginTop: 2,
    },
  }),
);
