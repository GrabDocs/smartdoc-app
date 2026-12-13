import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useTabletLayout } from '../hooks/useTabletLayout';
import { TABLET_CONTENT_MAX_WIDTH } from '../utils/tabletLayout';

type Props = {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Cap content width on tablet. Pass null to use the full content pane. */
  maxWidth?: number | null;
};

/**
 * On phone: pass-through flex container.
 * On tablet: centers children with a readable max width so phone layouts
 * don't stretch edge-to-edge across the iPad canvas.
 */
export default function TabletContentFrame({
  children,
  style,
  maxWidth = TABLET_CONTENT_MAX_WIDTH,
}: Props) {
  const { isTablet } = useTabletLayout();

  if (!isTablet || maxWidth == null) {
    return <View style={[styles.fill, style]}>{children}</View>;
  }

  return (
    <View style={[styles.outer, style]}>
      <View style={[styles.inner, { maxWidth }]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  outer: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
  },
  inner: {
    flex: 1,
    width: '100%',
  },
});
