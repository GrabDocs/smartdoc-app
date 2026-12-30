jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
}));

import { clearLiveReachMeeting, setLiveReachMeeting } from '../../constants/reachMeeting';
import { resolveAppDeepLinkPath, APP_HOME_PATH } from '../resolveAppDeepLinkPath';

afterEach(() => {
  clearLiveReachMeeting();
});

describe('resolveAppDeepLinkPath', () => {
  it('maps meeting App Links to join-meeting', () => {
    expect(resolveAppDeepLinkPath('https://app.grabdocs.com/meeting/48974916')).toBe(
      '/join-meeting?meeting_id=48974916',
    );
    expect(resolveAppDeepLinkPath('/meeting/48974916')).toBe('/join-meeting?meeting_id=48974916');
  });

  it('returns the live HMS route instead of join-meeting when already in that call', () => {
    setLiveReachMeeting('48974916', '/quick-reach/hms-meeting-interface?meetingId=48974916');
    expect(resolveAppDeepLinkPath('https://app.grabdocs.com/meeting/48974916')).toBe(
      '/quick-reach/hms-meeting-interface?meetingId=48974916',
    );
    expect(resolveAppDeepLinkPath('/join-meeting?meeting_id=48974916')).toBe(
      '/quick-reach/hms-meeting-interface?meetingId=48974916',
    );
    expect(resolveAppDeepLinkPath('https://app.grabdocs.com/meeting/11111111')).toBe(
      '/join-meeting?meeting_id=11111111',
    );
  });

  it('maps empty / unknown to home', () => {
    expect(resolveAppDeepLinkPath('')).toBe(APP_HOME_PATH);
    expect(resolveAppDeepLinkPath('grabdocs:///')).toBe(APP_HOME_PATH);
    expect(resolveAppDeepLinkPath('/nope/unknown')).toBe(APP_HOME_PATH);
  });

  it('rewrites web notification paths used by the backend', () => {
    expect(resolveAppDeepLinkPath('/calendar/event/42')).toBe('/calendar/42');
    expect(resolveAppDeepLinkPath('/chat?chat_id=9')).toBe('/user-chat?chatId=9');
    expect(resolveAppDeepLinkPath('/chat?secure_invite_id=3')).toBe('/user-chat');
    expect(resolveAppDeepLinkPath('/documents')).toBe('/(tabs)/documents');
    expect(resolveAppDeepLinkPath('/files?tab=email-sync&threadId=3')).toBe('/email-sync?threadId=3');
    expect(resolveAppDeepLinkPath('/video-meeting')).toBe('/quick-reach/meeting-call');
    expect(resolveAppDeepLinkPath('/agentic/1')).toBe(APP_HOME_PATH);
    expect(resolveAppDeepLinkPath('/book/foo')).toBe(APP_HOME_PATH);
    expect(resolveAppDeepLinkPath('/signatures/abc')).toBe('/signatures/abc');
    expect(resolveAppDeepLinkPath('/intake/4')).toBe('/intake/4');
    expect(resolveAppDeepLinkPath('/tasks')).toBe('/tasks');
    expect(resolveAppDeepLinkPath('/tasks?task=12')).toBe('/tasks/12');
    expect(resolveAppDeepLinkPath('/tasks/12')).toBe('/tasks/12');
    expect(resolveAppDeepLinkPath('/integrations')).toBe('/integrations');
    expect(resolveAppDeepLinkPath('grabdocs://integrations')).toBe('/integrations');
    expect(resolveAppDeepLinkPath('/grabdocs-connect')).toBe('/grabdocs-connect');
    expect(resolveAppDeepLinkPath('/settings?tab=billing')).toBe('/billing?tab=billing');
    expect(resolveAppDeepLinkPath('https://app.grabdocs.com/settings?tab=billing')).toBe(
      '/billing?tab=billing',
    );
    expect(resolveAppDeepLinkPath('/pricing')).toBe('/billing?tab=billing');
  });

  it('maps fill and upload-to links onto native screens', () => {
    expect(resolveAppDeepLinkPath('/fill?token=abc123')).toBe('/signatures/fill/abc123');
    expect(resolveAppDeepLinkPath('https://app.grabdocs.com/fill?token=abc123')).toBe(
      '/signatures/fill/abc123',
    );
    expect(resolveAppDeepLinkPath('/fill?envelopeToken=env1')).toBe('/signatures/sign/token/env1');
    expect(resolveAppDeepLinkPath('/upload-to/linktok?r=recip')).toBe(
      '/upload-by-link?token=linktok&r=recip',
    );
  });
});
