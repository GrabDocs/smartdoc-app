import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from './AppBackButton';
import AppHeaderTitle from './AppHeaderTitle';
import { kitStyles, PrimaryButton, useScreenPalette } from './ui/screenKit';
import { useVisibleApps } from '../contexts/VisibleAppsContext';
import { usePlanFeature } from '../hooks/usePlanFeature';
import {
  planFeatureLabel,
  planFeaturePurpose,
  planUpgradeMessage,
  type PlanFeatureKey,
} from '../utils/planFeatures';
import { APP_PLAN_FEATURES, isAppPlanLocked } from '../utils/planLock';

interface PlanUpgradeNoticeProps {
  feature: PlanFeatureKey;
  label?: string;
  compact?: boolean;
}

export default function PlanUpgradeNotice({ feature, label, compact = false }: PlanUpgradeNoticeProps) {
  const router = useRouter();
  const palette = useScreenPalette();
  const title = label || planFeatureLabel(feature);
  const purpose = planFeaturePurpose(feature, label);
  const message = planUpgradeMessage(feature, label);
  const openBilling = () => router.push({ pathname: '/billing', params: { tab: 'billing' } } as any);

  if (compact) {
    return (
      <View style={styles.compact}>
        <Ionicons name="lock-closed-outline" size={16} color={palette.muted} style={styles.compactIcon} />
        <View style={styles.compactBody}>
          <Text style={[styles.compactMessage, { color: palette.muted }]}>
            {message}{' '}
            <Text
              onPress={openBilling}
              accessibilityRole="link"
              accessibilityLabel="View plans"
              style={[styles.link, { color: palette.accent }]}
            >
              View plans
            </Text>
          </Text>
          <Text style={[styles.compactPurpose, { color: palette.text }]}>{purpose}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
      <Ionicons name="lock-closed-outline" size={32} color={palette.muted} />
      <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.purpose, { color: palette.text }]}>{purpose}</Text>
      <Text style={[styles.message, { color: palette.muted }]}>{message}</Text>
      <View style={styles.buttonWrap}>
        <PrimaryButton label="View plans" onPress={openBilling} palette={palette} />
      </View>
    </View>
  );
}

export function PlanUpgradeScreen({
  feature,
  title,
  label,
}: {
  feature: PlanFeatureKey;
  title?: string;
  label?: string;
}) {
  const palette = useScreenPalette();
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[kitStyles.flex, { backgroundColor: palette.screen }]}>
      <View style={kitStyles.header}>
        <AppBackButton />
        <AppHeaderTitle>{title || label || planFeatureLabel(feature)}</AppHeaderTitle>
      </View>
      <View style={styles.screenBody}>
        <PlanUpgradeNotice feature={feature} label={label || title} />
      </View>
    </SafeAreaView>
  );
}

function PlanGateSpinner() {
  const palette = useScreenPalette();
  return (
    <View style={[kitStyles.flex, styles.center, { backgroundColor: palette.screen }]}>
      <ActivityIndicator color={palette.accent} />
    </View>
  );
}

export function PlanFeatureGate({
  feature,
  label,
  title,
  children,
}: {
  feature: PlanFeatureKey;
  label?: string;
  title?: string;
  children: React.ReactNode;
}) {
  const { loaded } = useVisibleApps();
  const allowed = usePlanFeature(feature);
  if (!loaded) return <PlanGateSpinner />;
  if (allowed) return <>{children}</>;
  return <PlanUpgradeScreen feature={feature} title={title} label={label} />;
}

export function PlanAppGate({
  webKey,
  title,
  skip = false,
  children,
}: {
  webKey: string;
  title?: string;
  skip?: boolean;
  children: React.ReactNode;
}) {
  const { loaded, planLockCtx, registry } = useVisibleApps();
  if (!loaded) return <PlanGateSpinner />;
  if (skip || !isAppPlanLocked(webKey, planLockCtx)) return <>{children}</>;
  const feature = webKey === 'grabdocs_assist' ? 'feature_office_assistant' : APP_PLAN_FEATURES[webKey];
  if (!feature) return <>{children}</>;
  const appTitle = title || registry.find((app) => app.key === webKey)?.name;
  return <PlanUpgradeScreen feature={feature} title={appTitle} label={appTitle} />;
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
  },
  title: { marginTop: 12, marginBottom: 8, fontSize: 18, fontWeight: '600', textAlign: 'center' },
  purpose: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  message: { marginTop: 8, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  buttonWrap: { marginTop: 16, alignSelf: 'stretch' },
  compact: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 4, paddingVertical: 8 },
  compactIcon: { marginTop: 2 },
  compactBody: { flex: 1, minWidth: 0 },
  compactMessage: { fontSize: 13, lineHeight: 18 },
  compactPurpose: { marginTop: 4, fontSize: 13, lineHeight: 18 },
  link: { fontWeight: '600' },
  screenBody: { padding: 16 },
  center: { alignItems: 'center', justifyContent: 'center' },
});
