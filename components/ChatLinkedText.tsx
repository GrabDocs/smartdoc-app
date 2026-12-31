import React from 'react';
import { Linking, Text, type StyleProp, type TextStyle } from 'react-native';
import { useTheme } from '../contexts/ThemeContext';
import { chatLinkColor, splitChatLinks } from '../utils/chatMessageLinks';

type Props = {
  text: string;
  own?: boolean;
  style?: StyleProp<TextStyle>;
  onLongPress?: () => void;
  /** Links keep their look but ignore taps, e.g. while selecting messages. */
  linksDisabled?: boolean;
};

export default function ChatLinkedText({ text, own = false, style, onLongPress, linksDisabled = false }: Props) {
  const { isDark } = useTheme();
  const parts = splitChatLinks(text);
  const color = chatLinkColor(own, isDark);
  return (
    <Text style={style} onLongPress={onLongPress}>
      {parts.map((part, index) =>
        part.url ? (
          <Text
            key={`${part.url}-${index}`}
            style={{ textDecorationLine: 'underline', color }}
            onPress={
              linksDisabled
                ? undefined
                : () => {
                    Linking.openURL(part.url!).catch(() => {});
                  }
            }
            onLongPress={onLongPress}
            accessibilityRole={linksDisabled ? undefined : 'link'}
          >
            {part.text}
          </Text>
        ) : (
          <Text key={`text-${index}`}>{part.text}</Text>
        ),
      )}
    </Text>
  );
}
