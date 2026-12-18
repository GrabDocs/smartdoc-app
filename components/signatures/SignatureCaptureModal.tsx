import { Ionicons } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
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
  variant?: 'signature' | 'initials';
  allowDraw?: boolean;
  expandNonce?: number;
}

/**
 * Centered signature capture dialog.
 * Opens in Draw by default so we never auto-raise the keyboard (that was
 * collapsing/hiding the modal and bouncing the keyboard).
 */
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
  const [fontsLoaded] = useFonts({
    DancingScript_400Regular: require('../../assets/fonts/DancingScript_400Regular.ttf'),
  });
  const [mode, setMode] = useState<'draw' | 'type'>(allowDraw ? 'draw' : 'type');
  const [paths, setPaths] = useState<string[]>([]);
  const [currentPath, setCurrentPath] = useState('');
  const [typedText, setTypedText] = useState('');
  const [backdropArmed, setBackdropArmed] = useState(false);
  const canvasRef = useRef<View>(null);
  const drawCaptureRef = useRef<View>(null);
  const typePreviewRef = useRef<View>(null);
  const [drawPadSize, setDrawPadSize] = useState({ w: 400, h: 180 });
  const modeRef = useRef(mode);
  const currentPathRef = useRef('');
  modeRef.current = mode;
  currentPathRef.current = currentPath;

  useEffect(() => {
    if (!visible) {
      setBackdropArmed(false);
      return;
    }
    Keyboard.dismiss();
    setMode(allowDraw ? 'draw' : 'type');
    setPaths([]);
    setCurrentPath('');
    setTypedText('');
    setBackdropArmed(false);
    const t = setTimeout(() => setBackdropArmed(true), 500);
    return () => clearTimeout(t);
  }, [visible, allowDraw]);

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
          if (path) setPaths((prev) => [...prev, path]);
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

  const handleSave = async () => {
    try {
      const captureOpts = { format: 'png' as const, quality: 1, result: 'tmpfile' as const };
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
  const canSave = mode === 'type' ? typedText.trim().length > 0 : paths.length > 0;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
      statusBarTranslucent
      hardwareAccelerated
    >
      <View style={[styles.root, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
        <Pressable
          style={StyleSheet.absoluteFillObject}
          onPress={() => {
            if (backdropArmed) handleClose();
          }}
          accessibilityLabel="Dismiss"
        />
        <View
          style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
          accessibilityViewIsModal
        >
          <View style={styles.header}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
                {sheetTitle}
              </Text>
              <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                {mode === 'draw' ? 'Draw with your finger' : 'Type your name'}
              </Text>
            </View>
            <TouchableOpacity onPress={handleClose} hitSlop={12} accessibilityLabel="Close">
              <Ionicons name="close" size={24} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {allowDraw ? (
            <View style={styles.tabs}>
              {(['draw', 'type'] as const).map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[
                    styles.tab,
                    mode === m && { borderBottomColor: colors.primary, borderBottomWidth: 2 },
                  ]}
                  onPress={() => {
                    if (m === 'draw') Keyboard.dismiss();
                    setMode(m);
                  }}
                >
                  <Text
                    style={{
                      color: mode === m ? colors.primary : colors.textSecondary,
                      fontWeight: mode === m ? '600' : '400',
                    }}
                  >
                    {m === 'draw' ? 'Draw' : 'Type'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}

          {mode === 'draw' && allowDraw ? (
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
                style={[styles.drawCaptureTarget, { width: drawPadSize.w, height: drawPadSize.h }]}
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
                // Do not autoFocus — user taps when ready so the dialog stays visible.
                returnKeyType="done"
                blurOnSubmit
                onSubmitEditing={() => {
                  if (canSave) void handleSave();
                }}
              />
              {typedText.trim() && fontsLoaded ? (
                <Text style={[styles.typePreviewHint, { color: colors.textSecondary }, cursiveFont]}>
                  Preview: {typedText}
                </Text>
              ) : null}
              {!fontsLoaded ? (
                <ActivityIndicator color={colors.primary} style={{ marginTop: 8 }} />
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

          <View style={[styles.actions, { borderTopColor: colors.border }]}>
            <TouchableOpacity onPress={handleClear} style={styles.btn}>
              <Text style={{ color: colors.textSecondary }}>Clear</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={handleClose} style={styles.btn}>
              <Text style={{ color: colors.textSecondary }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.saveBtn,
                { backgroundColor: colors.primary, opacity: canSave ? 1 : 0.45 },
              ]}
              disabled={!canSave}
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
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: 14,
    maxWidth: 520,
    width: '100%',
    alignSelf: 'center',
    zIndex: 2,
    elevation: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  title: { fontSize: 17, fontWeight: '700' },
  subtitle: { fontSize: 13, marginTop: 2 },
  tabs: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  tab: { marginRight: 20, paddingBottom: 8 },
  canvasFrame: {
    height: 200,
    marginHorizontal: 16,
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  drawPadPaper: { backgroundColor: '#ffffff' },
  canvasCapture: { flex: 1, backgroundColor: 'transparent' },
  drawCaptureTarget: {
    position: 'absolute',
    left: -4000,
    top: 0,
    backgroundColor: 'transparent',
  },
  typeArea: { paddingHorizontal: 16, gap: 8, minHeight: 120 },
  typeInput: {
    height: 56,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 28,
  },
  typePreviewHint: { fontSize: 16, paddingHorizontal: 4 },
  typeCaptureTarget: {
    position: 'absolute',
    width: 400,
    height: 120,
    left: -2000,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  cursiveCapture: { fontSize: 48, color: '#111', textAlign: 'center' },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    marginTop: 16,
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
