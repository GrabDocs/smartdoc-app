import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import MaskedPhone from '../../../components/MaskedPhone';
import React, { useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FeedbackTouchable } from '../../../components/FeedbackTouchable';
import FileNameText from '../../../components/FileNameText';
import { SIGNATURE_LIST_TITLE_MAX } from '../../../utils/displayFilename';
import { useEnvelopeDraft } from '../../../hooks/useEnvelopeDraft';
import { invalidateEnvelopeListCache } from '../../../hooks/useEnvelopeList';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { useAuth } from '../../context/auth';
import { getEnvelope, sendEnvelope } from '../../../services/envelopeApi';
import type { Envelope } from '../../../types/signature';
import { clearDraftStep } from '../../../services/signatureSessionCache';
import { validateSignerFieldCoverage } from '../../../utils/signatureAssignmentCoverage';

import AppBackButton from '../../../components/AppBackButton';
import AppHeaderTitle from '../../../components/AppHeaderTitle';

export default function ReviewSendScreen() {
  const { envelopeId, acknowledgeOnly } = useLocalSearchParams<{
    envelopeId: string;
    acknowledgeOnly?: string;
  }>();
  const router = useRouter();
  const colors = useThemeColors();
  const { clearWizardSources } = useEnvelopeDraft();
  const { user } = useAuth();
  const [envelope, setEnvelope] = useState<Envelope | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!envelopeId) return;
    void getEnvelope(envelopeId).then((res) => setEnvelope(res.envelope));
  }, [envelopeId]);

  const handleSend = async () => {
    if (!envelopeId) return;

    const isAcknowledgeOnly = acknowledgeOnly === '1';
    if (!isAcknowledgeOnly && envelope) {
      const signers = (envelope.recipients ?? []).filter((r) => r.role === 'signer');
      const assignments = envelope.field_assignments ?? [];
      if (assignments.length) {
        const check = validateSignerFieldCoverage(signers, assignments);
        if (!check.ok) {
          Alert.alert('Assign fields', check.message, [
            {
              text: 'Go back',
              onPress: () =>
                router.replace(`/signatures/create/assign-fields?envelopeId=${envelopeId}` as any) },
            { text: 'OK', style: 'cancel' },
          ]);
          return;
        }
      }
    }

    setSending(true);
    try {
      await sendEnvelope(envelopeId, {
        acknowledgeOnly: isAcknowledgeOnly });
      await clearWizardSources();
      await clearDraftStep(user?.id, envelopeId);
      invalidateEnvelopeListCache();
      Alert.alert('Sent', 'Your envelope has been sent for signature.', [
        { text: 'OK', onPress: () => router.replace('/signatures' as any) },
      ]);
    } catch (e: unknown) {
      Alert.alert('Send failed', e instanceof Error ? e.message : 'Try again');
    } finally {
      setSending(false);
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.headerBackground }]}>
        <AppBackButton />
        <AppHeaderTitle>Review & send</AppHeaderTitle>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <FileNameText
          name={envelope?.title}
          style={[styles.envTitle, { color: colors.text }]}
          sanitize={false}
          maxLength={SIGNATURE_LIST_TITLE_MAX}
        />
        {envelope?.message ? (
          <Text style={{ color: colors.textSecondary, marginBottom: 16 }}>{envelope.message}</Text>
        ) : null}
        <Text style={[styles.section, { color: colors.text }]}>
          Documents: {envelope?.documents?.length ?? 0}
        </Text>
        <Text style={[styles.section, { color: colors.text }]}>
          Signers: {(envelope?.recipients ?? []).filter((r) => r.role === 'signer').length}
        </Text>
        {(envelope?.recipients ?? [])
          .filter((r) => r.role === 'signer')
          .map((r, i) => (
            <View key={i} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginBottom: 4 }}>
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                {r.name || r.email}
                {r.phone_verification_required ? ' — Phone verification' : ''}
                {r.phone_verification_required && r.phone_number ? ' (' : ''}
              </Text>
              {r.phone_verification_required && r.phone_number ? (
                <>
                  <MaskedPhone phone={r.phone_number} color={colors.textSecondary} muted={colors.textSecondary} textStyle={{ fontSize: 13, fontWeight: '400' }} />
                  <Text style={{ color: colors.textSecondary, fontSize: 13 }}>)</Text>
                </>
              ) : null}
            </View>
          ))}
        <Text style={[styles.section, { color: colors.text }]}>
          Field assignments: {envelope?.field_assignments?.length ?? 0}
        </Text>
        <Text style={[styles.section, { color: colors.text }]}>
          Save signed documents to:{' '}
          {envelope?.save_to_type === 'external'
            ? envelope.save_to_external_folder_path || 'Connected drive'
            : envelope?.destination_folder_id
              ? `Folder #${envelope.destination_folder_id}`
              : 'My Files (root)'}
        </Text>
        <FeedbackTouchable
          style={[styles.sendBtn, { backgroundColor: colors.primary, opacity: sending ? 0.6 : 1 }]}
          disabled={sending}
          loading={sending}
          onPress={handleSend}
          spinnerColor="#fff"
          replaceWithSpinner={false}
        >
          <Text style={styles.sendText}>{sending ? 'Sending…' : 'Send for signature'}</Text>
        </FeedbackTouchable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  title: { fontSize: 18, fontWeight: '600' },
  content: { padding: 14, paddingBottom: 40 },
  envTitle: { fontSize: 20, fontWeight: '700', marginBottom: 8 },
  section: { marginBottom: 8, fontWeight: '500' },
  sendBtn: { marginTop: 32, padding: 16, borderRadius: 8, alignItems: 'center' },
  sendText: { color: '#fff', fontWeight: '700', fontSize: 16 } });
