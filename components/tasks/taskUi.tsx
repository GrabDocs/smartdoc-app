import React from 'react';
import { PrimaryButton as KitPrimaryButton, useScreenPalette } from '../ui/screenKit';

export {
  Card,
  DetailRow,
  EmptyState,
  Notice,
  SectionHeader,
  Segmented,
  Sheet as TaskSheet,
  SheetOption,
  TextAction,
  type ScreenPalette as TaskPalette,
} from '../ui/screenKit';

export const TASK_ACCENT = '#7C3AED';

const PURPLE = { fill: TASK_ACCENT, light: TASK_ACCENT, dark: '#A78BFA', tintLight: '#F3EEFE', tintDark: '#2E1F4D' };

export function useTaskPalette() {
  return useScreenPalette(PURPLE);
}

/** Primary button in the Tasks color. */
export function PrimaryButton(props: Omit<React.ComponentProps<typeof KitPrimaryButton>, 'palette'>) {
  const palette = useTaskPalette();
  return <KitPrimaryButton {...props} palette={palette} />;
}
