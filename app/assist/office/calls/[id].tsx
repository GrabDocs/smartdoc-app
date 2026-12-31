import { useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../../../components/AppBackButton';
import AppHeaderTitle from '../../../../components/AppHeaderTitle';
import { PlanFeatureGate } from '../../../../components/PlanUpgradeNotice';
import MeetingAssetTabs from '../../../../components/meeting/MeetingAssetTabs';
import MeetingCachedRecordingPlayer from '../../../../components/meeting/MeetingCachedRecordingPlayer';
import {
  formatMeetingDurationLabel,
  type MeetingRecapHero,
  type MeetingRecapRecording,
} from '../../../../components/meeting/meetingRecapTypes';
import { useThemeColors } from '../../../../hooks/useThemeColors';
import { apiClient } from '../../../../services/api';
import { getOfficeCall } from '../../../../services/assistApi';
import { officeApiError, officeApiStatus, officeUnavailableMessage } from '../../../../utils/assistOfficeUi';
import { maskPhoneNumber, maskTranscriptPhones } from '../../../../utils/phoneUtils';

function absoluteAssistUrl(path?: string | null): string | null {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  const base = String(apiClient.client.defaults.baseURL || '').replace(/\/$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function formatCallDate(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function OfficeCallDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useThemeColors();
  const [loading, setLoading] = useState(true);
  const [call, setCall] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await getOfficeCall(Number(id));
        if (!cancelled) {
          setCall(res?.call || null);
          setError(res?.call ? null : 'Call not found.');
        }
      } catch (err) {
        if (!cancelled) {
          setCall(null);
          setError(officeUnavailableMessage(officeApiStatus(err), 'call', officeApiError(err)));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  const audioUrl = absoluteAssistUrl(call?.audio_url);
  const recording: MeetingRecapRecording | null = useMemo(() => {
    if (!audioUrl) return null;
    return {
      streamUrl: audioUrl,
      trackType: 'audio',
      label: 'Recording',
      assetId: call?.id != null ? `office_call_${call.id}` : undefined,
    };
  }, [audioUrl, call?.id]);

  const otherParty = maskPhoneNumber(call?.from_number || call?.to_number);
  const callTitle = maskTranscriptPhones(call?.headline) || otherParty || 'Office call';

  const hero: MeetingRecapHero | undefined = useMemo(() => {
    if (!call) return undefined;
    return {
      title: callTitle,
      dateLabel: formatCallDate(call.started_at),
      durationLabel: formatMeetingDurationLabel(call.started_at, call.ended_at, call.duration_seconds),
      attendees: otherParty ? [otherParty] : undefined,
    };
  }, [call, otherParty, callTitle]);

  const summaryContent =
    call?.summary || (call?.action_items || []).length || (call?.key_points || []).length
      ? JSON.stringify({
          summary: maskTranscriptPhones(call?.summary),
          key_points: (call?.key_points || []).map((item: string) => maskTranscriptPhones(item)),
          action_items: (call?.action_items || []).map((item: string) => maskTranscriptPhones(item)),
        })
      : null;
  const transcriptContent = maskTranscriptPhones(call?.transcript_text || '') || null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle>Office call</AppHeaderTitle>
        <View style={{ width: 40 }} />
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: 30 }} color="#0284C7" />
      ) : !call ? (
        <Text style={{ padding: 16, color: colors.textSecondary }}>{error || 'Call not found.'}</Text>
      ) : !transcriptContent && !summaryContent ? (
        <View style={{ padding: 16 }}>
          <Text style={[styles.h1, { color: colors.text }]}>{callTitle}</Text>
          <Text style={{ color: colors.textSecondary, marginTop: 8 }}>
            {hero?.dateLabel ? `${hero.dateLabel} · ` : ''}
            {otherParty || ''}
          </Text>
          <Text style={{ color: colors.textSecondary, marginTop: 12 }}>
            {recording ? 'Transcript unavailable. Recording is still available below.' : 'Transcript unavailable.'}
          </Text>
          {recording ? (
            <View style={{ marginTop: 16 }}>
              <MeetingCachedRecordingPlayer
                streamUrl={recording.streamUrl}
                trackType="audio"
                assetId={recording.assetId}
              />
            </View>
          ) : null}
        </View>
      ) : (
        <View style={{ flex: 1, paddingHorizontal: 12, paddingBottom: 8 }}>
          <MeetingAssetTabs
            showHeaderActions={false}
            hero={hero}
            summaryContent={summaryContent}
            transcriptContent={transcriptContent}
            recording={recording}
            recordings={recording ? [recording] : []}
            meetingDurationSeconds={call.duration_seconds}
            initialTab={summaryContent ? 'recap' : 'transcript'}
          />
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  h1: { fontSize: 20, fontWeight: '700', marginBottom: 4 },
});

export default function OfficeCallDetailRoute() {
  return (
    <PlanFeatureGate feature="feature_office_assistant" title="Office call">
      <OfficeCallDetailScreen />
    </PlanFeatureGate>
  );
}
