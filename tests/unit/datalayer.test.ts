import { describe, expect, it } from 'vitest';
import { analyzeDataLayerConsent } from '../../src/core/datalayer.js';
import type { DataLayerRecord } from '../../src/core/types.js';

describe('DataLayer Consent Timeline Analyzer', () => {
  it('passes when consent default with all 4 v2 signals precedes gtm.js', () => {
    const records: DataLayerRecord[] = [
      {
        index: 0,
        timestamp: 100,
        kind: 'consent',
        command: 'consent',
        subcommand: 'default',
        payload: {
          ad_storage: 'denied',
          analytics_storage: 'denied',
          ad_user_data: 'denied',
          ad_personalization: 'denied'
        },
        raw: []
      },
      {
        index: 1,
        timestamp: 120,
        kind: 'event',
        eventName: 'gtm.js',
        payload: { event: 'gtm.js' },
        raw: {}
      }
    ];
    const analysis = analyzeDataLayerConsent(records);
    expect(analysis.hasDefault).toBe(true);
    expect(analysis.defaultBeforeTags).toBe(true);
    expect(analysis.missingV2Signals).toEqual([]);
    expect(analysis.defaultAllDenied).toBe(true);
  });

  it('detects race condition when gtm.js fires before consent default', () => {
    const records: DataLayerRecord[] = [
      {
        index: 0,
        timestamp: 100,
        kind: 'event',
        eventName: 'gtm.js',
        payload: { event: 'gtm.js' },
        raw: {}
      },
      {
        index: 1,
        timestamp: 150,
        kind: 'consent',
        command: 'consent',
        subcommand: 'default',
        payload: {
          ad_storage: 'denied',
          analytics_storage: 'denied',
          ad_user_data: 'denied',
          ad_personalization: 'denied'
        },
        raw: []
      }
    ];
    const analysis = analyzeDataLayerConsent(records);
    expect(analysis.hasDefault).toBe(true);
    expect(analysis.defaultBeforeTags).toBe(false);
  });

  it('detects missing v2 signals', () => {
    const records: DataLayerRecord[] = [
      {
        index: 0,
        timestamp: 100,
        kind: 'consent',
        command: 'consent',
        subcommand: 'default',
        payload: {
          ad_storage: 'denied',
          analytics_storage: 'denied'
        },
        raw: []
      }
    ];
    const analysis = analyzeDataLayerConsent(records);
    expect(analysis.missingV2Signals).toEqual(['ad_user_data', 'ad_personalization']);
  });
});
