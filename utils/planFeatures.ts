export type PlanFeatures = Record<string, boolean | number>;

export interface PlanFeatureUser {
  planFeatures?: PlanFeatures | null;
}

export type PlanFeatureKey =
  | 'feature_signer_verification'
  | 'feature_intake'
  | 'feature_secure_messaging'
  | 'feature_email_replies'
  | 'feature_clients'
  | 'feature_ai_file_manager'
  | 'feature_tasks'
  | 'feature_trend_analysis'
  | 'feature_assist'
  | 'feature_office_assistant'
  | 'feature_call_recording'
  | 'feature_custom_extraction'
  | 'feature_redaction'
  | 'feature_daily_brief'
  | 'feature_schedule_by_text'
  | 'feature_schedule_by_email'
  | 'feature_meeting_polls'
  | 'priority_support';

type PlanTier = 'Starter' | 'Pro' | 'Premium';

const PLAN_FEATURE_INFO: Record<PlanFeatureKey, { label: string; tier: PlanTier; purpose: string }> = {
  feature_signer_verification: {
    label: 'Signer verification',
    tier: 'Pro',
    purpose: 'Require a signer to confirm a phone number before they can open and sign the document.',
  },
  feature_intake: {
    label: 'Intake',
    tier: 'Pro',
    purpose: 'Collect missing client documents on a tracked checklist instead of chasing them by email.',
  },
  feature_secure_messaging: {
    label: 'Secure Messaging',
    tier: 'Pro',
    purpose: 'Keep private client and team conversations with the documents and work they belong to.',
  },
  feature_email_replies: {
    label: 'Email Replies',
    tier: 'Pro',
    purpose: 'Connect Gmail or Microsoft 365 to sync mail, capture attachments, and draft replies from your files and client context.',
  },
  feature_clients: {
    label: 'My Clients',
    tier: 'Pro',
    purpose: 'See each client’s files, conversations, and next step in one place.',
  },
  feature_ai_file_manager: {
    label: 'AI File Manager',
    tier: 'Pro',
    purpose: 'Describe a cleanup in plain English, review the proposed moves and renames, then run the plan.',
  },
  feature_tasks: {
    label: 'Tasks',
    tier: 'Pro',
    purpose: 'Plan, assign, and track follow-ups from clients, email, meetings, and chat on a shared board.',
  },
  feature_trend_analysis: {
    label: 'Trend Analysis',
    tier: 'Premium',
    purpose: 'Find summaries, patterns, and trends across related documents.',
  },
  feature_assist: {
    label: 'Assist',
    tier: 'Premium',
    purpose: 'Keep the daily brief, calendar updates by text or email, Assist call recording, and follow-up with the work.',
  },
  feature_office_assistant: {
    label: 'Office Assistant',
    tier: 'Starter',
    purpose: 'Have the Office Assistant answer office calls, texts, and email, then book, take a message, or hand off.',
  },
  feature_call_recording: {
    label: 'Assist call recording',
    tier: 'Premium',
    purpose: 'Record Assist capture calls and keep the recording and transcript with the follow-up.',
  },
  feature_custom_extraction: {
    label: 'Custom extraction',
    tier: 'Premium',
    purpose: 'Choose the fields to pull from PDFs and scans, then save them as structured data.',
  },
  feature_redaction: {
    label: 'Redaction',
    tier: 'Premium',
    purpose: 'Hide sensitive details in a file before extraction or sharing.',
  },
  feature_daily_brief: {
    label: 'Daily brief',
    tier: 'Premium',
    purpose: 'Get a morning summary of today’s meetings, follow-ups, and items that need attention.',
  },
  feature_schedule_by_text: {
    label: 'Schedule by text',
    tier: 'Premium',
    purpose: 'Text Assist to create events, check the calendar, or reschedule.',
  },
  feature_schedule_by_email: {
    label: 'Schedule by email',
    tier: 'Premium',
    purpose: 'Email Assist to create events, check the calendar, or reschedule.',
  },
  feature_meeting_polls: {
    label: 'Meeting polling',
    tier: 'Premium',
    purpose: 'Propose several times, let people mark when they can meet, and confirm one slot on your calendar.',
  },
  priority_support: {
    label: 'Priority support',
    tier: 'Premium',
    purpose: 'Get faster help from the GrabDocs support team.',
  },
};

export function normalizePlanFeatures(raw: unknown): PlanFeatures | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: PlanFeatures = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'boolean' || typeof value === 'number') {
      out[key] = value;
    }
  }
  return out;
}

/** A missing map or key counts as allowed. false and 0 turn a feature off. */
export function hasPlanFeature(
  user: PlanFeatureUser | null | undefined,
  key: PlanFeatureKey | string,
): boolean {
  const features = user?.planFeatures;
  if (!features || typeof features !== 'object') return true;
  const value = features[key];
  if (value === undefined || value === null) return true;
  if (typeof value === 'number') return value !== 0;
  return Boolean(value);
}

export function isSecureMessagingRecipient(user: PlanFeatureUser | null | undefined): boolean {
  return user?.planFeatures?.secure_messaging_recipient === true;
}

export function canConnectMailbox(user: PlanFeatureUser | null | undefined): boolean {
  return hasPlanFeature(user, 'feature_email_replies');
}

export function planFeatureLabel(key: PlanFeatureKey | string): string {
  return PLAN_FEATURE_INFO[key as PlanFeatureKey]?.label ?? 'This feature';
}

export function planFeatureTier(key: PlanFeatureKey | string): PlanTier {
  return PLAN_FEATURE_INFO[key as PlanFeatureKey]?.tier ?? 'Pro';
}

export function planFeaturePurpose(key: PlanFeatureKey | string, label?: string): string {
  if (label === 'Schedule by text or email') {
    return 'Text or email Assist to create events, check the calendar, or reschedule.';
  }
  return PLAN_FEATURE_INFO[key as PlanFeatureKey]?.purpose ?? 'This feature adds more ways to work in GrabDocs.';
}

export function planUpgradeMessage(key: PlanFeatureKey | string, label?: string): string {
  const name = label || planFeatureLabel(key);
  const tier = planFeatureTier(key);
  return `${name} is a ${tier} feature. Upgrade in Settings → Billing.`;
}

export const BILLING_SETTINGS_PATH = '/billing?tab=billing';
