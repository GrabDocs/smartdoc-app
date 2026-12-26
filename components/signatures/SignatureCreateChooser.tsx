import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../hooks/useThemeColors';
import MinimizableBottomSheet from '../MinimizableBottomSheet';

interface Props {
  visible: boolean;
  onClose: () => void;
  onPrepare: () => void;
  onFill: () => void;
  /** Bump on every open so a minimized sheet expands again. */
  expandNonce?: number;
}

export default function SignatureCreateChooser({
  visible,
  onClose,
  onPrepare,
  onFill,
  expandNonce = 0,
}: Props) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  // Presented in a root Modal above PersistentBottomNavigation — only home-indicator pad.
  const bottomPad = Math.max(insets.bottom, 12);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        host: {
          flex: 1,
        },
        body: {
          paddingHorizontal: 20,
          paddingBottom: 4,
        },
        subtitle: {
          fontSize: 14,
          color: colors.textSecondary,
          marginBottom: 16,
          paddingHorizontal: 4,
        },
        option: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          padding: 16,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: colors.border ?? '#E5E7EB',
          marginBottom: 12,
        },
        optionLast: {
          marginBottom: 0,
        },
        optionIcon: {
          width: 44,
          height: 44,
          borderRadius: 12,
          alignItems: 'center',
          justifyContent: 'center',
        },
        optionTitle: {
          fontSize: 16,
          fontWeight: '700',
          color: colors.text,
        },
        optionDesc: {
          fontSize: 13,
          color: colors.textSecondary,
          marginTop: 2,
          lineHeight: 18,
        },
      }),
    [colors]
  );

  if (!visible) return null;

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']}
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={styles.host}>
        <MinimizableBottomSheet
          visible={visible}
          onClose={onClose}
          expandNonce={expandNonce}
          title="Create"
          fitContent
          minimizable={false}
          heightRatio={0.55}
          paddingBottom={bottomPad}
        >
          <View style={styles.body}>
            <Text style={styles.subtitle}>Choose how you want to work with a document</Text>

            <TouchableOpacity
              style={styles.option}
              onPress={() => {
                onClose();
                onPrepare();
              }}
              accessibilityRole="button"
              accessibilityLabel="Prepare for Signature"
            >
              <View style={[styles.optionIcon, { backgroundColor: `${colors.primary}18` }]}>
                <Ionicons name="people-outline" size={24} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.optionTitle}>Prepare for Signature</Text>
                <Text style={styles.optionDesc}>
                  Upload a document, place fields, and send it to others to sign.
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.option, styles.optionLast]}
              onPress={() => {
                onClose();
                onFill();
              }}
              accessibilityRole="button"
              accessibilityLabel="Fill a document"
            >
              <View style={[styles.optionIcon, { backgroundColor: '#EDE9FE' }]}>
                <Ionicons name="create-outline" size={24} color="#6D28D9" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.optionTitle}>Fill a document</Text>
                <Text style={styles.optionDesc}>
                  Complete a PDF yourself — add signature, initials, text, or checkboxes.
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        </MinimizableBottomSheet>
      </GestureHandlerRootView>
    </Modal>
  );
}
