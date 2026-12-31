import React, { useMemo } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;

function clamp(value: number, limit: number): number {
  'worklet';
  return Math.max(-limit, Math.min(limit, value));
}

/** Image that fills its container, with pinch and double-tap zoom. */
export default function ZoomableImage({
  uri,
  label,
  style,
  onError,
}: {
  uri: string;
  label?: string;
  style?: StyleProp<ViewStyle>;
  onError?: () => void;
}) {
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const startFocalX = useSharedValue(0);
  const startFocalY = useSharedValue(0);

  const gesture = useMemo(() => {
    const limitX = (s: number) => {
      'worklet';
      return (width.value * (s - 1)) / 2;
    };
    const limitY = (s: number) => {
      'worklet';
      return (height.value * (s - 1)) / 2;
    };
    const settle = (s: number, nextX: number, nextY: number) => {
      'worklet';
      scale.value = withTiming(s, { duration: 180 });
      x.value = withTiming(clamp(nextX, limitX(s)), { duration: 180 });
      y.value = withTiming(clamp(nextY, limitY(s)), { duration: 180 });
    };

    const pinch = Gesture.Pinch()
      .onStart((e) => {
        startScale.value = scale.value;
        startX.value = x.value;
        startY.value = y.value;
        startFocalX.value = e.focalX - width.value / 2;
        startFocalY.value = e.focalY - height.value / 2;
      })
      .onUpdate((e) => {
        const next = Math.max(1, Math.min(MAX_SCALE, startScale.value * e.scale));
        const ratio = next / startScale.value;
        scale.value = next;
        // Keep the point under the fingers in place.
        x.value = clamp(e.focalX - width.value / 2 - (startFocalX.value - startX.value) * ratio, limitX(next));
        y.value = clamp(e.focalY - height.value / 2 - (startFocalY.value - startY.value) * ratio, limitY(next));
      })
      .onEnd(() => {
        if (scale.value < 1.05) settle(1, 0, 0);
      });

    const pan = Gesture.Pan()
      .maxPointers(1)
      .onChange((e) => {
        if (scale.value <= 1) return;
        x.value = clamp(x.value + e.changeX, limitX(scale.value));
        y.value = clamp(y.value + e.changeY, limitY(scale.value));
      });

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .onEnd((e, success) => {
        if (!success) return;
        if (scale.value > 1.05) {
          settle(1, 0, 0);
          return;
        }
        const grow = 1 - DOUBLE_TAP_SCALE;
        settle(DOUBLE_TAP_SCALE, (e.x - width.value / 2) * grow, (e.y - height.value / 2) * grow);
      });

    return Gesture.Simultaneous(pinch, pan, doubleTap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const animated = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  return (
    <GestureHandlerRootView style={[styles.root, style]}>
      <GestureDetector gesture={gesture}>
        <View
          style={styles.fill}
          collapsable={false}
          onLayout={(e) => {
            width.value = e.nativeEvent.layout.width;
            height.value = e.nativeEvent.layout.height;
          }}
        >
          <Animated.View style={[styles.fill, animated]}>
            <Image
              source={{ uri }}
              style={styles.fill}
              resizeMode="contain"
              accessibilityLabel={label}
              onError={onError}
            />
          </Animated.View>
        </View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { overflow: 'hidden' },
  fill: { ...StyleSheet.absoluteFillObject },
});
