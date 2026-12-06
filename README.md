# ConsentSpec

Declarative CI contract testing CLI for **Google Consent Mode v2**, **GA4**, **Meta Pixel**, and **`window.dataLayer`** powered by Playwright.

## What It Checks

1. **`window.dataLayer` Timeline & Race Conditions**: Hooks `window.dataLayer` before any page script executes to ensure `gtag('consent', 'default', ...)` runs prior to `gtm.js` or tracking hits, and includes all four v2 signals (`ad_storage`, `analytics_storage`, `ad_user_data`, `ad_personalization`).
2. **Wire-Level `gcs` & `gcd` Decoding**: Captures real outgoing GA4 `/g/collect` requests (query string and batched POST payloads) and decodes `gcs` (`G100`–`G111`) plus the 9-state `gcd` matrix (`l`, `p`, `q`, `r`, `t`, `u`, `v`, `m`, `n`).
3. **Three-State Consent Matrix**: Runs isolated browser contexts across **Pre-Consent**, **Reject All**, and **Accept All** states, supporting main DOM buttons, open Shadow DOM roots, cross-origin iframes, and two-layer preference banners.
4. **Meta Pixel & Cookie Leak Detection**: Flags premature `facebook.com/tr` hits and `_fbp`, `_fbc`, `_ga`, `_gid`, `_gcl_au` cookies set before consent or after Reject All.
5. **Declarative Tracking Contracts**: Asserts expected GA4, Meta Pixel, and `dataLayer` events and parameter values via `consentspec.yaml`.

## Quick Start

```bash
npm install
npm run build
npx consentspec check https://example.com --format json
```

### YAML Configuration Example (`consentspec.yaml`)

```yaml
url: https://staging.example.com
cmp:
  acceptSelector: "#cmp-accept"
  rejectSelector: "#cmp-reject"
expect:
  requireConsentDefault: true
  requireDefaultBeforeTags: true
  requireV2Signals: true
  forbidMetaBeforeConsent: true
  forbidMetaAfterReject: true
  ga4Events:
    - event: page_view
      phase: after_accept
  dataLayerEvents:
    - event: add_to_cart
      phase: after_accept
      params:
        ecommerce.currency: USD
```

```bash
npx consentspec check --config consentspec.yaml --format text
```

## Exit Codes

- `0`: All assertions passed
- `1`: One or more consent or tracking assertions failed
- `2`: Invalid configuration or CLI arguments

## Built-in CMP Presets

- Cookiebot (`cookiebot`)
- OneTrust (`onetrust`)
- Custom selectors (`acceptSelector`, `rejectSelector`, `openPreferencesSelector`, `savePreferencesSelector`, `iframeSelector`, `shadowHostSelector`)

## Testing

```bash
npm test              # Unit tests + deterministic offline Playwright E2E suite
npm run test:live-smoke  # Optional live-site smoke test
```

## License

MIT

## Hosted API & MCP Early Access

Looking for EU-hosted CI runners or Remote MCP Server integration? See [ConsentSpec Early Access](https://twtschi.github.io/tools-early-access/consentspec/).
