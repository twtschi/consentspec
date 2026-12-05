import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import { decodeGcd, decodeGcs } from '../../src/core/gcd-decoder.js';
import { parseGa4Request } from '../../src/core/network.js';
import type { Ga4Hit } from '../../src/core/types.js';

const LIVE_SITES = [
  { name: 'Google Analytics Marketing Platform', url: 'https://marketingplatform.google.com/about/analytics/' },
  { name: 'Cookiebot', url: 'https://www.cookiebot.com/' },
  { name: 'Usercentrics', url: 'https://usercentrics.com/' },
  { name: 'CookieYes', url: 'https://www.cookieyes.com/' },
  { name: 'Simo Ahava Blog', url: 'https://www.simoahava.com/' },
  { name: 'Stape', url: 'https://stape.io/' },
  { name: 'Didomi', url: 'https://www.didomi.io/' }
];

describe('Live Public Site Smoke Check (Real gtag.js / g/collect Wire Verification)', () => {
  it('captures real GA4 /g/collect wire packets from at least 3 public sites and decodes gcs/gcd cleanly', async () => {
    const browser = await chromium.launch({ headless: true });
    const siteResults: Array<{
      name: string;
      url: string;
      ga4Hits: number;
      decodedGcds: string[];
      decodedGcss: string[];
      invalidGcds: string[];
    }> = [];

    try {
      for (const site of LIVE_SITES) {
        const context = await browser.newContext({
          viewport: { width: 1280, height: 800 },
          userAgent:
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();
        const hits: Ga4Hit[] = [];

        page.on('request', (req) => {
          const parsed = parseGa4Request(req.url(), req.postData() ?? undefined, Date.now());
          if (parsed.length > 0) hits.push(...parsed);
        });

        try {
          await page.goto(site.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
          await page.waitForTimeout(5500);
        } catch {
          // Record whatever was captured even if slow third-party resources stall
        } finally {
          await context.close();
        }

        const decodedGcds: string[] = [];
        const invalidGcds: string[] = [];
        const decodedGcss: string[] = [];

        for (const h of hits) {
          if (h.gcdRaw) {
            const dec = decodeGcd(h.gcdRaw);
            if (dec.valid) decodedGcds.push(`${h.gcdRaw}(v2=${dec.isV2Complete})`);
            else invalidGcds.push(h.gcdRaw);
          }
          if (h.gcsRaw) {
            const dec = decodeGcs(h.gcsRaw);
            if (dec.valid) decodedGcss.push(h.gcsRaw);
          }
        }

        siteResults.push({
          name: site.name,
          url: site.url,
          ga4Hits: hits.length,
          decodedGcds: Array.from(new Set(decodedGcds)),
          decodedGcss: Array.from(new Set(decodedGcss)),
          invalidGcds
        });
      }
    } finally {
      await browser.close();
    }

    console.log('LIVE_SMOKE_SUMMARY:', JSON.stringify(siteResults, null, 2));

    const sitesWithGa4 = siteResults.filter((s) => s.ga4Hits > 0);
    const totalInvalidGcd = siteResults.reduce((acc, s) => acc + s.invalidGcds.length, 0);
    const sitesWithValidGcd = siteResults.filter((s) => s.decodedGcds.length > 0);

    expect(sitesWithGa4.length).toBeGreaterThanOrEqual(3);
    expect(sitesWithValidGcd.length).toBeGreaterThanOrEqual(3);
    expect(totalInvalidGcd).toBe(0);
  }, 120000);
});
