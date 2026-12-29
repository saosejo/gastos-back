// The one validator of expense input, which routes and other services share.
const { readExpenseValues } = require('../service/expenses');
const { validAmounts, invalidAmounts, validDates, invalidDates } = require('./expenseCases');

describe('readExpenseValues', () => {
  const read = (changes) => readExpenseValues({ amount: 12.5, date: '2025-03-15', ...changes });
  const amountError = { status: 400, message: 'A valid amount is required' };
  const dateError = { status: 400, message: expect.stringMatching(/date/i) };

  it.each(validAmounts)('reads the amount %p as %p', (amount, expected) => {
    const result = read({ amount });

    expect(result.status).toBeUndefined();
    expect(result.amount).toBe(expected);
  });

  it.each([...invalidAmounts, 0, '', null, undefined, NaN, Infinity].map((v) => [v]))(
    'refuses the amount %p',
    (amount) => {
      expect(read({ amount })).toEqual(amountError);
    }
  );

  it.each(validDates)('reads the date %p as noon UTC of that day', (date) => {
    const result = read({ date });

    expect(result.status).toBeUndefined();
    expect(result.date).toEqual(new Date(`${date}T12:00:00.000Z`));
  });

  it.each(invalidDates.map((v) => [v]))('refuses the date %p', (date) => {
    expect(read({ date })).toEqual(dateError);
  });

  // Whether a date is required is the caller's rule: creating defaults to now, editing needs one.
  it.each([[undefined], [null], ['']])('does not refuse an absent date (%p)', (date) => {
    const result = read({ date });

    expect(result.status).toBeUndefined();
    expect(result.amount).toBe(12.5);
  });
});
