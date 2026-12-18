import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useThemeColors } from '../../hooks/useThemeColors';
import type { RuntimeDocument } from '../../types/signature';
import { sessionAttachmentViewed, tokenAttachmentViewed } from '../../services/envelopeApi';
import PinchablePageStack from './PinchablePageStack';

interface Props {
  document: RuntimeDocument;
  envelopeId: string;
  isTokenMode?: boolean;
  token?: string;
  onViewed?: (documentKey: string) => void;
}

export default function AttachmentDocTab({ document, envelopeId, isTokenMode, token, onViewed }: Props) {
  const colors = useThemeColors();

  useEffect(() => {
    void (async () => {
      try {
        if (isTokenMode && token) {
          await tokenAttachmentViewed(token, document.documentKey);
        } else {
          await sessionAttachmentViewed(envelopeId, document.documentKey);
        }
        onViewed?.(document.documentKey);
      } catch {
        // non-blocking audit ping
      }
    })();
  }, [document.documentKey, envelopeId, isTokenMode, onViewed, token]);

  return (
    <PinchablePageStack
      contentContainerStyle={styles.content}
      header={
        <>
          <Text style={[styles.title, { color: colors.text }]}>{document.title}</Text>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            Reference document (view only)
          </Text>
        </>
      }
      pages={document.pages.map((p) => ({
        key: String(p.index),
        uri: p.imageUrl,
      }))}
      empty={
        <View style={styles.empty}>
          <Text style={{ color: colors.textSecondary }}>No preview available</Text>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: 14, paddingBottom: 24 },
  title: { fontSize: 18, fontWeight: '600', marginBottom: 4 },
  hint: { fontSize: 13, marginBottom: 16 },
  empty: { padding: 40, alignItems: 'center' },
});
