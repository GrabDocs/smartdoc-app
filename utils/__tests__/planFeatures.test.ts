import {
  hasPlanFeature,
  isSecureMessagingRecipient,
  planFeaturePurpose,
  planUpgradeMessage,
} from '../planFeatures';
import { isAppPlanLocked } from '../planLock';

describe('plan features', () => {
  test('missing map or key counts as allowed', () => {
    expect(hasPlanFeature(null, 'feature_clients')).toBe(true);
    expect(hasPlanFeature({}, 'feature_clients')).toBe(true);
    expect(hasPlanFeature({ planFeatures: { feature_clients: false } }, 'feature_clients')).toBe(false);
    expect(hasPlanFeature({ planFeatures: { feature_clients: 0 } }, 'feature_clients')).toBe(false);
  });

  test('upgrade copy names the feature, tier, and purpose', () => {
    expect(planUpgradeMessage('feature_clients')).toBe(
      'My Clients is a Pro feature. Upgrade in Settings → Billing.',
    );
    expect(planFeaturePurpose('feature_schedule_by_text', 'Schedule by text or email')).toBe(
      'Text or email Assist to create events, check the calendar, or reschedule.',
    );
    expect(planFeaturePurpose('feature_assist')).toBe(
      'Keep the daily brief, calendar updates by text or email, Assist call recording, and follow-up with the work.',
    );
    expect(planFeaturePurpose('feature_office_assistant')).toBe(
      'Have the Office Assistant answer office calls, texts, and email, then book, take a message, or hand off.',
    );
  });

  test('plan lock follows web allowlists and recipient chats', () => {
    expect(isAppPlanLocked('clients', { planFeatures: { feature_clients: false } })).toBe(true);
    expect(isAppPlanLocked('clients', { planFeatures: { feature_clients: true } })).toBe(false);
    expect(isAppPlanLocked('grabdocs_assist', {
      grabdocsAssistEnabled: true,
      planFeatures: { feature_assist: false },
    })).toBe(false);
    expect(isAppPlanLocked('grabdocs_assist', {
      grabdocsAssistEnabled: false,
      planFeatures: { feature_assist: false, feature_office_assistant: false },
    })).toBe(true);
    expect(isAppPlanLocked('grabdocs_assist', {
      grabdocsAssistEnabled: false,
      grabdocsOfficeAssistantEnabled: true,
      planFeatures: { feature_assist: false, feature_office_assistant: true },
    })).toBe(false);
    expect(isAppPlanLocked('tasks', {
      tasksEnabled: true,
      planFeatures: { feature_tasks: false },
    })).toBe(false);
    expect(isAppPlanLocked('tasks', {
      tasksEnabled: false,
      planFeatures: { feature_tasks: false },
    })).toBe(true);
    expect(isAppPlanLocked('chat', {
      planFeatures: { feature_secure_messaging: false, secure_messaging_recipient: true },
    })).toBe(false);
    expect(isSecureMessagingRecipient({
      planFeatures: { secure_messaging_recipient: true },
    })).toBe(true);
  });
});
