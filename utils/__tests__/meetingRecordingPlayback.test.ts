jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: '/tmp/',
  documentDirectory: '/tmp/',
  EncodingType: { Base64: 'base64' },
  getInfoAsync: jest.fn(),
  readAsStringAsync: jest.fn(),
  deleteAsync: jest.fn(),
  downloadAsync: jest.fn(),
  moveAsync: jest.fn(),
}));
jest.mock('../storage', () => ({
  secureStorage: { getItem: jest.fn() },
}));
jest.mock('../../services/errorLogger', () => ({
  errorLogger: { logError: jest.fn() },
}));
jest.mock('../../constants/Config', () => ({
  API_BASE_URL: 'https://api.example',
  STORAGE_KEYS: { AUTH_TOKEN: 'token' },
}));

import { audioExtensionFromMagic, isAssistAudioUrl, withAssistPlaybackToken } from '../meetingRecordingPlayback';

describe('assist recording playback helpers', () => {
  test('recognizes Assist audio endpoints', () => {
    expect(isAssistAudioUrl('https://api.example/api/v1/assist/calls/12/audio?token=abc')).toBe(true);
    expect(isAssistAudioUrl('https://api.example/api/v1/assist/office/calls/4/audio?token=abc')).toBe(true);
    expect(isAssistAudioUrl('https://api.example/api/v1/video/recording/4/stream')).toBe(false);
  });

  test('sniffs wav and mp3 cache extensions', () => {
    const wav = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45];
    const mp3 = [0x49, 0x44, 0x33, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(audioExtensionFromMagic(wav)).toBe('wav');
    expect(audioExtensionFromMagic(mp3)).toBe('mp3');
  });

  test('replaces a short-lived Assist token with the current login token', () => {
    expect(
      withAssistPlaybackToken('https://api.example/api/v1/assist/calls/12/audio?token=short', 'jwt.token.value'),
    ).toBe('https://api.example/api/v1/assist/calls/12/audio?token=jwt.token.value');
    expect(
      withAssistPlaybackToken(
        'https://api.example/api/v1/assist/calls/12/audio?token=short&owner_user_id=9',
        'jwt.token.value',
      ),
    ).toBe('https://api.example/api/v1/assist/calls/12/audio?owner_user_id=9&token=jwt.token.value');
  });
});
