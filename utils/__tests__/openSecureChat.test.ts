import {
  CHATGD_SHEET_OPEN_OWNER,
  USER_CHAT_OPEN_OWNER,
  clearOpenSecureChatOwner,
  getOpenSecureChatId,
  isViewingOpenSecureChat,
  parseSecureChatId,
  resetOpenSecureChatClaims,
  setOpenSecureChatId,
  shouldShowSecureChatBanner,
} from '../openSecureChat';

jest.mock('react-native', () => ({
  DeviceEventEmitter: { emit: jest.fn() },
}));

describe('secure chat banner visibility', () => {
  beforeEach(() => {
    resetOpenSecureChatClaims();
  });

  it('hides the banner when that conversation is already open', () => {
    expect(shouldShowSecureChatBanner(12, 12)).toBe(false);
  });

  it('shows the banner when a different conversation is open', () => {
    expect(shouldShowSecureChatBanner(12, 9)).toBe(true);
  });

  it('shows the banner when no conversation is open', () => {
    expect(shouldShowSecureChatBanner(12, null)).toBe(true);
  });

  it('parses chat ids from push payloads', () => {
    expect(parseSecureChatId('44')).toBe(44);
    expect(parseSecureChatId(0)).toBeNull();
    expect(parseSecureChatId('abc')).toBeNull();
  });

  it('keeps the underlying open chat after the ChatGD sheet closes', () => {
    setOpenSecureChatId(12, USER_CHAT_OPEN_OWNER);
    setOpenSecureChatId(null, CHATGD_SHEET_OPEN_OWNER);
    expect(getOpenSecureChatId()).toBeNull();
    clearOpenSecureChatOwner(CHATGD_SHEET_OPEN_OWNER);
    expect(getOpenSecureChatId()).toBe(12);
    expect(shouldShowSecureChatBanner(12, getOpenSecureChatId())).toBe(false);
  });

  it('treats a chat as viewed only while its owner claim is on top', () => {
    setOpenSecureChatId(12, USER_CHAT_OPEN_OWNER);
    expect(isViewingOpenSecureChat(12)).toBe(true);
    setOpenSecureChatId(null, CHATGD_SHEET_OPEN_OWNER);
    expect(isViewingOpenSecureChat(12)).toBe(false);
    clearOpenSecureChatOwner(CHATGD_SHEET_OPEN_OWNER);
    expect(isViewingOpenSecureChat('12')).toBe(true);
  });
});
