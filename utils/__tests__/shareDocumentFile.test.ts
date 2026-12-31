import * as Sharing from 'expo-sharing';
import { shareDocumentFile } from '../shareDocumentFile';

const mockState = { body: '', name: '', downloaded: false };

jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  getInfoAsync: async () => ({ exists: mockState.downloaded, size: mockState.body.length }),
  readAsStringAsync: async () => btoa(mockState.body.slice(0, 16)),
  downloadAsync: async (_url: string, uri: string) => {
    mockState.downloaded = true;
    return { status: 200, uri };
  },
  deleteAsync: async () => {
    mockState.downloaded = false;
  },
  moveAsync: async () => {},
}));
jest.mock('react-native', () => ({ Alert: {}, Platform: { OS: 'android' }, Share: {} }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: jest.fn(async () => {}) }));
jest.mock('../../constants/Config', () => ({ API_BASE_URL: 'https://api', STORAGE_KEYS: { AUTH_TOKEN: 't' } }));
jest.mock('../storage', () => ({ secureStorage: { getItem: async () => 'token' } }));
jest.mock('../../services/api', () => ({
  apiClient: { downloadFile: async () => ({ url: 'https://api/dl', filename: mockState.name }) },
}));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockState.downloaded = false;
});
afterEach(() => jest.useRealTimers());

test('shares an RTF document', async () => {
  Object.assign(mockState, { name: 'letter.rtf', body: '{\\rtf1\\ansi\\deff0 hello}' });
  await shareDocumentFile(1, 'letter.rtf');
  expect(Sharing.shareAsync).toHaveBeenCalledWith(
    expect.stringMatching(/letter\.rtf$/),
    expect.objectContaining({ mimeType: 'application/rtf' }),
  );
});

test('still rejects a JSON error saved under another extension', async () => {
  Object.assign(mockState, { name: 'letter.docx', body: '{"error":"nope"}' });
  await expect(shareDocumentFile(2, 'letter.docx')).rejects.toThrow(/Could not download/);
});
