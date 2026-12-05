import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadAuditConfig } from '../../src/core/config.js';
import { formatJsonReport, formatTextReport } from '../../src/core/formatter.js';
import type { AuditResult, PhaseCapture } from '../../src/core/types.js';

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
