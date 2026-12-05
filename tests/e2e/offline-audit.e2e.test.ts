import { execFile } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAudit } from '../../src/core/runner.js';
import {
  offlineTrackerRouteInterceptor,
  startDualFixtureServer,
  type DualFixtureServer
} from '../fixtures/fixture-server.js';

const execFileAsync = promisify(execFile);

describe('Offline Deterministic Playwright E2E Suite (9 Fixtures + CLI Exit Codes)', () => {
  let server: DualFixtureServer;
  let browser: Browser;

  beforeAll(async () => {
    server = await startDualFixtureServer();
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it('Fixture 1: Compliant baseline passes all Consent Mode v2 + GA4 + Meta + dataLayer checks', async () => {
    const result = await runAudit(
      {
        url: `${server.mainOrigin}/compliant`,
        settleMs: 250,
        cmp: { acceptSelector: '#cmp-accept', rejectSelector: '#cmp-reject' },
        expect: {
          ga4Events: [
            { event: 'page_view', phase: 'after_accept' },
            { event: 'add_to_cart', phase: 'after_accept', params: { currency: 'USD', value: '49.99' } }
          ],
          metaEvents: [{ event: 'PageView', phase: 'after_accept' }],
          dataLayerEvents: [
            {
              event: 'add_to_cart',
              phase: 'after_accept',
              params: { 'ecommerce.currency': 'USD', 'ecommerce.value': 49.99 }
            }
          ]
        }
      },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );

    expect(result.passed).toBe(true);
    expect(result.findings).toEqual([]);
    expect(result.summary.preConsentGcd).toBe('13p3p3p3p5l1');
    expect(result.summary.afterRejectGcd).toBe('13q3q3q3q5l1');
    expect(result.summary.afterAcceptGcd).toBe('13r3r3r3r5l1');
  });

  it('Fixture 2: Detects race condition when gtm.js fires before consent default', async () => {
    const result = await runAudit(
      {
        url: `${server.mainOrigin}/race-condition`,
        settleMs: 250,
        cmp: { acceptSelector: '#cmp-accept', rejectSelector: '#cmp-reject' }
      },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );

    expect(result.passed).toBe(false);
    expect(result.findings.some((f) => f.ruleId === 'GCM_DEFAULT_ORDER')).toBe(true);
  });

  it('Fixture 3: Detects Meta Pixel and _fbp leak before consent and after Reject All', async () => {
    const result = await runAudit(
      {
        url: `${server.mainOrigin}/meta-leak`,
        settleMs: 250,
        cmp: { acceptSelector: '#cmp-accept', rejectSelector: '#cmp-reject' }
      },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );

    expect(result.passed).toBe(false);
    expect(result.findings.some((f) => f.ruleId === 'META_PRECONSENT_LEAK')).toBe(true);
    expect(result.findings.some((f) => f.ruleId === 'META_REJECT_LEAK')).toBe(true);
  });

  it('Fixture 4: Detects legacy Consent Mode v1 missing ad_user_data & ad_personalization', async () => {
    const result = await runAudit(
      {
        url: `${server.mainOrigin}/v1-legacy`,
        settleMs: 250,
        cmp: { acceptSelector: '#cmp-accept', rejectSelector: '#cmp-reject' }
      },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );

    expect(result.passed).toBe(false);
    expect(result.findings.some((f) => f.ruleId === 'GCM_V2_MISSING_SIGNALS')).toBe(true);
  });

  it('Fixture 5: Detects missing required ecommerce params in dataLayer', async () => {
    const result = await runAudit(
      {
        url: `${server.mainOrigin}/datalayer-broken`,
        settleMs: 250,
        cmp: { acceptSelector: '#cmp-accept', rejectSelector: '#cmp-reject' },
        expect: {
          dataLayerEvents: [
            {
              event: 'add_to_cart',
              phase: 'after_accept',
              params: { 'ecommerce.currency': 'USD', 'ecommerce.value': 49.99 }
            }
          ]
        }
      },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );

    expect(result.passed).toBe(false);
    expect(result.findings.some((f) => f.ruleId === 'DATALAYER_SCHEMA_MISMATCH')).toBe(true);
  });

  it('Fixture 6: Auto-detects built-in Cookiebot and OneTrust presets without custom selectors', async () => {
    const cb = await runAudit(
      { url: `${server.mainOrigin}/cookiebot`, settleMs: 250 },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );
    expect(cb.passed).toBe(true);
    expect(cb.summary.cmpDetected).toBe('Cookiebot');
    expect(cb.summary.afterAcceptGcd).toBe('13r3r3r3r5l1');

    const ot = await runAudit(
      { url: `${server.mainOrigin}/onetrust`, settleMs: 250 },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );
    expect(ot.passed).toBe(true);
    expect(ot.summary.cmpDetected).toBe('OneTrust');
    expect(ot.summary.afterRejectGcd).toBe('13q3q3q3q5l1');
  });

  it('Fixture 7: Pierces Open Shadow DOM CMP (Usercentrics v2 style) for Reject and Accept', async () => {
    const result = await runAudit(
      {
        url: `${server.mainOrigin}/shadow-dom-cmp`,
        settleMs: 250,
        cmp: {
          shadowHostSelector: '#usercentrics-root',
          acceptSelector: '[data-testid="uc-accept-all-button"]',
          rejectSelector: '[data-testid="uc-deny-all-button"]'
        }
      },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );

    expect(result.passed).toBe(true);
    expect(result.phases.after_reject.cmpActionTaken).toBe('reject');
    expect(result.phases.after_accept.cmpActionTaken).toBe('accept');
    expect(result.summary.afterRejectGcd).toBe('13q3q3q3q5l1');
    expect(result.summary.afterAcceptGcd).toBe('13r3r3r3r5l1');
  });

  it('Fixture 8: Traverses cross-origin iframe CMP (port1 -> port2 + postMessage)', async () => {
    const result = await runAudit(
      {
        url: `${server.mainOrigin}/cross-origin-iframe-cmp`,
        settleMs: 300,
        cmp: {
          iframeSelector: '#sp-message-iframe',
          acceptSelector: '#iframe-accept-btn',
          rejectSelector: '#iframe-reject-btn'
        }
      },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );

    expect(result.passed).toBe(true);
    expect(result.phases.after_reject.cmpActionTaken).toBe('reject');
    expect(result.phases.after_accept.cmpActionTaken).toBe('accept');
    expect(result.summary.afterRejectGcd).toBe('13q3q3q3q5l1');
    expect(result.summary.afterAcceptGcd).toBe('13r3r3r3r5l1');
  });

  it('Fixture 9: Navigates Two-Layer Reject CMP (Manage Preferences -> Confirm Reject All)', async () => {
    const result = await runAudit(
      {
        url: `${server.mainOrigin}/two-layer-reject`,
        settleMs: 250,
        cmp: {
          acceptSelector: '#cmp-accept-btn',
          openPreferencesSelector: '#cmp-manage-prefs',
          savePreferencesSelector: '#cmp-save-reject'
        }
      },
      { browser, routeInterceptor: offlineTrackerRouteInterceptor }
    );

    expect(result.passed).toBe(true);
    expect(result.phases.after_reject.cmpActionTaken).toBe('reject');
    expect(result.phases.after_accept.cmpActionTaken).toBe('accept');
    expect(result.summary.afterRejectGcd).toBe('13q3q3q3q5l1');
    expect(result.summary.afterAcceptGcd).toBe('13r3r3r3r5l1');
  });

  it('CLI End-to-End: returns exit code 0 on pass, 1 on failure, 2 on bad config, and valid JSON', async () => {
    const cliPath = resolve(process.cwd(), 'dist', 'cli.js');
    const dir = mkdtempSync(join(tmpdir(), 'consentspec-cli-'));
    try {
      const passYaml = join(dir, 'pass.yaml');
      writeFileSync(
        passYaml,
        `url: ${server.mainOrigin}/cookiebot\nsettleMs: 200\n`,
        'utf8'
      );
      const { stdout: out } = await execFileAsync(
        process.execPath,
        [cliPath, 'check', '--config', passYaml, '--format', 'json'],
        { encoding: 'utf8' }
      );
      const parsed = JSON.parse(out);
      expect(parsed.passed).toBe(true);
      expect(parsed.summary.cmpDetected).toBe('Cookiebot');

      const failYaml = join(dir, 'fail.yaml');
      writeFileSync(
        failYaml,
        `url: ${server.mainOrigin}/meta-leak\nsettleMs: 200\ncmp:\n  acceptSelector: "#cmp-accept"\n  rejectSelector: "#cmp-reject"\n`,
        'utf8'
      );
      let failExit = 0;
      try {
        await execFileAsync(
          process.execPath,
          [cliPath, 'check', '--config', failYaml, '--format', 'json'],
          { encoding: 'utf8' }
        );
      } catch (err) {
        failExit = Number((err as { code?: number }).code ?? -1);
      }
      expect(failExit).toBe(1);

      let badExit = 0;
      try {
        await execFileAsync(
          process.execPath,
          [cliPath, 'check', '--config', join(dir, 'missing.yaml')],
          { encoding: 'utf8' }
        );
      } catch (err) {
        badExit = Number((err as { code?: number }).code ?? -1);
      }
      expect(badExit).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
