import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

export function countTextMatches(text: string, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q || !text) return 0;
  const lower = text.toLowerCase();
  let count = 0;
  let from = 0;
  let idx = lower.indexOf(q, from);
  while (idx >= 0) {
    count += 1;
    from = idx + Math.max(q.length, 1);
    idx = lower.indexOf(q, from);
  }
  return count;
}

export function collectMatchIndexes(text: string, query: string): number[] {
  const q = query.trim().toLowerCase();
  if (!q || !text) return [];
  const lower = text.toLowerCase();
  const indexes: number[] = [];
  let from = 0;
  let idx = lower.indexOf(q, from);
  while (idx >= 0) {
    indexes.push(idx);
    from = idx + Math.max(q.length, 1);
    idx = lower.indexOf(q, from);
  }
  return indexes;
}

/** Render plain text with yellow highlight spans for `query`. */
export function HighlightedPlainText({
  text,
  query,
  activeIndex = 0,
  style,
  activeStyle,
  markStyle,
}: {
  text: string;
  query: string;
  activeIndex?: number;
  style?: object;
  activeStyle?: object;
  markStyle?: object;
}) {
  const q = query.trim();
  const parts = useMemo(() => {
    if (!q) return null;
    const lower = text.toLowerCase();
    const needle = q.toLowerCase();
    const nodes: Array<{ text: string; match?: boolean; matchIndex?: number }> = [];
    let cursor = 0;
    let idx = lower.indexOf(needle);
    let matchIndex = 0;
    while (idx >= 0) {
      if (idx > cursor) nodes.push({ text: text.slice(cursor, idx) });
      nodes.push({ text: text.slice(idx, idx + q.length), match: true, matchIndex });
      matchIndex += 1;
      cursor = idx + q.length;
      idx = lower.indexOf(needle, cursor);
    }
    if (cursor < text.length) nodes.push({ text: text.slice(cursor) });
    return nodes;
  }, [text, q]);

  if (!parts) {
    return <Text style={style}>{text}</Text>;
  }

  return (
    <Text style={style}>
      {parts.map((part, i) =>
        part.match ? (
          <Text
            key={`m-${i}`}
            style={[
              markStyle || { backgroundColor: '#fef08a' },
              part.matchIndex === activeIndex
                ? activeStyle || { backgroundColor: '#fbbf24' }
                : null,
            ]}
          >
            {part.text}
          </Text>
        ) : (
          <Text key={`t-${i}`}>{part.text}</Text>
        ),
      )}
    </Text>
  );
}

type TextFindBarProps = {
  query: string;
  onQueryChange: (query: string) => void;
  matchCount: number;
  activeIndex: number;
  onStep: (direction: 1 | -1) => void;
  onClear?: () => void;
  placeholder?: string;
  colors: {
    text: string;
    textSecondary: string;
    border: string;
    background: string;
    card?: string;
    primary?: string;
  };
  autoFocus?: boolean;
};

export default function TextFindBar({
  query,
  onQueryChange,
  matchCount,
  activeIndex,
  onStep,
  onClear,
  placeholder = 'Find in text',
  colors,
  autoFocus,
}: TextFindBarProps) {
  const inputRef = useRef<TextInput>(null);
  const [local, setLocal] = useState(query);

  useEffect(() => {
    setLocal(query);
  }, [query]);

  useEffect(() => {
    if (!autoFocus) return;
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [autoFocus]);

  const status = local.trim()
    ? matchCount > 0
      ? `${Math.min(activeIndex + 1, matchCount)} of ${matchCount}`
      : 'No matches'
    : '';

  return (
    <View
      style={[
        styles.container,
        { borderBottomColor: colors.border, backgroundColor: colors.card || colors.background },
      ]}
    >
      <TextInput
        ref={inputRef}
        value={local}
        onChangeText={(value) => {
          setLocal(value);
          onQueryChange(value);
        }}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        style={[
          styles.input,
          { color: colors.text, borderColor: colors.border, backgroundColor: colors.background },
        ]}
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={() => onStep(1)}
        blurOnSubmit={false}
        accessibilityLabel={placeholder}
      />
      <Text style={[styles.status, { color: colors.textSecondary }]}>{status}</Text>
      <TouchableOpacity
        style={styles.iconBtn}
        onPress={() => onStep(-1)}
        disabled={matchCount === 0}
        accessibilityLabel="Previous match"
      >
        <Ionicons
          name="chevron-up"
          size={22}
          color={matchCount > 0 ? colors.text : colors.textSecondary}
        />
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.iconBtn}
        onPress={() => onStep(1)}
        disabled={matchCount === 0}
        accessibilityLabel="Next match"
      >
        <Ionicons
          name="chevron-down"
          size={22}
          color={matchCount > 0 ? colors.text : colors.textSecondary}
        />
      </TouchableOpacity>
      {local ? (
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={() => {
            setLocal('');
            onQueryChange('');
            onClear?.();
          }}
          accessibilityLabel="Clear find"
        >
          <Ionicons name="close" size={22} color={colors.text} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 14,
    minWidth: 0,
  },
  status: {
    fontSize: 12,
    minWidth: 64,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  iconBtn: {
    padding: 4,
  },
});
