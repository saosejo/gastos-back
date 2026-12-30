/** Amounts and dates that creating an expense, editing it and the validator must all agree on. */

/** `[sent, stored]`. The frontend sends numbers; numeric text has always been taken too. */
const validAmounts = [
  [12.5, 12.5],
  [0.01, 0.01],
  [1000000, 1000000],
  ['12.5', 12.5],
  ['12', 12],
];

/** Present, but not a finite number above 0. */
const invalidAmounts = [
  '12abc', '12,5', 'abc', '   ', 'NaN', 'Infinity', '1e400',
  '0', '-0', '-3', -3,
  true, [5], ['12'], { value: 5 },
  // Text that is a number to JavaScript, but not plain digits with an optional decimal part
  '1e3', '1E3', '0x10', '0b11', '0o7', ' 12 ', ' 12', '12 ', '12\n', '\t12', '+12', '.5', '12.', '1_000', '1,000',
];

/** Real calendar days written `YYYY-MM-DD`. */
const validDates = ['2025-03-15', '2025-01-01', '2025-12-31', '2024-02-29', '2000-02-29'];

/** Present, but not a real `YYYY-MM-DD`. */
const invalidDates = [
  // Days that do not exist
  '2026-02-30', '2025-02-29', '1900-02-29', '2025-04-31', '2025-13-01', '2025-00-10', '2025-01-00',
  // Other ways of writing a date
  '2025-3-15', '15/03/2025', '2025/03/15', '20250315', '+002025-03-15', '2025-03',
  '2025-03-15T10:00:00Z', '2025-03-15T12:00:00.000Z', ' 2025-03-15', '2025-03-15 ', 'soon',
  // Not text
  20250315, 1741996800000, 0, false, true, ['2025-03-15'], { date: '2025-03-15' },
];

module.exports = { validAmounts, invalidAmounts, validDates, invalidDates };
