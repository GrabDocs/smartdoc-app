import {
  hasPlanFeature,
  isSecureMessagingRecipient,
  type PlanFeatureKey,
  type PlanFeatures,
} from './planFeatures';

export interface AppPlanLockContext {
  grabdocsAssistEnabled?: boolean;
  grabdocsOfficeAssistantEnabled?: boolean;
  tasksEnabled?: boolean;
  trendAnalysisEnabled?: boolean;
  planFeatures?: PlanFeatures | null;
}

/** Plan setting that unlocks each app. Free apps are omitted. */
export const APP_PLAN_FEATURES: Record<string, PlanFeatureKey> = {
  email_replies: 'feature_email_replies',
  clients: 'feature_clients',
  tasks: 'feature_tasks',
  intake: 'feature_intake',
  chat: 'feature_secure_messaging',
  trends: 'feature_trend_analysis',
  grabdocs_assist: 'feature_assist',
};

export function isAppPlanLocked(appKey: string, ctx: AppPlanLockContext): boolean {
  if (appKey === 'grabdocs_assist') {
    if (ctx.grabdocsAssistEnabled || ctx.grabdocsOfficeAssistantEnabled) return false;
    if (ctx.grabdocsAssistEnabled === undefined && ctx.grabdocsOfficeAssistantEnabled === undefined) return false;
    return !hasPlanFeature(ctx, 'feature_assist') && !hasPlanFeature(ctx, 'feature_office_assistant');
  }
  if (appKey === 'trends' && ctx.trendAnalysisEnabled) return false;
  if (appKey === 'tasks' && ctx.tasksEnabled) return false;
  const feature = APP_PLAN_FEATURES[appKey];
  if (!feature || hasPlanFeature(ctx, feature)) return false;
  if (appKey === 'chat' && isSecureMessagingRecipient(ctx)) return false;
  return true;
}
