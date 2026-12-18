import { Ionicons } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';
import { useThemeColors } from '../../hooks/useThemeColors';
import MinimizableBottomSheet from '../MinimizableBottomSheet';

interface Props {
  visible: boolean;
  fieldLabel?: string;
  onClose: () => void;
  onSave: (dataUri: string) => void;
  /** signature vs initials — adjusts labels only; both support type and draw. */
  variant?: 'signature' | 'initials';
  /** When false, only cursive typing is offered. Default true. */
  allowDraw?: boolean;
  /** Bump on every open so a minimized sheet expands again. */
  expandNonce?: number;
}

export default function SignatureCaptureModal({
  visible,
  fieldLabel,
  onClose,
  onSave,
  variant = 'signature',
  allowDraw = true,
  expandNonce = 0,
}: Props) {
  const isInitials = variant === 'initials';
  const colors = useThemeColors();
  const [fontsLoaded] = useFonts({
    DancingScript_400Regular: require('../../assets/fonts/DancingScript_400Regular.ttf'),
  });
  const [mode, setMode] = useState<'draw' | 'type'>('type');
  const [paths, setPaths] = useState<string[]>([]);
  const [currentPath, setCurrentPath] = useState('');
  const [typedText, setTypedText] = useState('');
  /** Lift sheet flush above the keyboard (avoid KeyboardAvoidingView double-offset). */
  const [keyboardInset, setKeyboardInset] = useState(0);
  const canvasRef = useRef<View>(null);
  /** Off-screen transparent clone used for PNG capture (avoids white pad bake-in). */
  const drawCaptureRef = useRef<View>(null);
  const typePreviewRef = useRef<View>(null);
  const [drawPadSize, setDrawPadSize] = useState({ w: 400, h: 180 });
  const modeRef = useRef(mode);
  const currentPathRef = useRef('');
  const prevVisibleRef = useRef(false);
  modeRef.current = mode;
  currentPathRef.current = currentPath;

  useEffect(() => {
    if (visible && !prevVisibleRef.current) {
      setMode('type');
      setPaths([]);
      setCurrentPath('');
      setTypedText('');
    }
    if (!visible) {
      Keyboard.dismiss();
      setKeyboardInset(0);
    }
    prevVisibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardInset(Math.max(0, Math.round(e.endCoordinates?.height ?? 0)));
    });
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardInset(0));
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
      // Prefer the off-screen transparent clone so the white draw pad never enters the PNG.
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

  return (
    <MinimizableBottomSheet
      visible={visible}
      onClose={onClose}
      expandNonce={expandNonce}
      title={sheetTitle}
      subtitle={isInitials ? 'Initials for this field' : 'Signature for this field'}
      // Compact while typing so more of the document stays visible behind the sheet.
      heightRatio={mode === 'type' ? 0.38 : 0.52}
      paddingBottom={keyboardInset > 0 ? keyboardInset : undefined}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 16 }}
        bounces={false}
      >
        <View style={{ paddingHorizontal: 16 }}>
          {allowDraw ? (
            <View style={styles.tabs}>
              {(['type', 'draw'] as const).map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[
                    styles.tab,
                    mode === m && { borderBottomColor: colors.primary, borderBottomWidth: 2 },
                  ]}
                  onPress={() => setMode(m)}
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
              {/* White is a sibling behind the ink layer — never a parent of the capture target. */}
              <View
                style={[styles.canvasFrame, { borderColor: colors.border }]}
                onLayout={(e) => {
                  const { width, height } = e.nativeEvent.layout;
                  if (width > 0 && height > 0) {
                    setDrawPadSize({ w: Math.round(width), h: Math.round(height) });
                  }
                }}
              >
                <View style={[StyleSheet.absoluteFillObject, styles.drawPadPaper]} pointerEvents="none" />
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
              {/* Off-screen transparent clone at the same pixel size as the pad. */}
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
                style={[
                  styles.typeInput,
                  { color: colors.text, borderColor: colors.border },
                  cursiveFont,
                ]}
                value={typedText}
                onChangeText={setTypedText}
                placeholder={isInitials ? 'Type your initials' : 'Type your signature'}
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="words"
                autoCorrect={false}
                autoComplete={isInitials ? 'off' : 'name'}
                textContentType={isInitials ? 'none' : 'name'}
                importantForAutofill={isInitials ? 'no' : 'yes'}
                autoFocus
                returnKeyType="done"
                blurOnSubmit
              />
              {typedText.trim() && fontsLoaded ? (
                <Text style={[styles.typePreviewHint, { color: colors.textSecondary }, cursiveFont]}>
                  Preview: {typedText}
                </Text>
              ) : null}
              {!fontsLoaded ? <ActivityIndicator color={colors.primary} style={styles.fontSpinner} /> : null}
              <View ref={typePreviewRef} collapsable={false} pointerEvents="none" style={styles.typeCaptureTarget}>
                <Text style={[styles.cursiveCapture, cursiveFont]}>{typedText || ' '}</Text>
              </View>
            </View>
          )}

          <View style={styles.actions}>
            <TouchableOpacity onPress={handleClear} style={styles.btn}>
              <Text style={{ color: colors.textSecondary }}>Clear</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onClose} style={styles.btn}>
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
      </ScrollView>
    </MinimizableBottomSheet>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  scrollContent: { flexGrow: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 16,
    paddingBottom: 24,
    minHeight: 320,
  },
  title: { fontSize: 18, fontWeight: '600', marginBottom: 12 },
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
    marginTop: 16,
    gap: 12,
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
