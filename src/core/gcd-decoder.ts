import type { ConsentDecision, ConsentSignalName, GcdDecoded, GcdSignalState, GcsDecoded } from './types.js';

const GCD_CODE_TABLE: Record<string, Omit<GcdSignalState, 'code'>> = {
  l: { defaultState: 'not_set', updateState: 'not_set', effectiveState: 'not_set' },
  p: { defaultState: 'denied', updateState: 'not_set', effectiveState: 'denied' },
  q: { defaultState: 'denied', updateState: 'denied', effectiveState: 'denied' },
  r: { defaultState: 'denied', updateState: 'granted', effectiveState: 'granted' },
  t: { defaultState: 'granted', updateState: 'not_set', effectiveState: 'granted' },
  u: { defaultState: 'granted', updateState: 'denied', effectiveState: 'denied' },
  v: { defaultState: 'granted', updateState: 'granted', effectiveState: 'granted' },
  m: { defaultState: 'not_set', updateState: 'denied', effectiveState: 'denied' },
  n: { defaultState: 'not_set', updateState: 'granted', effectiveState: 'granted' }
};

const EMPTY_SIGNAL: GcdSignalState = {
  code: '',
  defaultState: 'not_set',
  updateState: 'not_set',
  effectiveState: 'not_set'
};

function makeEmptySignals(): Record<ConsentSignalName, GcdSignalState> {
  return {
    ad_storage: { ...EMPTY_SIGNAL },
    analytics_storage: { ...EMPTY_SIGNAL },
    ad_user_data: { ...EMPTY_SIGNAL },
    ad_personalization: { ...EMPTY_SIGNAL }
  };
}

export function decodeGcs(raw: string): GcsDecoded {
  const trimmed = (raw ?? '').trim();
  const match = /^G1([01])([01])$/.exec(trimmed);
  if (!match) {
    return {
      raw: trimmed,
      valid: false,
      ad_storage: 'not_set',
      analytics_storage: 'not_set',
      error: `Invalid gcs value "${trimmed}". Expected G100, G101, G110, or G111.`
    };
  }
  const toDecision = (bit: string): ConsentDecision => (bit === '1' ? 'granted' : 'denied');
  return {
    raw: trimmed,
    valid: true,
    ad_storage: toDecision(match[1]),
    analytics_storage: toDecision(match[2])
  };
}

/**
 * Decodes Google Consent Mode v2 `gcd` wire parameter.
 * Format: <2-digit version><ad_storage><sep><analytics_storage><sep><ad_user_data><sep><ad_personalization><trailing>
 * Example: 13p3p3p3p5l1 or 11r1r1r1r5
 */
export function decodeGcd(raw: string): GcdDecoded {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return {
      raw: trimmed,
      valid: false,
      signals: makeEmptySignals(),
      isV2Complete: false,
      error: 'Empty gcd parameter.'
    };
  }

  // Separator tokens between the 4 lowercase state codes may be digits (1/2/3)
  // or uppercase metadata flags emitted by live gtag.js CMP templates (e.g. "13p3pPp2p5l1").
  // Trailing metadata may start with a digit or letter (e.g. "5", "5l1", "l1").
  const pattern = /^(\d{2})([a-z])([0-9A-Z])([a-z])([0-9A-Z])([a-z])([0-9A-Z])([a-z])([0-9A-Za-z]*)?$/;
  const match = pattern.exec(trimmed);
  if (!match) {
    return {
      raw: trimmed,
      valid: false,
      signals: makeEmptySignals(),
      isV2Complete: false,
      error: `Malformed gcd string "${trimmed}".`
    };
  }

  const version = match[1];
  const codes = [
    match[2].toLowerCase(),
    match[4].toLowerCase(),
    match[6].toLowerCase(),
    match[8].toLowerCase()
  ];
  const trailing = match[9] ?? '';

  const unknownCodes = codes.filter((c) => !(c in GCD_CODE_TABLE));
  if (unknownCodes.length > 0) {
    return {
      raw: trimmed,
      valid: false,
      version,
      trailing,
      signals: makeEmptySignals(),
      isV2Complete: false,
      error: `Unknown gcd state code(s): ${unknownCodes.join(', ')}.`
    };
  }

  const decodeSlot = (code: string): GcdSignalState => ({
    code,
    ...GCD_CODE_TABLE[code]
  });

  const signals: Record<ConsentSignalName, GcdSignalState> = {
    ad_storage: decodeSlot(codes[0]),
    analytics_storage: decodeSlot(codes[1]),
    ad_user_data: decodeSlot(codes[2]),
    ad_personalization: decodeSlot(codes[3])
  };

  const isV2Complete =
    signals.ad_storage.code !== 'l' &&
    signals.analytics_storage.code !== 'l' &&
    signals.ad_user_data.code !== 'l' &&
    signals.ad_personalization.code !== 'l';

  return {
    raw: trimmed,
    valid: true,
    version,
    trailing,
    signals,
    isV2Complete
  };
}

export function isKnownGcdCode(code: string): boolean {
  return code.toLowerCase() in GCD_CODE_TABLE;
}
