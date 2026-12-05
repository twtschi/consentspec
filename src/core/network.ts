import { decodeGcd, decodeGcs } from './gcd-decoder.js';
import type { Ga4Hit, MetaPixelHit } from './types.js';

const DEFAULT_GA4_HOST_PATTERNS = [
  /(^|\.)google-analytics\.com$/i,
  /(^|\.)analytics\.google\.com$/i,
  /(^|\.)stats\.g\.doubleclick\.net$/i
];

export function isGa4CollectUrl(rawUrl: string, customGa4Domains: string[] = []): { matched: boolean; isServerSide: boolean } {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.pathname.includes('/g/collect')) {
      return { matched: false, isServerSide: false };
    }
    const host = parsed.hostname.toLowerCase();
    if (DEFAULT_GA4_HOST_PATTERNS.some((re) => re.test(host))) {
      return { matched: true, isServerSide: false };
    }
    if (customGa4Domains.some((d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`))) {
      return { matched: true, isServerSide: true };
    }
    return { matched: false, isServerSide: false };
  } catch {
    return { matched: false, isServerSide: false };
  }
}

export function parseGa4Request(
  rawUrl: string,
  postData: string | undefined,
  timestamp: number,
  customGa4Domains: string[] = []
): Ga4Hit[] {
  const { matched, isServerSide } = isGa4CollectUrl(rawUrl, customGa4Domains);
  if (!matched) return [];

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return [];
  }

  const baseParams: Record<string, string> = {};
  parsedUrl.searchParams.forEach((value, key) => {
    baseParams[key] = value;
  });

  const bodyLines = (postData ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const hitParamSets: Array<Record<string, string>> =
    bodyLines.length > 0
      ? bodyLines.map((line) => {
          const merged: Record<string, string> = { ...baseParams };
          const sp = new URLSearchParams(line);
          sp.forEach((value, key) => {
            merged[key] = value;
          });
          return merged;
        })
      : [baseParams];

  return hitParamSets.map((params) => {
    const eventParams: Record<string, string> = {};
    const items: string[] = [];

    for (const [k, v] of Object.entries(params)) {
      if (k.startsWith('ep.') || k.startsWith('epn.')) {
        eventParams[k.slice(k.indexOf('.') + 1)] = v;
      } else if (/^pr\d+$/.test(k)) {
        items.push(v);
      }
    }

    const gcsRaw = params.gcs;
    const gcdRaw = params.gcd;

    return {
      url: rawUrl,
      timestamp,
      measurementId: params.tid,
      eventName: params.en,
      gcsRaw,
      gcdRaw,
      gcs: gcsRaw ? decodeGcs(gcsRaw) : undefined,
      gcd: gcdRaw ? decodeGcd(gcdRaw) : undefined,
      eventParams,
      items,
      rawParams: params,
      isServerSide
    };
  });
}

export function isMetaPixelUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return (
      (host === 'www.facebook.com' || host === 'facebook.com' || host.endsWith('.facebook.com')) &&
      (parsed.pathname === '/tr' || parsed.pathname === '/tr/')
    );
  } catch {
    return false;
  }
}

export function parseMetaPixelRequest(
  rawUrl: string,
  postData: string | undefined,
  timestamp: number
): MetaPixelHit | null {
  if (!isMetaPixelUrl(rawUrl)) return null;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return null;
  }

  const rawParams: Record<string, string> = {};
  parsedUrl.searchParams.forEach((value, key) => {
    rawParams[key] = value;
  });

  if (postData) {
    const sp = new URLSearchParams(postData);
    sp.forEach((value, key) => {
      rawParams[key] = value;
    });
  }

  const customData: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawParams)) {
    const cdMatch = /^cd\[(.+)\]$/.exec(k);
    if (cdMatch) {
      customData[cdMatch[1]] = v;
    }
  }

  return {
    url: rawUrl,
    timestamp,
    pixelId: rawParams.id,
    eventName: rawParams.ev,
    eventId: rawParams.eid ?? rawParams.eventID,
    customData,
    rawParams
  };
}
