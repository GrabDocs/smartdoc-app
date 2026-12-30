import { createTaskHref } from '../createTaskHref';

describe('createTaskHref', () => {
  it('keeps the email source on the create-task route', () => {
    expect(createTaskHref({ source_type: 'email_thread', source_id: 42 })).toEqual({
      pathname: '/tasks/create',
      params: { source_type: 'email_thread', source_id: '42' },
    });
  });

  it('opens a blank create screen when there is no source item', () => {
    expect(createTaskHref({})).toEqual({
      pathname: '/tasks/create',
      params: {},
    });
  });
});
