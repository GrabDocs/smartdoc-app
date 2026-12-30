import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { Calendar } from 'react-native-calendars';
import { toYMDLocal } from '../../../utils/calendarRange';

type MarkedDates = Record<
  string,
  { dots?: { color: string }[]; marked?: boolean; selected?: boolean; selectedColor?: string }
>;

type ThemeColors = {
  background: string;
  surface: string;
  text: string;
  textSecondary: string;
  border: string;
};

type CalendarTheme = {
  backgroundColor: string;
  calendarBackground: string;
  textSectionTitleColor: string;
  monthTextColor: string;
  dayTextColor: string;
  textDisabledColor: string;
  selectedDayBackgroundColor: string;
  selectedDayTextColor: string;
  todayTextColor: string;
  dotColor: string;
  arrowColor: string;
  indicatorColor: string;
};

type Props = {
  cursor: Date;
  markedDates: MarkedDates;
  theme: CalendarTheme;
  colors: ThemeColors;
  onDayPress: (day: Date) => void;
  onMonthSettled: (monthStart: Date) => void;
  onDismissOverlays?: () => void;
};

const SPRING = { damping: 24, stiffness: 280, mass: 0.85, overshootClamping: true };
const DISTANCE_RATIO = 0.2;
const VELOCITY_THRESHOLD = 520;

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function addMonths(d: Date, delta: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + delta, 1);
}

function sameMonth(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

export function MonthSwipeCalendar({
  cursor,
  markedDates,
  theme,
  colors,
  onDayPress,
  onMonthSettled,
  onDismissOverlays,
}: Props) {
  const [pageMonth, setPageMonth] = useState(() => startOfMonth(cursor));
  const [width, setWidth] = useState(0);
  const pageMonthRef = useRef(pageMonth);
  pageMonthRef.current = pageMonth;
  const widthRef = useRef(width);
  widthRef.current = width;
  const animatingRef = useRef(false);

  const translateX = useSharedValue(0);
  const dragStartX = useSharedValue(0);
  const widthSV = useSharedValue(0);
  const locked = useSharedValue(false);

  const months = useMemo(
    () => [addMonths(pageMonth, -1), pageMonth, addMonths(pageMonth, 1)],
    [pageMonth]
  );

  const settleToCenter = useCallback(() => {
    const w = widthRef.current;
    if (w > 0) translateX.value = -w;
    locked.value = false;
    animatingRef.current = false;
  }, [locked, translateX]);

  useLayoutEffect(() => {
    settleToCenter();
  }, [pageMonth, width, settleToCenter]);

  useEffect(() => {
    const incoming = startOfMonth(cursor);
    if (!sameMonth(incoming, pageMonthRef.current)) {
      setPageMonth(incoming);
    }
  }, [cursor]);

  const commitMonth = useCallback(
    (delta: number) => {
      if (delta === 0) {
        settleToCenter();
        return;
      }
      const next = addMonths(pageMonthRef.current, delta);
      setPageMonth(next);
      onMonthSettled(next);
    },
    [onMonthSettled, settleToCenter]
  );

  const markAnimating = useCallback(() => {
    animatingRef.current = true;
  }, []);

  const animateBy = useCallback(
    (delta: number) => {
      const w = widthRef.current;
      if (w <= 0 || animatingRef.current || delta === 0) return;
      animatingRef.current = true;
      locked.value = true;
      onDismissOverlays?.();
      translateX.value = withSpring(-w + -delta * w, SPRING, (finished) => {
        runOnJS(commitMonth)(finished === false ? 0 : delta);
      });
    },
    [commitMonth, locked, onDismissOverlays, translateX]
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .maxPointers(1)
        .activeOffsetX([-12, 12])
        .failOffsetY([-10, 10])
        .onBegin(() => {
          'worklet';
          dragStartX.value = translateX.value;
        })
        .onUpdate((e) => {
          'worklet';
          if (locked.value) return;
          const w = widthSV.value;
          if (w <= 0) return;
          const next = dragStartX.value + e.translationX;
          translateX.value = Math.min(0, Math.max(-2 * w, next));
        })
        .onEnd((e) => {
          'worklet';
          if (locked.value) return;
          const w = widthSV.value;
          if (w <= 0) return;
          const dx = e.translationX;
          const vx = e.velocityX;
          let delta = 0;
          if (dx <= -w * DISTANCE_RATIO || vx <= -VELOCITY_THRESHOLD) delta = 1;
          else if (dx >= w * DISTANCE_RATIO || vx >= VELOCITY_THRESHOLD) delta = -1;
          locked.value = true;
          runOnJS(markAnimating)();
          translateX.value = withSpring(-w + -delta * w, { ...SPRING, velocity: vx }, (finished) => {
            runOnJS(commitMonth)(finished === false ? 0 : delta);
          });
        })
        .onFinalize((_e, success) => {
          'worklet';
          if (success || locked.value) return;
          const w = widthSV.value;
          if (w <= 0) return;
          translateX.value = withSpring(-w, SPRING);
        }),
    [commitMonth, dragStartX, locked, markAnimating, translateX, widthSV]
  );

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const renderMonth = (month: Date, interactive: boolean) => {
    const ymd = toYMDLocal(month);
    return (
      <View
        key={ymd}
        style={{ width: width || undefined, backgroundColor: colors.surface }}
        pointerEvents={interactive ? 'auto' : 'none'}
      >
        <Calendar
          current={ymd}
          initialDate={ymd}
          markedDates={markedDates}
          markingType="multi-dot"
          theme={theme}
          disableMonthChange
          onDayPress={(day) => {
            onDayPress(new Date(day.year, day.month - 1, day.day));
          }}
          onPressArrowLeft={() => animateBy(-1)}
          onPressArrowRight={() => animateBy(1)}
        />
      </View>
    );
  };

  return (
    <View
      style={styles.clip}
      onLayout={(e) => {
        const next = Math.round(e.nativeEvent.layout.width);
        if (next > 0 && next !== widthRef.current) {
          widthSV.value = next;
          translateX.value = -next;
          setWidth(next);
        }
      }}
    >
      {width <= 0 ? (
        renderMonth(pageMonth, true)
      ) : (
        <GestureDetector gesture={pan}>
          <Animated.View collapsable={false} style={[styles.row, { width: width * 3 }, rowStyle]}>
            {months.map((month, index) => renderMonth(month, index === 1))}
          </Animated.View>
        </GestureDetector>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  row: { flexDirection: 'row' },
});
