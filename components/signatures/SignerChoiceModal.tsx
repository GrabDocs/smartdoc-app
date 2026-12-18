import React, { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import { textFieldDisplayValue } from '../../utils/signatureRuntime';

interface Props {
  visible: boolean;
  fieldLabel?: string;
  options: readonly string[];
  multi?: boolean;
  value: unknown;
  onClose: () => void;
  onSave: (value: string | string[]) => void;
}

function selectedSet(value: unknown, multi: boolean): Set<string> {
  if (multi) {
    if (Array.isArray(value)) {
      return new Set(value.map(String).filter(Boolean));
    }
    const text = textFieldDisplayValue(value);
    return new Set(
      text
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean),
    );
  }
  const text = textFieldDisplayValue(value).trim();
  return text ? new Set([text]) : new Set();
}

export default function SignerChoiceModal({
  visible,
  fieldLabel,
  options,
  multi = false,
  value,
  onClose,
  onSave,
}: Props) {
  const colors = useThemeColors();
  const [selected, setSelected] = useState<Set<string>>(() => selectedSet(value, multi));
  const [customText, setCustomText] = useState('');

  useEffect(() => {
    if (!visible) return;
    setSelected(selectedSet(value, multi));
    setCustomText(options.length === 0 ? textFieldDisplayValue(value) : '');
  }, [visible, value, multi, options.length]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        backdrop: {
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          justifyContent: 'flex-end',
        },
        sheet: {
          maxHeight: '70%',
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          backgroundColor: colors.card,
          paddingBottom: 24,
        },
        header: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 16,
          paddingVertical: 14,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        title: {
          flex: 1,
          fontSize: 16,
          fontWeight: '600',
          color: colors.text,
          marginHorizontal: 12,
          textAlign: 'center',
        },
        action: { fontSize: 16, color: colors.textSecondary },
        done: { fontSize: 16, fontWeight: '600', color: colors.tint },
        row: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 16,
          paddingVertical: 14,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
          gap: 12,
        },
        rowText: { flex: 1, fontSize: 15, color: colors.text },
        check: {
          width: 22,
          height: 22,
          borderRadius: multi ? 4 : 11,
          borderWidth: 2,
          borderColor: colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
        },
        checkOn: { backgroundColor: colors.primary },
        checkMark: { color: '#fff', fontSize: 12, fontWeight: '700' },
        empty: { padding: 16, color: colors.textSecondary, fontSize: 14 },
        input: {
          marginHorizontal: 16,
          marginTop: 12,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 8,
          padding: 12,
          fontSize: 16,
          color: colors.text,
        },
      }),
    [colors, multi],
  );

  const toggle = (option: string) => {
    setSelected((prev) => {
      if (!multi) return new Set([option]);
      const next = new Set(prev);
      if (next.has(option)) next.delete(option);
      else next.add(option);
      return next;
    });
  };

  const handleDone = () => {
    if (options.length === 0) {
      onSave(customText.trim());
      onClose();
      return;
    }
    if (multi) {
      onSave([...selected]);
    } else {
      onSave([...selected][0] ?? '');
    }
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
          <View style={styles.header}>
            <TouchableOpacity onPress={onClose} hitSlop={8}>
              <Text style={styles.action}>Cancel</Text>
            </TouchableOpacity>
            <Text style={styles.title} numberOfLines={1}>
              {fieldLabel || (multi ? 'Choose options' : 'Choose')}
            </Text>
            <TouchableOpacity onPress={handleDone} hitSlop={8}>
              <Text style={styles.done}>Done</Text>
            </TouchableOpacity>
          </View>
          {options.length === 0 ? (
            <TextInput
              style={styles.input}
              value={customText}
              onChangeText={setCustomText}
              placeholder="Enter a value"
              placeholderTextColor={colors.textSecondary}
              autoFocus
            />
          ) : (
            <FlatList
              data={[...options]}
              keyExtractor={(item) => item}
              ListEmptyComponent={<Text style={styles.empty}>No options available</Text>}
              renderItem={({ item }) => {
                const on = selected.has(item);
                return (
                  <TouchableOpacity style={styles.row} onPress={() => toggle(item)}>
                    <View style={[styles.check, on && styles.checkOn]}>
                      {on ? <Text style={styles.checkMark}>✓</Text> : null}
                    </View>
                    <Text style={styles.rowText}>{item}</Text>
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
