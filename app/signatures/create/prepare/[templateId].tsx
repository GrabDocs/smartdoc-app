/**
 * PreparePdfScreen — place signature fields on a document.
 *
 * The page fills the screen. Below it is either the tray of field types or,
 * once a field is selected, that field's settings. All editing state lives in
 * usePrepareEditor.
 */

import { useNavigation } from '@react-navigation/native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { GestureHandlerRootView, type ScrollView } from 'react-native-gesture-handler';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FeedbackTouchable } from '../../../../components/FeedbackTouchable';
import PrepareFieldTray from '../../../../components/signatures/prepare/PrepareFieldTray';
import PreparePageCanvas from '../../../../components/signatures/prepare/PreparePageCanvas';
import PreparePropertiesSheet from '../../../../components/signatures/prepare/PreparePropertiesSheet';
import PrepareTopBar from '../../../../components/signatures/prepare/PrepareTopBar';
import { usePrepareEditor } from '../../../../hooks/usePrepareEditor';
import { useThemeColors } from '../../../../hooks/useThemeColors';

/**
 * Lifts the controls above the iOS keyboard without resizing the page.
 * Android already resizes the window (softwareKeyboardLayoutMode).
 */
function useKeyboardLift(bottomInset: number): Animated.Value {
  const lift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const animate = (toValue: number, duration: number) =>
      Animated.timing(lift, { toValue, duration, useNativeDriver: false }).start();
    const show = Keyboard.addListener('keyboardWillShow', (e) =>
      animate(-Math.max(0, e.endCoordinates.height - bottomInset), e.duration || 250),
    );
    const hide = Keyboard.addListener('keyboardWillHide', (e) => animate(0, e.duration || 250));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [bottomInset, lift]);
  return lift;
}

export default function PreparePdfScreen() {
  const { templateId } = useLocalSearchParams<{ templateId: string }>();
  const router = useRouter();
  const navigation = useNavigation();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const editor = usePrepareEditor({ fitWidth: true });
  const { load, save } = editor;
  const scrollRef = useRef<ScrollView>(null);
  const lift = useKeyboardLift(insets.bottom);
  // Keep a stable ref to isDirty so the beforeRemove listener doesn't go stale
  const isDirtyRef = useRef(editor.isDirty);
  isDirtyRef.current = editor.isDirty;

  useEffect(() => {
    if (templateId) void load(templateId);
  }, [load, templateId]);

  // The only unsaved-changes prompt: covers the back button, swipe and hardware back.
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (!isDirtyRef.current || !templateId) return;
        e.preventDefault();
        const leave = () => {
          isDirtyRef.current = false;
          navigation.dispatch(e.data.action);
        };
        Alert.alert('Save your fields?', undefined, [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Discard', style: 'destructive', onPress: leave },
          {
            text: 'Save',
            onPress: () => {
              void save(templateId).then((saved) => {
                if (saved) leave();
              });
            },
          },
        ]);
      }),
    [navigation, save, templateId],
  );

  const goBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/signatures' as any);
  }, [router]);

  const handleDone = async () => {
    if (!templateId) return;
    Keyboard.dismiss();
    if (editor.isDirty) {
      const saved = await save(templateId);
      if (!saved) return;
      isDirtyRef.current = false;
    }
    goBack();
  };

  // ── Loading state ──────────────────────────────────────────────────────────
  if (editor.isLoading) {
    return (
      <SafeAreaView style={[styles.centered, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={[styles.statusText, { color: colors.textSecondary }]}>
          {editor.isConverting
            ? 'Preparing the document. This can take longer the first time.'
            : 'Loading document…'}
        </Text>
      </SafeAreaView>
    );
  }

  // ── Error state ────────────────────────────────────────────────────────────
  if (editor.loadError) {
    return (
      <SafeAreaView style={[styles.centered, { backgroundColor: colors.background }]}>
        <Text style={[styles.errorText, { color: colors.error }]}>{editor.loadError}</Text>
        <FeedbackTouchable
          style={[styles.retryBtn, { backgroundColor: colors.primary }]}
          onPress={() => (templateId ? load(templateId) : undefined)}
          spinnerColor="#fff"
        >
          <Text style={styles.retryText}>Try again</Text>
        </FeedbackTouchable>
        <TouchableOpacity onPress={goBack} style={styles.backLink} accessibilityRole="button">
          <Text style={[styles.backText, { color: colors.textSecondary }]}>Go back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaView
        style={[styles.root, { backgroundColor: colors.background }]}
        edges={['top', 'left', 'right']}
      >
        <PrepareTopBar editor={editor} onBack={goBack} onDone={handleDone} />

        <View
          style={[styles.canvas, { backgroundColor: colors.surface }]}
          pointerEvents={editor.isSaving ? 'none' : 'auto'}
        >
          <PreparePageCanvas editor={editor} scrollRef={scrollRef} />
        </View>

        <Animated.View
          style={[
            styles.controls,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
              paddingBottom: Math.max(8, insets.bottom),
              transform: [{ translateY: lift }],
            },
          ]}
          pointerEvents={editor.isSaving ? 'none' : 'auto'}
        >
          {editor.primarySelectedFieldId ? (
            <PreparePropertiesSheet editor={editor} />
          ) : (
            <PrepareFieldTray editor={editor} />
          )}
        </Animated.View>
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  canvas: { flex: 1, overflow: 'hidden' },
  controls: { borderTopWidth: StyleSheet.hairlineWidth, zIndex: 1 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    paddingHorizontal: 24,
  },
  statusText: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  errorText: { fontSize: 15, textAlign: 'center', lineHeight: 22 },
  retryBtn: {
    minHeight: 44,
    paddingHorizontal: 24,
    borderRadius: 8,
    justifyContent: 'center',
  },
  retryText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  backLink: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  backText: { fontSize: 15 },
});
