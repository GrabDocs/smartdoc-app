import {
  headerValue,
  isExpiredSignedViewLink,
  mobileViewKind,
  signedViewLink,
  signedViewReturnedLoginPage,
  textViewHtml,
  withoutPreviewWait,
  withShortPreviewWait,
  withViewport,
} from '../mobileFileViewContent';

test('detects content from bytes before the declared type', () => {
  expect(mobileViewKind('application/octet-stream', '%PDF-1.7', 'Document')).toBe('pdf');
  expect(mobileViewKind('application/pdf', '%PDF-1.7', 'a.docx')).toBe('pdf');
  expect(mobileViewKind('application/octet-stream', '\x89PNG\r\n')).toBe('image');
  expect(mobileViewKind('text/html; charset=utf-8', '<!DOCTYPE', 'a.docx')).toBe('html');
  expect(mobileViewKind('text/plain', 'hello')).toBe('text');
  expect(mobileViewKind('application/octet-stream', 'hello', 'notes.txt')).toBe('text');
  expect(mobileViewKind('application/octet-stream', 'PK', 'a.docx')).toBe('other');
});

test('rtf is offered for download', () => {
  expect(mobileViewKind('text/rtf', '{\\rtf1\\ansi', 'a.rtf')).toBe('other');
});

test('reads the expiry of signed view links', () => {
  const now = 1_800_000_000_000;
  const token = (exp: number) => btoa(`abc_-|${exp}|9`).replace(/=+$/, '');
  const path = (exp: number) => `https://api.x.com/api/v1/web/files/12/v/${token(exp)}`;
  const query = (exp: number) => `https://api.x.com/api/v1/mobile/files/12/view?sig=s&exp=${exp}&uid=9`;
  for (const make of [path, query]) {
    expect(isExpiredSignedViewLink(make(1_799_999_000), 12, now)).toBe(true);
    expect(isExpiredSignedViewLink(make(1_800_009_000), 12, now)).toBe(false);
    expect(signedViewLink(make(1_799_999_000), 13)).toBeNull();
  }
  expect(signedViewLink('https://api.x.com/api/v1/assist/files/12?token=t', 12)).toBeNull();
  expect(signedViewLink('https://api.x.com/api/v1/web/files/12/view?original=1', 12)).toBeNull();
});

test('treats a login page from a signed view link as a rejected link', () => {
  const signed = 'https://api.x.com/api/v1/web/files/12/v/abc';
  expect(signedViewReturnedLoginPage(signed, 'text/html; charset=utf-8', '<!DOCTYPE html><html>login', 'quote.pdf')).toBe(true);
  expect(signedViewReturnedLoginPage(signed, 'application/pdf', '%PDF-1.7', 'quote.pdf')).toBe(false);
  expect(signedViewReturnedLoginPage(signed, 'text/html', '<html>', 'notes.html')).toBe(false);
  expect(signedViewReturnedLoginPage('https://api.x.com/api/v1/web/files/12/view', 'text/html', '<html>', 'quote.pdf')).toBe(true);
  expect(signedViewReturnedLoginPage('https://api.x.com/api/v1/assist/files/12?token=t', 'text/html', '<html>', 'quote.pdf')).toBe(false);
});

test('helpers', () => {
  expect(withoutPreviewWait('https://x/view?sig=1&preview_wait=short')).toBe('https://x/view?sig=1&preview_wait=none');
  expect(withoutPreviewWait('https://x/a?token=t')).toBe('https://x/a?token=t');
  expect(withShortPreviewWait('https://x/view')).toBe('https://x/view?preview_wait=short');
  expect(withShortPreviewWait('https://x/view?sig=1')).toBe('https://x/view?sig=1&preview_wait=short');
  expect(headerValue({ 'Content-Type': 'a' }, 'content-type')).toBe('a');
  expect(textViewHtml('<b>')).toContain('&lt;b&gt;');
  expect(withViewport('<html><head></head></html>')).toContain('viewport');
});
