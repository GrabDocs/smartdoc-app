import {
  describeMobileFileViewError,
  isConvertedPreviewFile,
  mobileDownloadFailureMessage,
  parseMobileFileViewErrorPayload,
} from '../mobileFileViewError';

const fromBody = (status: number, body: object, filename?: string) =>
  describeMobileFileViewError({
    ...parseMobileFileViewErrorPayload(JSON.stringify({ success: false, ...body })),
    status,
    filename,
  });

describe('describeMobileFileViewError', () => {
  test('uses the blocked-file reason from the server', () => {
    expect(
      describeMobileFileViewError({
        status: 403,
        scanStatus: 'blocked',
        message: 'This file was blocked because it may be harmful.',
      }),
    ).toEqual({
      message: 'This file was blocked because it may be harmful.',
      offerDownload: false,
      offerRetry: false,
      waiting: false,
    });
  });

  test('keeps the security-check message and allows retry', () => {
    const e = describeMobileFileViewError({ status: 423, message: 'File uploaded. Security check in progress.' });
    expect(e.message).toBe('File uploaded. Security check in progress.');
    expect(e.offerDownload).toBe(false);
    expect(e.offerRetry).toBe(true);
  });

  test('offers download for files that only cannot be previewed', () => {
    expect(fromBody(403, { risk_verdict: 'suspicious', can_download: true }).offerDownload).toBe(true);
    expect(fromBody(403, { risk_verdict: 'suspicious' }).offerDownload).toBe(true);
    expect(fromBody(403, { message: 'This attachment cannot be previewed' }).offerDownload).toBe(true);
    expect(fromBody(403, { risk_verdict: 'dangerous', can_download: false }).offerDownload).toBe(false);
    expect(fromBody(403, { error_code: 'UNAUTHORIZED_ACCESS' }).offerDownload).toBe(false);
  });

  test('separates pending previews from unavailable ones', () => {
    const pending = fromBody(422, { error_code: 'PREVIEW_UNAVAILABLE', preview_pending: true }, 'a.docx');
    expect(pending).toMatchObject({ offerRetry: true, offerDownload: true, waiting: true });
    expect(pending.message).toMatch(/still being prepared/);

    const sheet = fromBody(422, { error_code: 'PREVIEW_UNAVAILABLE' }, 'a.xlsx');
    expect(sheet).toMatchObject({ offerRetry: false, offerDownload: true });
    expect(sheet.message).not.toMatch(/not ready/);
  });

  test('offers retry and download after server and network errors', () => {
    for (const status of [500, 504, undefined]) {
      expect(describeMobileFileViewError({ status })).toMatchObject({ offerRetry: true, offerDownload: true });
    }
    expect(describeMobileFileViewError({ status: 404 })).toMatchObject({ offerRetry: false, offerDownload: false });
  });

  test('offers only download when the device cannot render the file', () => {
    expect(describeMobileFileViewError({ unrenderable: true, filename: 'a.pdf' })).toMatchObject({
      offerRetry: false,
      offerDownload: true,
    });
  });

  test('recognizes converted documents', () => {
    expect(isConvertedPreviewFile('Plan.DOCX')).toBe(true);
    expect(isConvertedPreviewFile('plan.pdf')).toBe(false);
  });
});

describe('parseMobileFileViewErrorPayload', () => {
  test('reads a blocked-file JSON body', () => {
    expect(
      parseMobileFileViewErrorPayload(
        JSON.stringify({
          success: false,
          message: 'This file was blocked because it may be harmful.',
          scan_status: 'blocked',
        }),
      ),
    ).toEqual({
      message: 'This file was blocked because it may be harmful.',
      scanStatus: 'blocked',
      errorCode: null,
    });
  });

  test('ignores ordinary file text', () => {
    expect(parseMobileFileViewErrorPayload('hello')).toBeNull();
  });
});

describe('mobileDownloadFailureMessage', () => {
  test('maps a locked download to the security-check message', () => {
    expect(mobileDownloadFailureMessage(new Error('Download failed (HTTP 423). Try again.'))).toBe(
      'File uploaded. Security check in progress.',
    );
  });
});
