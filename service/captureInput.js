// Turns the body a phone sends into the fields of a capture. One odd value never
// loses a payment: only a body that is not a capture at all is refused.
const crypto = require('crypto');

const TEXT_LIMITS = { text: 1000, merchant: 200, source: 50, eventId: 200, occurredAt: undefined };

const isBlank = (value) =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** The values that were sent, without absent and blank ones; or why they are refused. */
function readValues(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { error: 'The body must be a JSON object' };
  }

  const values = {};
  for (const [field, limit] of Object.entries(TEXT_LIMITS)) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') return { error: `${field} must be a string` };
    if (value.length > limit) return { error: `${field} must be at most ${limit} characters` };
    if (!isBlank(value)) values[field] = value;
  }

  const { amount } = body;
  if (!isBlank(amount)) {
    if (typeof amount !== 'string' && typeof amount !== 'number') {
      return { error: 'amount must be a number or a string' };
    }
    values.amount = amount;
  }

  if (isBlank(values.amount) && !values.merchant && !values.text) {
    return { error: 'Send at least one of amount, merchant or text' };
  }
  return { values };
}

// Canadian and US dollars. A US amount is not converted, so its raw value is also
// kept in the text. Any other currency is left for the user to convert.
const US_CURRENCY = String.raw`US\$|USD`;
const CURRENCY = String.raw`(?:${US_CURRENCY}|CA\$|C\$|CAD|\$)`;
const IN_US_DOLLARS = new RegExp(US_CURRENCY);
// At most two decimals, and no thousands separators: "1,234" could be either.
// Spaces are matched only beside a marker, so no two parts can take the same ones:
// a pattern where they can takes far too long on a long run of spaces.
const AMOUNT = new RegExp(String.raw`^(?:${CURRENCY}\s*)?(\d+(?:[.,]\d{1,2})?)(?:\s*${CURRENCY})?$`);
// Longer than any amount; such a value is not even matched.
const AMOUNT_LENGTH_LIMIT = 40;

/** A positive number, or null when the value cannot be read without guessing. */
function parseAmount(value) {
  let number = value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const match = trimmed.length <= AMOUNT_LENGTH_LIMIT && AMOUNT.exec(trimmed);
    if (!match) return null;
    number = Number(match[1].replace(',', '.'));
  }
  return Number.isFinite(number) && number > 0 ? number : null;
}

const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2})(?::(\d{2})(?::(\d{2})(\.\d+)?)?)?(Z|([+-])(\d{2}):?(\d{2}))?)?$/;

/**
 * Reads an ISO 8601 string. `occurredAt` needs an offset, since the instant is
 * unknown without one; `occurredOn` needs a local offset, not Z.
 */
function parseTime(value) {
  const unknown = { occurredAt: null, occurredOn: null, toTheSecond: false };
  const match = ISO_TIME.exec(value ?? '');
  if (!match) return unknown;

  const [, year, month, day, hour, minute, second, fraction, zone, sign, zoneHour, zoneMinute] = match;
  const [h, m, s] = [hour, minute, second].map((part) => Number(part ?? 0));
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), h, m, s));
  // Date.UTC rolls 30 February over to March; such a date is not one.
  const exists = date.toISOString().startsWith(`${year}-${month}-${day}T`);
  if (!exists || h > 23 || m > 59 || s > 59 || Number(zoneHour ?? 0) > 23 || Number(zoneMinute ?? 0) > 59) {
    return unknown;
  }

  const toTheSecond = second !== undefined && h + m + s > 0;
  if (!zone) return { ...unknown, toTheSecond };

  const offsetMinutes = sign ? (sign === '-' ? -1 : 1) * (Number(zoneHour) * 60 + Number(zoneMinute)) : 0;
  const milliseconds = fraction ? Math.floor(Number(fraction) * 1000) : 0;
  return {
    occurredAt: new Date(date.getTime() + milliseconds - offsetMinutes * 60 * 1000),
    occurredOn: sign ? `${year}-${month}-${day}` : null,
    toTheSecond,
  };
}

/**
 * The text with the raw amount added, still within its limit. Room is made
 * by shortening the sender's text; the amount is cut only if it cannot fit alone.
 */
function withRawAmount(text = '', amount) {
  const note = `Amount: ${amount}`.slice(0, TEXT_LIMITS.text);
  const room = TEXT_LIMITS.text - note.length - 1;
  return text && room > 0 ? `${text.slice(0, room)}\n${note}` : note;
}

/** The same for two requests only if every value is the same, as received. */
function hashPayload(values) {
  const parts = ['amount', ...Object.keys(TEXT_LIMITS)].map((field) =>
    (field in values ? [typeof values[field], String(values[field])] : null));
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/**
 * Returns `{ error }` for a body to refuse, otherwise `{ fields }` to store.
 * `fields.payloadHash` is set only when a repeat of the body can be a retry:
 * its time is precise to the second and is not midnight.
 */
function parseCapture(body) {
  const { values, error } = readValues(body);
  if (error) return { error };

  const { amount: rawAmount, occurredAt: rawTime, text, ...fields } = values;
  const amount = rawAmount === undefined ? null : parseAmount(rawAmount);
  const { toTheSecond, ...time } = parseTime(rawTime);
  const keepsRawAmount = rawAmount !== undefined && (amount === null || IN_US_DOLLARS.test(rawAmount));

  return {
    fields: {
      ...fields,
      ...time,
      amount,
      text: keepsRawAmount ? withRawAmount(text, rawAmount) : text,
      ...(toTheSecond && { payloadHash: hashPayload(values) }),
    },
  };
}

module.exports = { parseCapture };
