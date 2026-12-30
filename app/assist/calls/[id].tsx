import { useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../../components/AppBackButton';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import { PlanFeatureGate } from '../../../components/PlanUpgradeNotice';
import CreateTaskLink from '../../../components/tasks/CreateTaskLink';
import MeetingAssetTabs from '../../../components/meeting/MeetingAssetTabs';
import MeetingCachedRecordingPlayer from '../../../components/meeting/MeetingCachedRecordingPlayer';
import {
  formatMeetingDurationLabel,
  type MeetingRecapEnrichment,
  type MeetingRecapHero,
  type MeetingRecapRecording,
} from '../../../components/meeting/meetingRecapTypes';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { apiClient } from '../../../services/api';
import { getAssistCall } from '../../../services/assistApi';
import { maskPhoneNumber, maskTranscriptPhones } from '../../../utils/phoneUtils';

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

function AssistCallDetailScreen() {
  const { id, owner_user_id } = useLocalSearchParams<{ id: string; owner_user_id?: string }>();
  const ownerId = owner_user_id ? Number(owner_user_id) : undefined;
  const colors = useThemeColors();
  const [loading, setLoading] = useState(true);
  const [call, setCall] = useState<any>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await getAssistCall(Number(id), ownerId);
        if (!cancelled) setCall(res);
      } catch {
        if (!cancelled) setCall(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, ownerId]);

  const audioUrl = absoluteAssistUrl(call?.audio_url);
  const playbackUrl = audioUrl && ownerId && !audioUrl.includes('owner_user_id=')
    ? `${audioUrl}${audioUrl.includes('?') ? '&' : '?'}owner_user_id=${ownerId}`
    : audioUrl;
  const recording: MeetingRecapRecording | null = useMemo(() => {
    if (!playbackUrl) return null;
    return {
      streamUrl: playbackUrl,
      trackType: 'audio',
      label: 'Recording',
      assetId: call?.id != null ? `assist_call_${call.id}` : undefined,
    };
  }, [playbackUrl, call?.id]);

  const otherParty = maskPhoneNumber(
    (call?.direction || '') === 'outbound' ? call?.to_number : call?.from_number,
  );
  const callTitle = maskTranscriptPhones(call?.headline) || otherParty || 'Call';

  const hero: MeetingRecapHero | undefined = useMemo(() => {
    if (!call) return undefined;
    return {
      title: callTitle,
      dateLabel: formatCallDate(call.started_at),
      durationLabel: formatMeetingDurationLabel(call.started_at, call.ended_at, call.duration_seconds),
      attendees: otherParty ? [otherParty] : undefined,
    };
  }, [call, otherParty, callTitle]);

  const enrichment: MeetingRecapEnrichment | null = call?.recap_v2
    ? {
        ...call.recap_v2,
        chapters: (call.recap_v2.chapters || []).map((chapter: { title?: string }) => ({
          ...chapter,
          title: maskTranscriptPhones(chapter?.title),
        })),
        action_items: (call.recap_v2.action_items || []).map((item: { text?: string }) => ({
          ...item,
          text: maskTranscriptPhones(item?.text),
        })),
      }
    : null;
  const summaryContent =
    (call?.summary_content ? maskTranscriptPhones(call.summary_content) : null) ||
    (call?.summary || (call?.action_items || []).length || (call?.key_points || []).length
      ? JSON.stringify({
          summary: maskTranscriptPhones(call?.summary),
          key_points: (call?.key_points || []).map((item: string) => maskTranscriptPhones(item)),
          action_items: (call?.action_items || []).map((item: string) => maskTranscriptPhones(item)),
        })
      : null);
  const transcriptContent = maskTranscriptPhones(call?.transcript_srt || call?.transcript_text || '') || null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <View style={styles.header}>
        <AppBackButton />
        <AppHeaderTitle>Call detail</AppHeaderTitle>
        {call && !owner_user_id ? (
          <CreateTaskLink label="Tasks" source_type="assist_call" source_id={call.id} />
        ) : (
          <View style={{ width: 40 }} />
        )}
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: 30 }} color="#0284C7" />
      ) : !call ? (
        <Text style={{ padding: 16, color: colors.textSecondary }}>Call not found.</Text>
      ) : call.transcript_status === 'unavailable' && !transcriptContent && !summaryContent ? (
        <View style={{ padding: 16 }}>
          <Text style={[styles.h1, { color: colors.text }]}>
            {callTitle}
          </Text>
          <Text style={{ color: colors.textSecondary, marginTop: 8 }}>
            {hero?.dateLabel ? `${hero.dateLabel} · ` : ''}
            {otherParty || ''}
          </Text>
          <Text style={{ color: colors.textSecondary, marginTop: 12 }}>
            Transcript unavailable
            {recording ? '. Recording is still available below.' : '.'}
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
          {call.transcript_status === 'pending' || call.transcript_status === 'paused_credits' ? (
            <Text style={{ color: colors.textSecondary, marginBottom: 8, paddingHorizontal: 4 }}>
              {call.transcript_status === 'paused_credits'
                ? 'Transcript paused — not enough platform credits.'
                : 'Transcript pending…'}
            </Text>
          ) : null}
          <MeetingAssetTabs
            showHeaderActions={false}
            hero={hero}
            enrichment={enrichment}
            summaryContent={summaryContent}
            transcriptContent={transcriptContent}
            recording={recording}
            recordings={recording ? [recording] : []}
            meetingDurationSeconds={call.duration_seconds}
            initialTab={summaryContent ? 'recap' : 'transcript'}
            renderActionItemExtra={(text) => (
              <CreateTaskLink
                label="Tasks"
                title={text.slice(0, 300)}
                source_type={owner_user_id ? undefined : 'assist_call'}
                source_id={owner_user_id || !call ? undefined : call.id}
              />
            )}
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

export default function AssistCallDetailRoute() {
  const { owner_user_id } = useLocalSearchParams<{ owner_user_id?: string }>();
  if (owner_user_id) return <AssistCallDetailScreen />;
  return (
    <PlanFeatureGate feature="feature_call_recording" title="Call detail">
      <AssistCallDetailScreen />
    </PlanFeatureGate>
  );
}
