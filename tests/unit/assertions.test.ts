import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateAudit } from '../../src/core/assertions.js';
import { ConfigError, loadAuditConfig } from '../../src/core/config.js';
import { formatJsonReport, formatTextReport } from '../../src/core/formatter.js';
import { decodeGcd, decodeGcs } from '../../src/core/gcd-decoder.js';
import type { AuditResult, DataLayerRecord, Ga4Hit, PhaseCapture } from '../../src/core/types.js';

function emptyPhase(phase: PhaseCapture['phase']): PhaseCapture {
  return {
    phase,
    url: 'https://example.com',
    dataLayer: [],
    ga4Hits: [],
    metaHits: [],
    cookies: [],
    thirdPartyHosts: [],
    allRequests: []
  };
}

function makeDefaultDeniedDl(): DataLayerRecord[] {
  return [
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
      timestamp: 110,
      kind: 'event',
      eventName: 'gtm.js',
      payload: { event: 'gtm.js' },
      raw: {}
    }
  ];
}

function makeGa4Hit(opts: { gcsRaw?: string; gcdRaw?: string; eventName?: string }): Ga4Hit {
  return {
    url: 'https://www.google-analytics.com/g/collect',
    timestamp: 200,
    eventName: opts.eventName ?? 'page_view',
    gcsRaw: opts.gcsRaw,
    gcdRaw: opts.gcdRaw,
    gcs: opts.gcsRaw ? decodeGcs(opts.gcsRaw) : undefined,
    gcd: opts.gcdRaw ? decodeGcd(opts.gcdRaw) : undefined,
    eventParams: {},
    items: [],
    rawParams: {}
  };
}

