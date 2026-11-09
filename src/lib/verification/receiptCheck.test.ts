import { describe, expect, it } from 'vitest';
import { compareReceipt, parseReceipt, referenceHashOf, type ReceiptExpectation } from './receiptCheck';

const DAY = 86_400_000;
const now = new Date('2026-11-09T12:00:00Z');
const expected: ReceiptExpectation = {
  amount: 10,
  cardNumber: '4169 7388 1111 1234',
  cardholder: 'Aysel Məmmədova',
  notBefore: new Date(now.getTime() - 10 * DAY),
  notAfter: new Date(now.getTime() + DAY),
};

const reading = (overrides: Record<string, unknown> = {}) =>
  parseReceipt(
    JSON.stringify({
      documentType: 'PAYMENT_RECEIPT',
      transactionStatus: 'SUCCESS',
      amount: 10,
      currency: 'AZN',
      transactionDate: '2026-11-08',
      recipientCard: '4169 73** **** 1234',
      recipientName: 'AYSEL M.',
      reference: '600123456789',
      legible: true,
      signsOfEditing: false,
      ...overrides,
    }),
  );

describe('parseReceipt', () => {
  it('reads an answer wrapped in prose and code fences', () => {
    const raw = 'Here you go:\n```json\n{"documentType":"PAYMENT_RECEIPT","amount":"10,00","legible":true}\n```';
    expect(parseReceipt(raw)).toMatchObject({ documentType: 'PAYMENT_RECEIPT', amount: 10, legible: true, signsOfEditing: true });
  });

  it('returns null for something that is not JSON', () => {
    expect(parseReceipt('I cannot read this image.')).toBeNull();
  });
});

describe('compareReceipt', () => {
  it('approves a complete match', () => {
    expect(compareReceipt(reading(), expected)).toEqual({
      outcome: 'APPROVE',
      codes: [],
      referenceHash: referenceHashOf('600123456789'),
    });
  });

  it('accepts the manat sign and an overpayment', () => {
    expect(compareReceipt(reading({ currency: '₼', amount: 30 }), expected).outcome).toBe('APPROVE');
  });

  it.each([
    [{ amount: 9.5 }, 'AMOUNT_TOO_LOW'],
    [{ currency: 'USD' }, 'CURRENCY_MISMATCH'],
    [{ transactionStatus: 'PENDING' }, 'STATUS_NOT_SUCCESS'],
    [{ transactionDate: '2026-10-01' }, 'DATE_OUT_OF_RANGE'],
    [{ transactionDate: null }, 'DATE_UNREADABLE'],
    [{ recipientCard: '**** 9999' }, 'RECIPIENT_MISMATCH'],
    [{ recipientCard: null }, 'RECIPIENT_UNREADABLE'],
    [{ recipientName: 'Rəşad Quliyev' }, 'RECIPIENT_NAME_MISMATCH'],
    [{ reference: 'N/A' }, 'REFERENCE_UNREADABLE'],
    [{ documentType: 'OTHER' }, 'NOT_A_RECEIPT'],
    [{ signsOfEditing: true }, 'RECEIPT_EDITED'],
    [{ legible: 'yes' }, 'RECEIPT_ILLEGIBLE'],
  ])('flags %o as %s', (overrides, code) => {
    const result = compareReceipt(reading(overrides), expected);
    expect(result.outcome).toBe('FLAG');
    expect(result.codes).toContain(code);
  });

  it('flags everything when the payment card is not configured', () => {
    expect(compareReceipt(reading(), { ...expected, cardNumber: null }).codes).toEqual(['RECEIPT_CONFIG_MISSING']);
  });

  it('flags an unparsable answer', () => {
    expect(compareReceipt(null, expected)).toEqual({ outcome: 'FLAG', codes: ['RECEIPT_UNPARSABLE'], referenceHash: null });
  });

  it('hashes references independent of spacing and case', () => {
    expect(referenceHashOf('rrn 6001-2345')).toBe(referenceHashOf('RRN60012345'));
  });
});
