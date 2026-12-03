import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  buildOtpauthUrl,
  formatTotpSecret,
  generateTotp,
  generateTotpSecret,
  verifyTotp,
} from '../totp';

// RFC 6238 appendix B: the ASCII secret "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890', 'utf8'));

describe('totp', () => {
  it('matches the RFC 6238 SHA-1 test vectors', () => {
    const vectors: Array<[number, string]> = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [seconds, expected] of vectors) {
      const counter = Math.floor(seconds / 30);
      expect(generateTotp(RFC_SECRET, counter, 8)).toBe(expected);
    }
  });

  it('round-trips base32 and ignores padding and whitespace', () => {
    const bytes = Buffer.from('legal-research-assistant');
    const encoded = base32Encode(bytes);
    expect(base32Decode(encoded)).toEqual(bytes);
    expect(base32Decode(`${encoded.slice(0, 8)} ${encoded.slice(8)}`)).toEqual(bytes);
    expect(() => base32Decode('not base32!')).toThrow();
  });

  it('generates a 32-character base32 secret', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateTotpSecret()).not.toBe(secret);
  });

  it('accepts the current step and one adjacent step, but not distant ones', () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const current = generateTotp(secret, Math.floor(now / 1000 / 30));

    expect(verifyTotp(current, secret, { at: now })).toBe(true);
    expect(verifyTotp(current, secret, { at: now + 30_000 })).toBe(true);
    expect(verifyTotp(current, secret, { at: now + 31_000 })).toBe(true);
    expect(verifyTotp(current, secret, { at: now + 90_000 })).toBe(false);
    expect(verifyTotp('12345', secret, { at: now })).toBe(false);
    expect(verifyTotp('abcdef', secret, { at: now })).toBe(false);
  });

  it('builds an otpauth URL with encoded label and issuer', () => {
    const secret = generateTotpSecret();
    const url = buildOtpauthUrl({ secret, accountName: 'adv@chambers.in', issuer: 'Legal Research Assistant' });
    expect(url.startsWith('otpauth://totp/Legal%20Research%20Assistant:adv%40chambers.in?')).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get('secret')).toBe(secret);
    expect(params.get('issuer')).toBe('Legal Research Assistant');
    expect(params.get('digits')).toBe('6');
    expect(params.get('period')).toBe('30');
  });

  it('formats a secret in groups of four for manual entry', () => {
    expect(formatTotpSecret('ABCDEFGH')).toBe('ABCD EFGH');
  });
});
