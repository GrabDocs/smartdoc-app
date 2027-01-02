import React, {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Platform,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import {
  CHAT_COMPOSER_FONT_SIZE,
  CHAT_COMPOSER_LINE_HEIGHT,
  CHAT_COMPOSER_MAX_HEIGHT,
  CHAT_COMPOSER_MIN_HEIGHT,
  CHAT_COMPOSER_V_PAD,
  clampComposerHeight,
  composerMeasureSource,
  composerShouldScroll,
} from '../utils/chatComposerMetrics';

const ANDROID_TEXT_INPUT_PROPS =
  Platform.OS === 'android' ? { underlineColorAndroid: 'transparent' as const } : {};

const INPUT_PAD = {
  paddingHorizontal: 2,
  paddingTop: CHAT_COMPOSER_V_PAD,
  paddingBottom: CHAT_COMPOSER_V_PAD,
};

export type ChatComposerInputProps = Omit<
  TextInputProps,
  'multiline' | 'scrollEnabled' | 'style' | 'onContentSizeChange'
> & {
  shellStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  onComposerHeightChange?: (height: number) => void;
};

/**
 * Multiline chat composer that grows with wrapped text (not just explicit newlines).
 * Uses a hidden Text mirror for reliable height on Android where onContentSizeChange
 * alone often misses word-wrap.
 */
const ChatComposerInput = forwardRef<TextInput, ChatComposerInputProps>(
  function ChatComposerInput(
    {
      value = '',
      placeholder,
      placeholderTextColor,
      shellStyle,
      inputStyle,
      onComposerHeightChange,
      onChangeText,
      ...rest
    },
    ref
  ) {
    const innerRef = useRef<TextInput>(null);
    const [inputHeight, setInputHeight] = useState(CHAT_COMPOSER_MIN_HEIGHT);
    const [measureWidth, setMeasureWidth] = useState(0);

    useImperativeHandle(ref, () => innerRef.current as TextInput);

    const applyHeight = useCallback(
      (raw: number) => {
        const next = clampComposerHeight(raw);
        setInputHeight((prev) => {
          if (prev !== next) {
            onComposerHeightChange?.(next);
          }
          return next;
        });
      },
      [onComposerHeightChange]
    );

    const text = String(value);
    const measureText = composerMeasureSource(text, placeholder);
    const showPlaceholderOverlay = text.length === 0 && !!placeholder;
    const clampedHeight = clampComposerHeight(inputHeight);
    const scrollAtMax = composerShouldScroll(clampedHeight);

    const sharedTextStyle = {
      fontSize: CHAT_COMPOSER_FONT_SIZE,
      lineHeight: CHAT_COMPOSER_LINE_HEIGHT,
      ...INPUT_PAD,
    };

    return (
      <View style={shellStyle}>
        <View
          style={{ width: '100%' }}
          onLayout={(event) => {
            const width = event.nativeEvent.layout.width;
            if (width > 0 && Math.abs(width - measureWidth) > 1) {
              setMeasureWidth(width);
            }
          }}
        >
          {measureWidth > 0 ? (
            <Text
              pointerEvents="none"
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              style={[
                inputStyle,
                sharedTextStyle,
                {
                  position: 'absolute',
                  opacity: 0,
                  width: measureWidth,
                },
              ]}
              onLayout={(event) => {
                applyHeight(event.nativeEvent.layout.height);
              }}
            >
              {measureText}
            </Text>
          ) : null}
          <TextInput
            {...ANDROID_TEXT_INPUT_PROPS}
            {...rest}
            placeholder={showPlaceholderOverlay ? '' : placeholder}
            placeholderTextColor={placeholderTextColor}
            accessibilityLabel={text.length === 0 && placeholder ? String(placeholder) : rest.accessibilityLabel}
            ref={innerRef}
            value={value}
            multiline
            blurOnSubmit={false}
            scrollEnabled={scrollAtMax}
            onChangeText={onChangeText}
            style={[
              inputStyle,
              sharedTextStyle,
              {
                width: '100%',
                height: clampedHeight,
                maxHeight: CHAT_COMPOSER_MAX_HEIGHT,
              },
            ]}
          />
          {showPlaceholderOverlay ? (
            <Text
              pointerEvents="none"
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              style={[
                inputStyle,
                sharedTextStyle,
                {
                  position: 'absolute',
                  width: measureWidth > 0 ? measureWidth : '100%',
                  color: placeholderTextColor ?? '#999',
                },
              ]}
            >
              {placeholder}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }
);

export default ChatComposerInput;

export { CHAT_COMPOSER_FONT_SIZE, CHAT_COMPOSER_LINE_HEIGHT };
