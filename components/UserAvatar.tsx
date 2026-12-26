import React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  avatarColorFor,
  avatarInitials,
  type AvatarPerson,
} from '../utils/userAvatar';

type UserAvatarProps = {
  person?: AvatarPerson | string | null;
  name?: string | null;
  size?: number;
  style?: StyleProp<ViewStyle>;
};

export default function UserAvatar({
  person,
  name,
  size = 40,
  style,
}: UserAvatarProps) {
  const source = person ?? name ?? null;
  const initials = avatarInitials(source);
  const backgroundColor = avatarColorFor(source);
  const fontSize = Math.max(11, Math.round(size * 0.38));

  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Text style={{ color: '#fff', fontWeight: '700', fontSize, lineHeight: fontSize + 2 }}>
        {initials}
      </Text>
    </View>
  );
}
