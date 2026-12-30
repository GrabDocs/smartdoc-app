import {
  officeApiStatus,
  officeCallMediaLabel,
  officeUnavailableMessage,
  readableEmailBody,
} from '../assistOfficeUi';

describe('office assistant mobile helpers', () => {
  test('maps recording and transcript state to a list label', () => {
    expect(officeCallMediaLabel({ has_transcript: true, recording_status: 'stored' })).toBe('Recorded');
    expect(officeCallMediaLabel({ has_transcript: true, recording_status: 'not_recorded' })).toBe('Transcript');
    expect(officeCallMediaLabel({ recording_status: 'pending' })).toBe('Saving recording');
  });

  test('explains office API failures', () => {
    expect(officeApiStatus({ response: { status: 403 } })).toBe(403);
    expect(officeUnavailableMessage(403)).toContain('office admins');
    expect(officeUnavailableMessage(403, 'home', 'Office Assistant is not enabled')).toContain('not set up');
    expect(officeUnavailableMessage(404)).toContain('not set up');
    expect(officeUnavailableMessage(404, 'call', 'Not found')).toBe('Call not found.');
    expect(officeUnavailableMessage(404, 'sms', 'Not found')).toBe('SMS thread not found.');
  });

  test('strips simple email markup', () => {
    expect(readableEmailBody('<p>Hello&nbsp;there</p>')).toBe('Hello there');
  });
});
