import { useVisibleApps } from '../contexts/VisibleAppsContext';
import { hasPlanFeature, type PlanFeatureKey, type PlanFeatureUser } from '../utils/planFeatures';

/** Current user's plan features, read from the app-wide preferences context. */
export function usePlanFeatures(): PlanFeatureUser {
  const { planLockCtx } = useVisibleApps();
  return planLockCtx;
}

export function usePlanFeature(key: PlanFeatureKey): boolean {
  return hasPlanFeature(usePlanFeatures(), key);
}