describe('Config Loader and Formatters', () => {
  it('loads valid YAML config and rejects missing url or invalid scheme', () => {
    const dir = mkdtempSync(join(tmpdir(), 'consentspec-cfg-'));
    try {
      const validFile = join(dir, 'ok.yaml');
      writeFileSync(validFile, 'url: https://example.com\ntimeoutMs: 10000\n', 'utf8');
      const cfg = loadAuditConfig(validFile);
      expect(cfg.url).toBe('https://example.com');
      expect(cfg.timeoutMs).toBe(10000);

      const badScheme = join(dir, 'bad.yaml');
      writeFileSync(badScheme, 'url: ftp://example.com\n', 'utf8');
      expect(() => loadAuditConfig(badScheme)).toThrow(ConfigError);

      expect(() => loadAuditConfig(join(dir, 'nope.yaml'))).toThrow(ConfigError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('formats text and JSON reports cleanly', () => {
    const res: AuditResult = {
      url: 'https://example.com',
      timestamp: '2026-12-05T00:00:00.000Z',
      passed: true,
      summary: {
        errors: 0,
        warnings: 0,
        cmpDetected: 'Cookiebot',
        preConsentGcd: '13p3p3p3p5l1',
        afterRejectGcd: '13q3q3q3q5l1',
        afterAcceptGcd: '13r3r3r3r5l1'
      },
      phases: {
        pre_consent: emptyPhase('pre_consent'),
        after_reject: emptyPhase('after_reject'),
        after_accept: emptyPhase('after_accept')
      },
      findings: []
    };

    const text = formatTextReport(res);
    expect(text).toContain('PASS');
    expect(text).toContain('Cookiebot');
    expect(text).toContain('13r3r3r3r5l1');

    const json = JSON.parse(formatJsonReport(res));
    expect(json.passed).toBe(true);
    expect(json.summary.preConsentGcd).toBe('13p3p3p3p5l1');
  });
});

describe('Assertion Engine Regression Probes (Fail-Closed)', () => {
  it('CRITICAL-1: flags after_reject when cmpActionTaken=not_found, gcs=G111, or dataLayer grants consent', () => {
    const pre = emptyPhase('pre_consent');
    pre.dataLayer = makeDefaultDeniedDl();
    pre.ga4Hits = [makeGa4Hit({ gcsRaw: 'G100', gcdRaw: '13p3p3p3p5l1' })];

    const rej = emptyPhase('after_reject');
    rej.cmpActionTaken = 'not_found';
    rej.dataLayer = [
      ...makeDefaultDeniedDl(),
      {
        index: 2,
        timestamp: 200,
        kind: 'consent',
        command: 'consent',
        subcommand: 'update',
        payload: {
          ad_storage: 'granted',
          analytics_storage: 'granted',
          ad_user_data: 'granted',
          ad_personalization: 'granted'
        },
        raw: []
      }
    ];
    rej.ga4Hits = [makeGa4Hit({ gcsRaw: 'G111' })];

    const acc = emptyPhase('after_accept');
    acc.cmpActionTaken = 'accept';
    acc.ga4Hits = [makeGa4Hit({ gcsRaw: 'G111', gcdRaw: '13r3r3r3r5l1' })];

    const findings = evaluateAudit({ pre_consent: pre, after_reject: rej, after_accept: acc });
    const ruleIds = findings.map((f) => f.ruleId);

    expect(ruleIds).toContain('CMP_REJECT_ACTION_FAILED');
    expect(findings.filter((f) => f.ruleId === 'GCM_REJECT_VIOLATION').length).toBeGreaterThanOrEqual(2);
  });

  it('CRITICAL-2: prevents gcs=G111 from overriding partial v2 gcd=13r3r3q3q5l1 on after_accept', () => {
    const pre = emptyPhase('pre_consent');
    pre.dataLayer = makeDefaultDeniedDl();
    pre.ga4Hits = [makeGa4Hit({ gcsRaw: 'G100', gcdRaw: '13p3p3p3p5l1' })];

    const rej = emptyPhase('after_reject');
    rej.cmpActionTaken = 'reject';
    rej.ga4Hits = [makeGa4Hit({ gcsRaw: 'G100', gcdRaw: '13q3q3q3q5l1' })];

    const acc = emptyPhase('after_accept');
    acc.cmpActionTaken = 'accept';
    acc.ga4Hits = [makeGa4Hit({ gcsRaw: 'G111', gcdRaw: '13r3r3q3q5l1' })];

    const findings = evaluateAudit({ pre_consent: pre, after_reject: rej, after_accept: acc });
    expect(findings.some((f) => f.ruleId === 'GCM_ACCEPT_NOT_GRANTED')).toBe(true);

    // gcs-only G111 without gcd must also fail when requireV2Signals=true, and pass only when requireV2Signals=false
    const accGcsOnly = emptyPhase('after_accept');
    accGcsOnly.cmpActionTaken = 'accept';
    accGcsOnly.ga4Hits = [makeGa4Hit({ gcsRaw: 'G111' })];

    const v2Findings = evaluateAudit({ pre_consent: pre, after_reject: rej, after_accept: accGcsOnly });
    expect(v2Findings.some((f) => f.ruleId === 'GCM_ACCEPT_NOT_GRANTED')).toBe(true);

    const v1Findings = evaluateAudit(
      { pre_consent: pre, after_reject: rej, after_accept: accGcsOnly },
      { requireV2Signals: false }
    );
    expect(v1Findings.some((f) => f.ruleId === 'GCM_ACCEPT_NOT_GRANTED')).toBe(false);
  });

  it('CRITICAL-3: flags GA4 container cookies (_ga_*, _gcl_*) and fails closed on invalid gcd=13z3z3z3z5l1', () => {
    const pre = emptyPhase('pre_consent');
    pre.dataLayer = makeDefaultDeniedDl();
    pre.cookies = [
      { name: '_ga_ABC123XYZ', domain: 'example.com', path: '/', valueLength: 24, httpOnly: false, secure: true },
      { name: '_gcl_aw', domain: 'example.com', path: '/', valueLength: 20, httpOnly: false, secure: true }
    ];
    pre.ga4Hits = [makeGa4Hit({ gcdRaw: '13z3z3z3z5l1' })];

    const rej = emptyPhase('after_reject');
    rej.cmpActionTaken = 'reject';
    rej.ga4Hits = [makeGa4Hit({ gcsRaw: 'G100', gcdRaw: '13q3q3q3q5l1' })];

    const acc = emptyPhase('after_accept');
    acc.cmpActionTaken = 'accept';
    acc.ga4Hits = [makeGa4Hit({ gcsRaw: 'G111', gcdRaw: '13r3r3r3r5l1' })];

    const findings = evaluateAudit({ pre_consent: pre, after_reject: rej, after_accept: acc });
    expect(findings.some((f) => f.ruleId === 'COOKIE_PRECONSENT_LEAK' && f.message.includes('_ga_ABC123XYZ'))).toBe(true);
    expect(findings.some((f) => f.ruleId === 'COOKIE_PRECONSENT_LEAK' && f.message.includes('_gcl_aw'))).toBe(true);
    expect(findings.some((f) => f.ruleId === 'GCM_INVALID_GCD' && f.phase === 'pre_consent')).toBe(true);
  });

  it('CRITICAL-4: reports BOTH GCM_V2_MISSING_SIGNALS and GCM_PRECONSENT_NOT_DENIED when v1 signals default to granted', () => {
    const pre = emptyPhase('pre_consent');
    pre.dataLayer = [
      {
        index: 0,
        timestamp: 100,
        kind: 'consent',
        command: 'consent',
        subcommand: 'default',
        payload: {
          ad_storage: 'granted',
          analytics_storage: 'granted'
        },
        raw: []
      }
    ];

    const rej = emptyPhase('after_reject');
    rej.cmpActionTaken = 'reject';
    const acc = emptyPhase('after_accept');
    acc.cmpActionTaken = 'accept';
    acc.ga4Hits = [makeGa4Hit({ gcsRaw: 'G111', gcdRaw: '13r3r3r3r5l1' })];

    const findings = evaluateAudit({ pre_consent: pre, after_reject: rej, after_accept: acc });
    const ruleIds = findings.map((f) => f.ruleId);
    expect(ruleIds).toContain('GCM_V2_MISSING_SIGNALS');
    expect(ruleIds).toContain('GCM_PRECONSENT_NOT_DENIED');
  });
});
