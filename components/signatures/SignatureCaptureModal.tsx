import { Ionicons } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../hooks/useThemeColors';

interface Props {
  visible: boolean;
  fieldLabel?: string;
  onClose: () => void;
  onSave: (dataUri: string) => void;
  /** signature vs initials — adjusts labels only; both support type and draw. */
  variant?: 'signature' | 'initials';
  /** When false, only cursive typing is offered. Default true. */
  allowDraw?: boolean;
  /** Kept for callers that bump on reopen; unused with center modal. */
  expandNonce?: number;
}

export default function SignatureCaptureModal({
  visible,
  fieldLabel,
  onClose,
  onSave,
  variant = 'signature',
  allowDraw = true,
}: Props) {
  const isInitials = variant === 'initials';
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [fontsLoaded] = useFonts({
    DancingScript_400Regular: require('../../assets/fonts/DancingScript_400Regular.ttf'),
  });
  const [mode, setMode] = useState<'draw' | 'type'>('type');
  const [paths, setPaths] = useState<string[]>([]);
  const [currentPath, setCurrentPath] = useState('');
  const [typedText, setTypedText] = useState('');
  const [inputFocused, setInputFocused] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [backdropArmed, setBackdropArmed] = useState(false);
  const canvasRef = useRef<View>(null);
  /** Off-screen transparent clone used for PNG capture (avoids white pad bake-in). */
  const drawCaptureRef = useRef<View>(null);
  const typePreviewRef = useRef<View>(null);
  const typeInputRef = useRef<TextInput>(null);
  const [drawPadSize, setDrawPadSize] = useState({ w: 400, h: 180 });
  const modeRef = useRef(mode);
  const currentPathRef = useRef('');
  const prevVisibleRef = useRef(false);
  modeRef.current = mode;
  currentPathRef.current = currentPath;

  useEffect(() => {
    if (!visible) {
      Keyboard.dismiss();
      setInputFocused(false);
      setKeyboardHeight(0);
      setBackdropArmed(false);
      prevVisibleRef.current = false;
      return;
    }

    const opening = !prevVisibleRef.current;
    prevVisibleRef.current = true;
    if (!opening) return;

    setMode('type');
    setPaths([]);
    setCurrentPath('');
    setTypedText('');
    setInputFocused(false);
    setBackdropArmed(false);

    // Opening tap must not hit the backdrop and instantly dismiss.
    const armTimer = setTimeout(() => setBackdropArmed(true), 400);
    // Focus after the card is on screen — never use KeyboardAvoidingView height
    // (it collapses the centered card on Android when the keyboard opens).
    const focusTimer = setTimeout(() => {
      if (modeRef.current === 'type') typeInputRef.current?.focus();
    }, 450);

    return () => {
      clearTimeout(armTimer);
      clearTimeout(focusTimer);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(Math.max(0, Math.round(e.endCoordinates?.height ?? 0)));
    });
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => modeRef.current === 'draw',
        onMoveShouldSetPanResponder: () => modeRef.current === 'draw',
        onPanResponderGrant: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          const next = `M${locationX.toFixed(1)},${locationY.toFixed(1)}`;
          currentPathRef.current = next;
          setCurrentPath(next);
        },
        onPanResponderMove: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          setCurrentPath((p) => {
            const next = `${p} L${locationX.toFixed(1)},${locationY.toFixed(1)}`;
            currentPathRef.current = next;
            return next;
          });
        },
        onPanResponderRelease: () => {
          const path = currentPathRef.current;
          if (path) {
            setPaths((prev) => [...prev, path]);
          }
          currentPathRef.current = '';
          setCurrentPath('');
        },
      }),
    [],
  );

  const handleClear = useCallback(() => {
    setPaths([]);
    setCurrentPath('');
    currentPathRef.current = '';
    setTypedText('');
  }, []);

  const handleClose = useCallback(() => {
    Keyboard.dismiss();
    handleClear();
    onClose();
  }, [handleClear, onClose]);

  const handleBackdropPress = useCallback(() => {
    if (!backdropArmed) return;
    handleClose();
  }, [backdropArmed, handleClose]);

  const handleSave = async () => {
    try {
      const captureOpts = {
        format: 'png' as const,
        quality: 1,
        result: 'tmpfile' as const,
      };
      if (mode === 'type') {
        const trimmed = typedText.trim();
        if (!trimmed || !typePreviewRef.current) return;
        const uri = await captureRef(typePreviewRef, captureOpts);
        const { readAsStringAsync, EncodingType } = await import('expo-file-system/legacy');
        const b64 = await readAsStringAsync(uri, { encoding: EncodingType.Base64 });
        onSave(`data:image/png;base64,${b64}`);
        handleClear();
        onClose();
        return;
      }
      const target = drawCaptureRef.current ?? canvasRef.current;
      if (!target || paths.length === 0) return;
      const uri = await captureRef(target, captureOpts);
      const { readAsStringAsync, EncodingType } = await import('expo-file-system/legacy');
      const b64 = await readAsStringAsync(uri, { encoding: EncodingType.Base64 });
      onSave(`data:image/png;base64,${b64}`);
      handleClear();
      onClose();
    } catch {
      onClose();
    }
  };

  const cursiveFont = fontsLoaded ? { fontFamily: 'DancingScript_400Regular' as const } : undefined;
  const sheetTitle = fieldLabel?.trim() || (isInitials ? 'Add initials' : 'Sign here');
  const maxCardHeight = Math.round(
    Math.max(280, windowHeight - keyboardHeight - insets.top - insets.bottom - 24) *
      (mode === 'draw' ? 0.92 : 0.88),
  );
  // Lift the card into the remaining space above the keyboard (works on Android + iOS).
  const cardOffset = keyboardHeight > 0 ? Math.min(keyboardHeight * 0.45, windowHeight * 0.28) : 0;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
      statusBarTranslucent
      presentationStyle="overFullScreen"
    >
      <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
        <Pressable style={StyleSheet.absoluteFillObject} onPress={handleBackdropPress} />
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              maxHeight: maxCardHeight,
              marginBottom: Math.max(insets.bottom, 12) + (keyboardHeight > 0 ? 8 : 0),
              transform: [{ translateY: -cardOffset }],
            },
          ]}
          // Stop touches on the card from hitting the backdrop Pressable.
          onStartShouldSetResponder={() => true}
        >
          <View style={styles.header}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
                {sheetTitle}
              </Text>
              <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={1}>
                {isInitials ? 'Initials for this field' : 'Signature for this field'}
              </Text>
            </View>
            <TouchableOpacity onPress={handleClose} hitSlop={10} accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            bounces={false}
            contentContainerStyle={styles.scrollContent}
          >
            {allowDraw ? (
              <View style={styles.tabs}>
                {(['type', 'draw'] as const).map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[
                      styles.tab,
                      mode === m && { borderBottomColor: colors.primary, borderBottomWidth: 2 },
                    ]}
                    onPress={() => {
                      setMode(m);
                      if (m === 'draw') {
                        Keyboard.dismiss();
                        setInputFocused(false);
                      } else {
                        setTimeout(() => typeInputRef.current?.focus(), 100);
                      }
                    }}
                  >
                    <Text style={{ color: mode === m ? colors.primary : colors.textSecondary }}>
                      {m === 'draw' ? 'Draw' : 'Type'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            {allowDraw && mode === 'draw' ? (
              <>
                <View
                  style={[styles.canvasFrame, { borderColor: colors.border }]}
                  onLayout={(e) => {
                    const { width, height } = e.nativeEvent.layout;
                    if (width > 0 && height > 0) {
                      setDrawPadSize({ w: Math.round(width), h: Math.round(height) });
                    }
                  }}
                >
                  <View
                    style={[StyleSheet.absoluteFillObject, styles.drawPadPaper]}
                    pointerEvents="none"
                  />
                  <View
                    ref={canvasRef}
                    style={styles.canvasCapture}
                    collapsable={false}
                    {...panResponder.panHandlers}
                  >
                    <Svg width="100%" height="100%">
                      {paths.map((d, i) => (
                        <Path key={i} d={d} stroke="#111" strokeWidth={2} fill="none" />
                      ))}
                      {currentPath ? (
                        <Path d={currentPath} stroke="#111" strokeWidth={2} fill="none" />
                      ) : null}
                    </Svg>
                  </View>
                </View>
                <View
                  ref={drawCaptureRef}
                  collapsable={false}
                  pointerEvents="none"
                  style={[
                    styles.drawCaptureTarget,
                    { width: drawPadSize.w, height: drawPadSize.h },
                  ]}
                >
                  <Svg width={drawPadSize.w} height={drawPadSize.h}>
                    {paths.map((d, i) => (
                      <Path key={i} d={d} stroke="#111" strokeWidth={2} fill="none" />
                    ))}
                  </Svg>
                </View>
              </>
            ) : (
              <View style={styles.typeArea}>
                <TextInput
                  ref={typeInputRef}
                  style={[
                    styles.typeInput,
                    {
                      color: colors.text,
                      borderColor: inputFocused ? colors.primary : colors.border,
                    },
                    cursiveFont,
                  ]}
                  value={typedText}
                  onChangeText={setTypedText}
                  onFocus={() => setInputFocused(true)}
                  onBlur={() => setInputFocused(false)}
                  placeholder={isInitials ? 'Type your initials' : 'Type your signature'}
                  placeholderTextColor={colors.textSecondary}
                  autoCapitalize="words"
                  autoCorrect={false}
                  autoComplete={isInitials ? 'off' : 'name'}
                  textContentType={isInitials ? 'none' : 'name'}
                  importantForAutofill={isInitials ? 'no' : 'yes'}
                  returnKeyType="done"
                  blurOnSubmit
                  onSubmitEditing={() => void handleSave()}
                />
                {typedText.trim() && fontsLoaded ? (
                  <Text style={[styles.typePreviewHint, { color: colors.textSecondary }, cursiveFont]}>
                    Preview: {typedText}
                  </Text>
                ) : null}
                {!fontsLoaded ? (
                  <ActivityIndicator color={colors.primary} style={styles.fontSpinner} />
                ) : null}
                <View
                  ref={typePreviewRef}
                  collapsable={false}
                  pointerEvents="none"
                  style={styles.typeCaptureTarget}
                >
                  <Text style={[styles.cursiveCapture, cursiveFont]}>{typedText || ' '}</Text>
                </View>
              </View>
            )}
          </ScrollView>

          <View style={[styles.actions, { borderTopColor: colors.border }]}>
            <TouchableOpacity onPress={handleClear} style={styles.btn}>
              <Text style={{ color: colors.textSecondary }}>Clear</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleClose} style={styles.btn}>
              <Text style={{ color: colors.textSecondary }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: colors.primary }]}
              onPress={() => void handleSave()}
            >
              <Ionicons name="checkmark" size={18} color="#fff" />
              <Text style={styles.saveText}>Save</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    maxWidth: 520,
    width: '100%',
    alignSelf: 'center',
    zIndex: 2,
    elevation: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 8,
  },
  title: { fontSize: 17, fontWeight: '600' },
  subtitle: { fontSize: 13, marginTop: 2 },
  scrollContent: { paddingHorizontal: 16, paddingBottom: 8 },
  tabs: { flexDirection: 'row', marginBottom: 12 },
  tab: { marginRight: 16, paddingBottom: 6 },
  canvasFrame: {
    height: 180,
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  drawPadPaper: {
    backgroundColor: '#ffffff',
  },
  canvasCapture: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  drawCaptureTarget: {
    position: 'absolute',
    left: -4000,
    top: 0,
    backgroundColor: 'transparent',
  },
  typeArea: { gap: 8 },
  typeInput: {
    height: 56,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 28,
  },
  typePreviewHint: {
    fontSize: 16,
    paddingHorizontal: 4,
  },
  fontSpinner: { alignSelf: 'center' },
  typeCaptureTarget: {
    position: 'absolute',
    width: 400,
    height: 120,
    left: -2000,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  cursiveCapture: {
    fontSize: 48,
    color: '#111',
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  btn: { padding: 8 },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  saveText: { color: '#fff', fontWeight: '600' },
});
