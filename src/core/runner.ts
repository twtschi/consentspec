import { chromium, type Browser, type Page, type Route } from 'playwright';
import { evaluateAudit } from './assertions.js';
import { detectCmp, performCmpAction } from './cmp-adapter.js';
import { buildDataLayerInitScript } from './datalayer.js';
import { parseGa4Request, parseMetaPixelRequest } from './network.js';
import type {
  AuditConfig,
  AuditPhase,
  AuditResult,
  CmpPreset,
  DataLayerRecord,
  Ga4Hit,
  JourneyStep,
  MetaPixelHit,
  PhaseCapture
} from './types.js';

export interface RunAuditOptions {
  headless?: boolean;
  browser?: Browser;
  captureScreenshots?: boolean;
  extraPresets?: readonly CmpPreset[];
  routeInterceptor?: (route: Route) => Promise<boolean>;
}

async function runJourneySteps(page: Page, steps: JourneyStep[]): Promise<void> {
  for (const step of steps) {
    if (step.action === 'goto' && step.url) {
      await page.goto(step.url, { waitUntil: 'domcontentloaded' });
    } else if (step.action === 'click' && step.selector) {
      await page.locator(step.selector).first().click();
    } else if (step.action === 'fill' && step.selector) {
      await page.locator(step.selector).first().fill(step.value ?? '');
    } else if (step.action === 'wait') {
      await page.waitForTimeout(step.ms ?? 300);
    }
  }
}

async function runSinglePhase(
  browser: Browser,
  config: AuditConfig,
  phase: AuditPhase,
  options: RunAuditOptions
): Promise<PhaseCapture> {
  const timeoutMs = config.timeoutMs ?? 20000;
  const settleMs = config.settleMs ?? 800;

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: config.locale,
    timezoneId: config.timezoneId,
    extraHTTPHeaders: config.extraHeaders
  });

  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);

  const ga4Hits: Ga4Hit[] = [];
  const metaHits: MetaPixelHit[] = [];
  const allRequests: Array<{ url: string; method: string; postData?: string; timestamp: number }> = [];
  const thirdPartyHostSet = new Set<string>();
  const siteHost = new URL(config.url).hostname;

  await page.addInitScript(buildDataLayerInitScript());

  if (options.routeInterceptor) {
    await page.route('**/*', async (route) => {
      const handled = await options.routeInterceptor!(route);
      if (!handled) {
        await route.continue();
      }
    });
  }

  page.on('request', (req) => {
    const reqUrl = req.url();
    const method = req.method();
    const postData = req.postData() ?? undefined;
    const ts = Date.now();
    allRequests.push({ url: reqUrl, method, postData, timestamp: ts });

    try {
      const host = new URL(reqUrl).hostname;
      if (host && host !== siteHost) {
        thirdPartyHostSet.add(host);
      }
    } catch {
      // ignore non-standard URLs
    }

    const parsedGa4 = parseGa4Request(reqUrl, postData, ts, config.customGa4Domains ?? []);
    if (parsedGa4.length > 0) {
      ga4Hits.push(...parsedGa4);
    }

    const parsedMeta = parseMetaPixelRequest(reqUrl, postData, ts);
    if (parsedMeta) {
      metaHits.push(parsedMeta);
    }
  });

  try {
    await page.goto(config.url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    await page.waitForTimeout(settleMs);

    const detectedPreset = await detectCmp(page, config.cmp, options.extraPresets ?? []);
    let cmpActionTaken: PhaseCapture['cmpActionTaken'] = 'none';

    if (phase === 'after_reject') {
      // Clear pre-consent network hits right BEFORE clicking Reject so after_reject
      // captures every request fired synchronously or asynchronously by the Reject click.
      ga4Hits.length = 0;
      metaHits.length = 0;
      const res = await performCmpAction(page, 'reject', detectedPreset, config.cmp);
      cmpActionTaken = res.ok ? 'reject' : 'not_found';
      await page.waitForTimeout(settleMs);
    } else if (phase === 'after_accept') {
      ga4Hits.length = 0;
      metaHits.length = 0;
      const res = await performCmpAction(page, 'accept', detectedPreset, config.cmp);
      cmpActionTaken = res.ok ? 'accept' : 'not_found';
      await page.waitForTimeout(settleMs);

      if (res.ok && config.journeyAfterAccept && config.journeyAfterAccept.length > 0) {
        await runJourneySteps(page, config.journeyAfterAccept);
        await page.waitForTimeout(settleMs);
      }
    }

    const dataLayer = await page.evaluate(() => {
      const w = window as unknown as { __consentspec_dl__?: DataLayerRecord[] };
      return Array.isArray(w.__consentspec_dl__) ? w.__consentspec_dl__ : [];
    });

    const rawCookies = await context.cookies();
    const cookies = rawCookies.map((c) => ({
      name: c.name,
      domain: c.domain,
      path: c.path,
      valueLength: c.value.length,
      httpOnly: c.httpOnly,
      secure: c.secure
    }));

    let screenshotBase64: string | undefined;
    if (options.captureScreenshots) {
      const buf = await page.screenshot({ type: 'png', fullPage: false });
      screenshotBase64 = buf.toString('base64');
    }

    return {
      phase,
      url: page.url(),
      cmpDetected: detectedPreset?.name,
      cmpActionTaken,
      dataLayer,
      ga4Hits,
      metaHits,
      cookies,
      thirdPartyHosts: Array.from(thirdPartyHostSet).sort(),
      allRequests,
      screenshotBase64
    };
  } finally {
    await context.close();
  }
}

export async function runAudit(config: AuditConfig, options: RunAuditOptions = {}): Promise<AuditResult> {
  const ownBrowser = !options.browser;
  const browser = options.browser ?? (await chromium.launch({ headless: options.headless ?? true }));

  try {
    const pre_consent = await runSinglePhase(browser, config, 'pre_consent', options);
    const after_reject = await runSinglePhase(browser, config, 'after_reject', options);
    const after_accept = await runSinglePhase(browser, config, 'after_accept', options);

    const phases: Record<AuditPhase, PhaseCapture> = {
      pre_consent,
      after_reject,
      after_accept
    };

    const findings = evaluateAudit(phases, config.expect);
    const errors = findings.filter((f) => f.severity === 'error').length;
    const warnings = findings.filter((f) => f.severity === 'warning').length;

    const lastGcd = (capture: PhaseCapture): string | undefined => {
      const hits = capture.ga4Hits.filter((h) => h.gcdRaw);
      return hits.length > 0 ? hits[hits.length - 1].gcdRaw : undefined;
    };

    return {
      url: config.url,
      name: config.name,
      timestamp: new Date().toISOString(),
      passed: errors === 0,
      summary: {
        errors,
        warnings,
        cmpDetected: pre_consent.cmpDetected ?? after_accept.cmpDetected,
        preConsentGcd: lastGcd(pre_consent),
        afterRejectGcd: lastGcd(after_reject),
        afterAcceptGcd: lastGcd(after_accept)
      },
      phases,
      findings
    };
  } finally {
    if (ownBrowser) {
      await browser.close();
    }
  }
}
