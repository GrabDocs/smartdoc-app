import { maskTranscriptPhones } from '../phoneUtils';

describe('maskTranscriptPhones', () => {
  test('leaves written and local phone numbers visible in a transcript', () => {
    expect(maskTranscriptPhones('Call +15551234567 or (555) 123-4567')).toContain('5551234567');
    expect(maskTranscriptPhones('Call +15551234567 or (555) 123-4567')).toContain('(555) 123-4567');
  });
});
