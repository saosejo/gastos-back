const User = require('../models/user');

describe('User model', () => {
  const user = () => new User({ email: 'a@example.com', password: '$2a$10$hash' });

  it('keeps the password hash on the document for login', () => {
    expect(user().password).toBe('$2a$10$hash');
  });

  it('never includes the password hash in JSON', () => {
    expect(user().toJSON()).not.toHaveProperty('password');
    expect(JSON.parse(JSON.stringify(user()))).not.toHaveProperty('password');
  });

  it('still includes the other fields in JSON', () => {
    expect(user().toJSON()).toMatchObject({ email: 'a@example.com' });
  });
});
