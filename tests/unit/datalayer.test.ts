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

  it('WARNING-1: merges global granted default with EEA region denied default regardless of order', () => {
    const globalFirst: DataLayerRecord[] = [
      {
        index: 0,
        timestamp: 100,
        kind: 'consent',
        command: 'consent',
        subcommand: 'default',
        payload: {
          ad_storage: 'granted',
          analytics_storage: 'granted',
          ad_user_data: 'granted',
          ad_personalization: 'granted'
        },
        raw: []
      },
      {
        index: 1,
        timestamp: 105,
        kind: 'consent',
        command: 'consent',
        subcommand: 'default',
        payload: {
          ad_storage: 'denied',
          analytics_storage: 'denied',
          ad_user_data: 'denied',
          ad_personalization: 'denied',
          region: ['DE', 'FR']
        },
        raw: []
      },
      {
        index: 2,
        timestamp: 120,
        kind: 'event',
        eventName: 'gtm.js',
        payload: { event: 'gtm.js' },
        raw: {}
      }
    ];

    const a1 = analyzeDataLayerConsent(globalFirst);
    expect(a1.hasDefault).toBe(true);
    expect(a1.hasRegionalDefault).toBe(true);
    expect(a1.defaultBeforeTags).toBe(true);
    expect(a1.missingV2Signals).toEqual([]);
    expect(a1.nonDeniedDefaultSignals).toEqual([]);
    expect(a1.defaultAllDenied).toBe(true);
    expect(a1.defaultCommands).toHaveLength(2);

    // Reverse order: EEA regional denied first, global granted second
    const regionalFirst = [
      { ...globalFirst[1], index: 0 },
      { ...globalFirst[0], index: 1 },
      globalFirst[2]
    ];
    const a2 = analyzeDataLayerConsent(regionalFirst);
    expect(a2.defaultAllDenied).toBe(true);
    expect(a2.nonDeniedDefaultSignals).toEqual([]);
    expect(a2.defaultBeforeTags).toBe(true);
  });

  it('WARNING-1: merges split v1+v2 default commands and flags if a second default fires after gtm.js', () => {
    const records: DataLayerRecord[] = [
      {
        index: 0,
        timestamp: 100,
        kind: 'consent',
        command: 'consent',
        subcommand: 'default',
        payload: { ad_storage: 'denied', analytics_storage: 'denied' },
        raw: []
      },
      {
        index: 1,
        timestamp: 110,
        kind: 'event',
        eventName: 'gtm.js',
        payload: { event: 'gtm.js' },
        raw: {}
      },
      {
        index: 2,
        timestamp: 120,
        kind: 'consent',
        command: 'consent',
        subcommand: 'default',
        payload: { ad_user_data: 'denied', ad_personalization: 'denied' },
        raw: []
      }
    ];

    const analysis = analyzeDataLayerConsent(records);
    expect(analysis.missingV2Signals).toEqual([]);
    expect(analysis.defaultAllDenied).toBe(true);
    expect(analysis.defaultBeforeTags).toBe(false);
    expect(analysis.lateDefaultIndex).toBe(2);
  });
});
