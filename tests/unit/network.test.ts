import { describe, expect, it } from 'vitest';
import { parseGa4Request, parseMetaPixelRequest } from '../../src/core/network.js';

describe('Network Request Parsers', () => {
  it('parses single GA4 /g/collect query string hit with gcs and gcd', () => {
    const url =
      'https://www.google-analytics.com/g/collect?v=2&tid=G-TEST1234&en=page_view&gcs=G111&gcd=13r3r3r3r5l1&ep.currency=USD&epn.value=49.99';
    const hits = parseGa4Request(url, undefined, 1000);
    expect(hits).toHaveLength(1);
    expect(hits[0].measurementId).toBe('G-TEST1234');
    expect(hits[0].eventName).toBe('page_view');
    expect(hits[0].gcs?.ad_storage).toBe('granted');
    expect(hits[0].gcd?.signals.ad_user_data.code).toBe('r');
    expect(hits[0].eventParams.currency).toBe('USD');
    expect(hits[0].eventParams.value).toBe('49.99');
  });

  it('parses newline-delimited batched GA4 POST payload and custom sGTM domain', () => {
    const url = 'https://metrics.example-shop.com/g/collect?v=2&tid=G-SGTM99&gcs=G111&gcd=13r3r3r3r5l1';
    const body = 'en=view_item&ep.currency=EUR&pr1=idSKU1~nmShirt\nen=add_to_cart&ep.currency=EUR&epn.value=79';
    const hits = parseGa4Request(url, body, 2000, ['metrics.example-shop.com']);
    expect(hits).toHaveLength(2);
    expect(hits[0].isServerSide).toBe(true);
    expect(hits[0].eventName).toBe('view_item');
    expect(hits[0].items).toEqual(['idSKU1~nmShirt']);
    expect(hits[1].eventName).toBe('add_to_cart');
    expect(hits[1].eventParams.value).toBe('79');
  });

  it('parses Meta Pixel /tr query parameters including custom data and event id', () => {
    const url =
      'https://www.facebook.com/tr/?id=1234567890&ev=Purchase&eid=evt_999&cd[currency]=USD&cd[value]=120.00';
    const hit = parseMetaPixelRequest(url, undefined, 3000);
    expect(hit).not.toBeNull();
    expect(hit!.pixelId).toBe('1234567890');
    expect(hit!.eventName).toBe('Purchase');
    expect(hit!.eventId).toBe('evt_999');
    expect(hit!.customData).toEqual({ currency: 'USD', value: '120.00' });
  });
});
