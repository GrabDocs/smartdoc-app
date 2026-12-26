import { MaterialCommunityIcons } from '@expo/vector-icons';
import React from 'react';

/** Person with a briefcase — Assistant / Assist. */
export function AssistantIcon({ size = 22, color = '#fff' }: { size?: number; color?: string }) {
  return <MaterialCommunityIcons name="briefcase-account" size={size} color={color} />;
}
