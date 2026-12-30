import { maskTranscriptPhones } from '../phoneUtils';

describe('maskTranscriptPhones', () => {
  test('masks written and local phone numbers in a transcript', () => {
    expect(maskTranscriptPhones('Call +15551234567 or (555) 123-4567')).toContain('***-***-4567');
    expect(maskTranscriptPhones('Call +15551234567 or (555) 123-4567')).not.toContain('5551234567');
  });
});
