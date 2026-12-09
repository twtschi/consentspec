import { describe, expect, it } from 'vitest';
import { decodeGcd, decodeGcs, isKnownGcdCode } from '../../src/core/gcd-decoder.js';
import golden from '../fixtures/gcd-golden-vectors.json' with { type: 'json' };

describe('GCS & GCD Golden Test Vectors', () => {
  it('decodes all gcs golden vectors accurately', () => {
    for (const vec of golden.gcsVectors) {
      const res = decodeGcs(vec.raw);
      expect(res.valid).toBe(vec.valid);
      expect(res.ad_storage).toBe(vec.ad_storage);
      expect(res.analytics_storage).toBe(vec.analytics_storage);
    }
  });

  it('decodes complete 9-code gcd matrix and mixed vectors accurately', () => {
    for (const vec of golden.gcdVectors) {
      const res = decodeGcd(vec.raw);
      expect(res.valid, vec.name).toBe(vec.valid);
      expect(res.version, vec.name).toBe(vec.version);
      expect(res.isV2Complete, vec.name).toBe(vec.isV2Complete);
      expect(res.signals, vec.name).toEqual(vec.expected);
    }
  });

  it('rejects malformed or unknown-code gcd strings safely', () => {
    for (const bad of golden.invalidGcdVectors) {
      const res = decodeGcd(bad);
      expect(res.valid, `expected invalid for "${bad}"`).toBe(false);
      expect(res.isV2Complete).toBe(false);
      expect(res.error).toBeTruthy();
    }
  });

  it('recognizes all 9 documented gcd codes', () => {
    for (const code of ['l', 'p', 'q', 'r', 't', 'u', 'v', 'm', 'n']) {
      expect(isKnownGcdCode(code)).toBe(true);
    }
    expect(isKnownGcdCode('z')).toBe(false);
  });

  it('WARNING-2: accepts letter-prefixed trailing metadata such as 13p3p3p3pl1 while rejecting invalid symbols', () => {
    const res = decodeGcd('13p3p3p3pl1');
    expect(res.valid).toBe(true);
    expect(res.version).toBe('13');
    expect(res.trailing).toBe('l1');
    expect(res.isV2Complete).toBe(true);
    expect(res.signals.ad_storage.effectiveState).toBe('denied');
    expect(res.signals.ad_personalization.effectiveState).toBe('denied');

    const badPunct = decodeGcd('13p3p3p3p!@#');
    expect(badPunct.valid).toBe(false);
  });
});
