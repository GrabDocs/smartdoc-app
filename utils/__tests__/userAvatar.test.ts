import {
  avatarInitials,
  avatarLabelFromEmailHeader,
  otherChatParticipant,
  personFromEmailHeader,
} from '../userAvatar';

describe('avatarInitials', () => {
  it('uses first and last name', () => {
    expect(avatarInitials({ firstName: 'GrabDocs', lastName: 'Francis' })).toBe('GF');
    expect(avatarInitials({ first_name: 'Izuchukwu', last_name: 'Frank' })).toBe('IF');
  });

  it('never puts an email address in the avatar', () => {
    const initials = avatarInitials({ email: 'francis.client@example.com' });
    expect(initials.includes('@')).toBe(false);
    expect(initials).toBe('FC');
    expect(avatarInitials('Pat Lee <pat.lee@example.com>')).toBe('PL');
    expect(avatarLabelFromEmailHeader('nobody@example.com').includes('@')).toBe(false);
  });
});

describe('personFromEmailHeader', () => {
  it('prefers the display name over the address', () => {
    const person = personFromEmailHeader('Jane Smith <jane@example.com>');
    expect(person && typeof person !== 'string' ? person.name : '').toBe('Jane Smith');
    expect(avatarInitials(person)).toBe('JS');
  });
});

describe('otherChatParticipant', () => {
  it('skips the current user', () => {
    const other = otherChatParticipant(
      [
        { user_id: 1, user: { id: 1, firstName: 'Me', lastName: 'User' } },
        { user_id: 2, user: { id: 2, firstName: 'Jane', lastName: 'Smith' } },
      ],
      1,
    );
    expect(avatarInitials(other)).toBe('JS');
  });
});
