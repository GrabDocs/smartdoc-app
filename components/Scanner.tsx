import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import { CameraType, CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createScanPage, fitInside, MAX_SCAN_PAGES, SCAN_MODES, useScanSession } from '../utils/scanSession';

type Light = 'off' | 'auto' | 'on' | 'torch';
const LIGHTS: Light[] = ['off', 'auto', 'on', 'torch'];
const LIGHT_META: Record<Light, { icon: keyof typeof Ionicons.glyphMap; label: string }> = {
  off: { icon: 'flash-off-outline', label: 'Flash off' },
  auto: { icon: 'flash-outline', label: 'Flash auto' },
  on: { icon: 'flash', label: 'Flash on' },
  torch: { icon: 'flashlight', label: 'Torch on' },
};
const TIMERS = [0, 3, 5];
const ZOOMS = [0, 0.05, 0.1, 0.2];
const ACCENT = '#2563eb';

function haptic(kind: 'tap' | 'capture' = 'tap') {
  if (Platform.OS === 'web') return;
  const run = kind === 'capture' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium) : Haptics.selectionAsync();
  run.catch(() => {});
}

function ToolButton({
  icon,
  label,
  onPress,
  active,
  badge,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  active?: boolean;
  badge?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.tool, active && styles.toolActive, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={20} color={active ? '#0b0f17' : '#fff'} />
      {badge ? (
        <View style={styles.toolBadge}>
          <Text style={styles.toolBadgeText}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export default function ScannerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const { returnTo: returnToParam } = useLocalSearchParams<{ returnTo?: string | string[] }>();
  const returnTo = typeof returnToParam === 'string'
    ? returnToParam
    : Array.isArray(returnToParam)
      ? returnToParam[0]
      : undefined;

  const pages = useScanSession((s) => s.pages);
  const mode = useScanSession((s) => s.mode);
  const batch = useScanSession((s) => s.batch);
  const { reset, setMode, setBatch, addPages } = useScanSession.getState();

  const [facing, setFacing] = useState<CameraType>('back');
  const [permission, requestPermission] = useCameraPermissions();
  const [ready, setReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [light, setLight] = useState<Light>('off');
  const [grid, setGrid] = useState(false);
  const [timer, setTimer] = useState(0);
  const [countdown, setCountdown] = useState(0);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [toast, setToast] = useState<string | null>(null);
  const cameraRef = useRef<CameraView>(null);
  const busyRef = useRef(false);
  const shutterFlash = useRef(new Animated.Value(0)).current;
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const modeMeta = SCAN_MODES.find((m) => m.key === mode) ?? SCAN_MODES[0];
  const full = pages.length >= MAX_SCAN_PAGES;

  useEffect(() => {
    reset();
    return () => reset();
  }, [reset]);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain && permission.status === 'undetermined') {
      requestPermission();
    }
  }, [permission, requestPermission]);

  useEffect(() => {
    if (!focused) {
      setReady(false);
      setCountdown(0);
      busyRef.current = false;
      setIsCapturing(false);
    }
  }, [focused]);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const announce = (message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 1200);
  };

  const openReview = useCallback(() => {
    router.push({
      pathname: '/documents/process-scan',
      params: returnTo ? { returnTo } : {},
    });
  }, [router, returnTo]);

  const close = useCallback(() => {
    if (!useScanSession.getState().pages.length) {
      router.back();
      return;
    }
    Alert.alert('Discard scan?', 'The pages you captured will be lost.', [
      { text: 'Keep scanning', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => router.back() },
    ]);
  }, [router]);

  useEffect(() => {
    if (!focused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!useScanSession.getState().pages.length) return false;
      close();
      return true;
    });
    return () => sub.remove();
  }, [focused, close]);

  const capture = useCallback(async () => {
    if (!cameraRef.current || busyRef.current) return;
    const session = useScanSession.getState();
    if (session.pages.length >= MAX_SCAN_PAGES) {
      Alert.alert('Page limit reached', `You can scan up to ${MAX_SCAN_PAGES} pages at a time.`);
      return;
    }
    busyRef.current = true;
    setIsCapturing(true);
    haptic('capture');
    shutterFlash.setValue(0.85);
    Animated.timing(shutterFlash, { toValue: 0, duration: 260, useNativeDriver: true }).start();
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.9, base64: false });
      if (photo) {
        addPages([createScanPage(photo.uri, photo.width, photo.height, session.mode)]);
        if (!session.batch) openReview();
      }
    } catch (error) {
      console.error('Error taking picture:', error);
      Alert.alert('Error', 'Failed to capture image. Please try again.');
    } finally {
      busyRef.current = false;
      setIsCapturing(false);
    }
  }, [addPages, openReview, shutterFlash]);

  useEffect(() => {
    if (countdown <= 0) return;
    const t = setTimeout(() => {
      if (countdown === 1) {
        setCountdown(0);
        void capture();
      } else {
        haptic();
        setCountdown(countdown - 1);
      }
    }, 1000);
    return () => clearTimeout(t);
  }, [countdown, capture]);

  const onShutter = () => {
    if (countdown > 0) {
      setCountdown(0);
      return;
    }
    if (timer > 0) {
      haptic();
      setCountdown(timer);
      return;
    }
    void capture();
  };

  const pickFromGallery = async () => {
    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        Alert.alert('Permission Required', 'Please grant access to your photo library');
        return;
      }
      const remaining = MAX_SCAN_PAGES - useScanSession.getState().pages.length;
      if (remaining <= 0) {
        Alert.alert('Page limit reached', `You can scan up to ${MAX_SCAN_PAGES} pages at a time.`);
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        orderedSelection: true,
        quality: 1,
      });
      if (!result.canceled && result.assets.length) {
        const current = useScanSession.getState().mode;
        addPages(result.assets.map((a) => createScanPage(a.uri, a.width, a.height, current)));
        openReview();
      }
    } catch (error) {
      console.error('Error picking image:', error);
      Alert.alert('Error', 'Failed to select image. Please try again.');
    }
  };

  if (!permission) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={[styles.container, styles.permission, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <StatusBar style="light" />
        <View style={styles.permissionIcon}>
          <Ionicons name="scan-outline" size={40} color="#93c5fd" />
        </View>
        <Text style={styles.permissionTitle}>
          {permission.canAskAgain ? 'Scan with your camera' : 'Camera access is off'}
        </Text>
        <Text style={styles.permissionMessage}>
          {permission.canAskAgain
            ? 'Allow camera access to capture documents, receipts, and ID cards.'
            : 'Turn on camera access in Settings to scan documents, or import from your photos.'}
        </Text>
        <Pressable
          style={styles.primaryButton}
          onPress={() => (permission.canAskAgain ? requestPermission() : Linking.openSettings())}
        >
          <Text style={styles.primaryButtonText}>{permission.canAskAgain ? 'Allow camera' : 'Open Settings'}</Text>
        </Pressable>
        <Pressable style={styles.secondaryButton} onPress={pickFromGallery}>
          <Ionicons name="images-outline" size={18} color="#fff" />
          <Text style={styles.secondaryButtonText}>Import from photos</Text>
        </Pressable>
        <Pressable style={styles.linkButton} onPress={() => router.back()}>
          <Text style={styles.linkText}>Not now</Text>
        </Pressable>
      </View>
    );
  }

  const frame = modeMeta.ratio
    ? fitInside(modeMeta.ratio, 1, stage.width * (mode === 'id' ? 0.86 : 0.82), stage.height - 130)
    : { width: 0, height: 0 };
  const frameLeft = (stage.width - frame.width) / 2;
  const frameTop = (stage.height - frame.height) / 2;
  const lastPage = pages[pages.length - 1];
  const lightMeta = LIGHT_META[light];

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <ToolButton icon="close" label="Close scanner" onPress={close} />
        <View style={styles.topTools}>
          {facing === 'back' ? (
            <ToolButton
              icon={lightMeta.icon}
              label={lightMeta.label}
              active={light !== 'off'}
              badge={light === 'auto' ? 'A' : undefined}
              onPress={() => {
                const next = LIGHTS[(LIGHTS.indexOf(light) + 1) % LIGHTS.length];
                setLight(next);
                haptic();
                announce(LIGHT_META[next].label);
              }}
            />
          ) : null}
          <ToolButton
            icon="grid-outline"
            label="Toggle grid"
            active={grid}
            onPress={() => {
              setGrid((g) => !g);
              haptic();
              announce(grid ? 'Grid off' : 'Grid on');
            }}
          />
          <ToolButton
            icon="timer-outline"
            label={timer ? `Timer ${timer} seconds` : 'Timer off'}
            active={timer > 0}
            badge={timer ? `${timer}s` : undefined}
            onPress={() => {
              const next = TIMERS[(TIMERS.indexOf(timer) + 1) % TIMERS.length];
              setTimer(next);
              setCountdown(0);
              haptic();
              announce(next ? `Timer ${next}s` : 'Timer off');
            }}
          />
          <ToolButton
            icon="camera-reverse-outline"
            label="Switch camera"
            onPress={() => {
              setFacing((f) => (f === 'back' ? 'front' : 'back'));
              setLight('off');
              setZoomIndex(0);
              haptic();
            }}
          />
        </View>
      </View>

      <View
        style={styles.stage}
        onLayout={(e) => setStage({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      >
        {focused ? (
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing={facing}
            flash={light === 'torch' ? 'off' : light}
            enableTorch={light === 'torch'}
            zoom={ZOOMS[zoomIndex]}
            animateShutter={false}
            onCameraReady={() => {
              setReady(true);
              setCameraError(null);
            }}
            onMountError={(e) => setCameraError(e.message || 'Camera unavailable')}
          />
        ) : null}

        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {grid ? (
            <>
              <View style={[styles.gridV, { left: '33.3%' }]} />
              <View style={[styles.gridV, { left: '66.6%' }]} />
              <View style={[styles.gridH, { top: '33.3%' }]} />
              <View style={[styles.gridH, { top: '66.6%' }]} />
            </>
          ) : null}

          {frame.width > 0 ? (
            <>
              <View style={[styles.shade, { left: 0, right: 0, top: 0, height: frameTop }]} />
              <View style={[styles.shade, { left: 0, right: 0, top: frameTop + frame.height, bottom: 0 }]} />
              <View style={[styles.shade, { left: 0, top: frameTop, width: frameLeft, height: frame.height }]} />
              <View style={[styles.shade, { left: frameLeft + frame.width, right: 0, top: frameTop, height: frame.height }]} />
              <View style={[styles.frame, { left: frameLeft, top: frameTop, width: frame.width, height: frame.height }]}>
                <View style={[styles.corner, styles.cornerTL]} />
                <View style={[styles.corner, styles.cornerTR]} />
                <View style={[styles.corner, styles.cornerBL]} />
                <View style={[styles.corner, styles.cornerBR]} />
              </View>
            </>
          ) : null}

          <View style={styles.hintWrap}>
            <View style={styles.hint}>
              <Text style={styles.hintText}>
                {cameraError
                  ? 'Camera unavailable. Import from photos instead.'
                  : toast ?? (full ? 'Page limit reached' : modeMeta.hint)}
              </Text>
            </View>
          </View>

          {countdown > 0 ? (
            <View style={styles.countdownWrap}>
              <Text style={styles.countdown}>{countdown}</Text>
            </View>
          ) : null}
          <Animated.View style={[StyleSheet.absoluteFill, styles.shutterFlash, { opacity: shutterFlash }]} />
        </View>

        {!ready && !cameraError ? (
          <View pointerEvents="none" style={styles.countdownWrap}>
            <ActivityIndicator color="#fff" />
          </View>
        ) : null}

        <View style={styles.zoomWrap}>
          <Pressable
            onPress={() => setZoomIndex((z) => Math.max(0, z - 1))}
            disabled={zoomIndex === 0}
            accessibilityRole="button"
            accessibilityLabel="Zoom out"
            style={[styles.zoomChip, zoomIndex === 0 && styles.disabled]}
          >
            <Ionicons name="remove" size={18} color="#fff" />
          </Pressable>
          <View style={styles.zoomDots}>
            {ZOOMS.map((z, i) => (
              <View key={z} style={[styles.zoomDot, i <= zoomIndex && styles.zoomDotActive]} />
            ))}
          </View>
          <Pressable
            onPress={() => setZoomIndex((z) => Math.min(ZOOMS.length - 1, z + 1))}
            disabled={zoomIndex === ZOOMS.length - 1}
            accessibilityRole="button"
            accessibilityLabel="Zoom in"
            style={[styles.zoomChip, zoomIndex === ZOOMS.length - 1 && styles.disabled]}
          >
            <Ionicons name="add" size={18} color="#fff" />
          </Pressable>
        </View>
      </View>

      <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.modes}>
          {SCAN_MODES.map((m) => {
            const active = m.key === mode;
            return (
              <Pressable
                key={m.key}
                onPress={() => {
                  setMode(m.key);
                  haptic();
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.mode, active && styles.modeActive]}
              >
                <Text style={[styles.modeText, active && styles.modeTextActive]}>{m.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.controls}>
          <View style={styles.side}>
            <Pressable
              style={({ pressed }) => [styles.sideButton, pressed && styles.pressed]}
              onPress={pickFromGallery}
              accessibilityRole="button"
              accessibilityLabel="Import from photos"
            >
              <Ionicons name="images-outline" size={22} color="#fff" />
            </Pressable>
            <Text style={styles.sideLabel}>Photos</Text>
          </View>

          <Pressable
            onPress={onShutter}
            disabled={!ready || isCapturing || full}
            accessibilityRole="button"
            accessibilityLabel={countdown ? 'Cancel timer' : 'Capture page'}
            style={({ pressed }) => [styles.shutter, (!ready || full) && styles.disabled, pressed && { transform: [{ scale: 0.94 }] }]}
          >
            <View style={[styles.shutterInner, countdown > 0 && styles.shutterCancel]}>
              {isCapturing ? <ActivityIndicator color={ACCENT} /> : countdown > 0 ? <Ionicons name="close" size={26} color="#0b0f17" /> : null}
            </View>
          </Pressable>

          <View style={styles.side}>
            {lastPage ? (
              <Pressable
                onPress={openReview}
                accessibilityRole="button"
                accessibilityLabel={`Review ${pages.length} pages`}
                style={({ pressed }) => [styles.thumb, pressed && styles.pressed]}
              >
                <ExpoImage source={{ uri: lastPage.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
                <View style={styles.thumbCount}>
                  <Text style={styles.thumbCountText}>{pages.length}</Text>
                </View>
              </Pressable>
            ) : (
              <Pressable
                style={({ pressed }) => [styles.sideButton, batch && styles.sideButtonActive, pressed && styles.pressed]}
                onPress={() => {
                  setBatch(!batch);
                  haptic();
                  announce(batch ? 'Single page' : 'Multi-page scan');
                }}
                accessibilityRole="switch"
                accessibilityState={{ checked: batch }}
                accessibilityLabel="Multi-page scan"
              >
                <Ionicons name={batch ? 'copy' : 'copy-outline'} size={22} color="#fff" />
              </Pressable>
            )}
            <Text style={[styles.sideLabel, lastPage && styles.sideLabelAccent]}>
              {lastPage ? 'Review' : batch ? 'Multi-page' : 'Single'}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const CORNER = 28;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#05070b' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.4 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  topTools: { flexDirection: 'row', gap: 10 },
  tool: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  toolActive: { backgroundColor: '#fbbf24' },
  toolBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 3,
    backgroundColor: '#0b0f17',
    borderWidth: 1,
    borderColor: '#fbbf24',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolBadgeText: { color: '#fbbf24', fontSize: 9, fontWeight: '800' },
  stage: { flex: 1, overflow: 'hidden', borderRadius: 24, marginHorizontal: 8, backgroundColor: '#0b0f17' },
  shade: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.42)' },
  frame: { position: 'absolute', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.35)', borderRadius: 14 },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: '#fff' },
  cornerTL: { top: -2, left: -2, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 14 },
  cornerTR: { top: -2, right: -2, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 14 },
  cornerBL: { bottom: -2, left: -2, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 14 },
  cornerBR: { bottom: -2, right: -2, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 14 },
  gridV: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.45)' },
  gridH: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.45)' },
  hintWrap: { position: 'absolute', top: 14, left: 0, right: 0, alignItems: 'center' },
  hint: { backgroundColor: 'rgba(5,7,11,0.65)', paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 },
  hintText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  countdownWrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  countdown: { color: '#fff', fontSize: 96, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 12 },
  shutterFlash: { backgroundColor: '#fff' },
  zoomWrap: {
    position: 'absolute',
    bottom: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    padding: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(5,7,11,0.6)',
  },
  zoomChip: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  zoomDots: { flexDirection: 'row', gap: 4 },
  zoomDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.25)' },
  zoomDotActive: { backgroundColor: '#fbbf24' },
  bottom: { paddingTop: 12 },
  modes: { flexGrow: 1, justifyContent: 'center', gap: 6, paddingHorizontal: 16 },
  mode: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 },
  modeActive: { backgroundColor: 'rgba(37,99,235,0.25)' },
  modeText: { color: 'rgba(255,255,255,0.6)', fontSize: 13, fontWeight: '600' },
  modeTextActive: { color: '#93c5fd' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 32, paddingTop: 14 },
  side: { width: 72, alignItems: 'center', gap: 6 },
  sideButton: {
    width: 50,
    height: 50,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  sideButtonActive: { backgroundColor: ACCENT },
  sideLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 11, fontWeight: '600' },
  sideLabelAccent: { color: '#93c5fd' },
  thumb: { width: 50, height: 50, borderRadius: 12, overflow: 'hidden', borderWidth: 2, borderColor: '#fff' },
  thumbCount: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 4,
    backgroundColor: ACCENT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbCountText: { color: '#fff', fontSize: 11, fontWeight: '800' },
  shutter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 4,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: { width: 62, height: 62, borderRadius: 31, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterCancel: { backgroundColor: '#fbbf24' },
  permission: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  permissionIcon: {
    width: 88,
    height: 88,
    borderRadius: 28,
    backgroundColor: 'rgba(37,99,235,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  permissionTitle: { color: '#fff', fontSize: 22, fontWeight: '700', textAlign: 'center' },
  permissionMessage: { color: 'rgba(255,255,255,0.65)', fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 10, marginBottom: 28 },
  primaryButton: { alignSelf: 'stretch', backgroundColor: ACCENT, borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  secondaryButton: {
    alignSelf: 'stretch',
    marginTop: 12,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 14,
    paddingVertical: 14,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  secondaryButtonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  linkButton: { marginTop: 12, padding: 12 },
  linkText: { color: 'rgba(255,255,255,0.6)', fontSize: 15 },
});
