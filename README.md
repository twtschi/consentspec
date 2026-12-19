# ConsentSpec

[![CI](https://github.com/twtschi/consentspec/actions/workflows/ci.yml/badge.svg)](https://github.com/twtschi/consentspec/actions/workflows/ci.yml)
![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Node.js >=20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)
![Playwright](https://img.shields.io/badge/Powered%20by-Playwright-2EAD33.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6.svg)

**Deterministic CI contract testing CLI for Google Consent Mode v2, GA4, Meta Pixel, and `window.dataLayer`.**

> **Ready-to-Use Hosted API & Remote MCP Service:** Don't want to self-host? Call our live deployed REST API & Remote MCP server right now at **[OpenBot Tools Pro Portal — ConsentSpec](https://openbot-pro-portal.stst55.workers.dev/?service=consentspec)** (free instant Sandbox Key, 30 req/hr, no credit card).

Consent banner changes, GTM container edits, and tag-ordering regressions routinely break EEA Google Consent Mode v2 (`gcs` / `gcd`) or leak Meta Pixel `_fbp` cookies before consent — silently costing ad attribution and creating GDPR compliance risk. ConsentSpec runs three isolated Playwright browser contexts (**Pre-Consent**, **Reject All**, and **Accept All**) against localhost, private staging, or production URLs and fails CI with structured diagnostics whenever consent or tracking contracts regress.

---

## How Three-State Verification Works

```mermaid
flowchart LR
  A["Target URL / consentspec.yaml"] --> B["Playwright Isolated Contexts"]
  B --> P1["1. Pre-Consent (Initial Load)"]
  B --> P2["2. Reject All (1-Click or 2-Layer)"]
  B --> P3["3. Accept All (+ Optional Steps)"]

  P1 --> H["Init-Script dataLayer Hook + Network & Cookie Capture"]
  P2 --> H
  P3 --> H

  H --> D1["GA4 /g/collect Decoder (gcs + 9-state gcd)"]
  H --> D2["Meta facebook.com/tr & Cookie Leak Scanner"]
  H --> D3["window.dataLayer Order & Event Matcher"]

  D1 --> E["Contract Assertion Engine"]
  D2 --> E
  D3 --> E

  E --> R0["Exit 0: PASS"]
  E --> R1["Exit 1: FAIL (Findings + JSON/Text Report)"]
```

- **Pre-script `window.dataLayer` hook**: Injected via Playwright `addInitScript` before any `<script>` executes, catching `gtm.js` vs. `gtag('consent', 'default', ...)` race conditions reliably.
- **Wire-level inspection**: Parses both GA4 GET query strings and batched `POST /g/collect` payloads (including custom server-side GTM domains via `customGa4Domains`) alongside `facebook.com/tr` hits and browser cookies.
- **Modern CMP DOM traversal**: Pierces Open Shadow DOM roots, traverses cross-origin iframes, and supports two-layer Reject flows (Open Preferences → Save / Reject All).

---

## 30-Second Quickstart (Zero External Dependencies)

> **Source-build notice**: `consentspec` is currently built from source (not yet published to the public npm registry). The commands below clone, build, and run the built-in offline fixture demo in under 30 seconds — no external websites or credentials required.

```bash
git clone https://github.com/twtschi/consentspec.git
cd consentspec
npm install
npx playwright install chromium
npm run build

# 1) Run the built-in offline demo (spins up compliant + broken local fixtures)
npm run demo

# 2) Audit any URL directly with the compiled CLI
node dist/cli.js check https://your-staging-site.example --format text

# 3) Or run a declarative YAML contract (see examples/consentspec.yaml)
node dist/cli.js check --config examples/consentspec.yaml --format json
```

Optional global alias after building from source:

```bash
npm link
consentspec check --config examples/consentspec.yaml --format text
```

---

## Real CLI Output

### Compliant Storefront (`Exit code: 0`)

```text
$ node dist/cli.js check http://127.0.0.1:64900/compliant --accept "#cmp-accept" --reject "#cmp-reject" --format text

ConsentSpec Audit [PASS] — http://127.0.0.1:64900/compliant
CMP: Custom CMP | Errors: 0 | Warnings: 0
GCD Wire States: pre=13p3p3p3p5l1 | reject=13q3q3q3q5l1 | accept=13r3r3r3r5l1
All Consent Mode v2 and tracking contract checks passed.
```

### Broken Staging Build (`Exit code: 1`)

```text
$ node dist/cli.js check http://127.0.0.1:64900/broken --accept "#cmp-accept" --reject "#cmp-reject" --format text

ConsentSpec Audit [FAIL] — http://127.0.0.1:64900/broken
CMP: Custom CMP | Errors: 5 | Warnings: 0
GCD Wire States: pre=13p3p3p3p5l1 | reject=n/a | accept=13r3r3r3r5l1

Findings:
  [ERROR] (pre_consent) GCM_DEFAULT_ORDER: Consent default (index 1) fired after tag execution (index 0).
  [ERROR] (pre_consent) META_PRECONSENT_LEAK: Meta Pixel leaked before consent (1 /tr hit(s), _fbp/_fbc cookie: true).
  [ERROR] (after_reject) META_REJECT_LEAK: Meta Pixel leaked after Reject All (1 /tr hit(s), _fbp/_fbc cookie: true).
  [ERROR] (pre_consent) COOKIE_PRECONSENT_LEAK: Forbidden cookie "_fbp" was set during pre_consent.
  [ERROR] (after_reject) COOKIE_REJECT_LEAK: Forbidden cookie "_fbp" was set during after_reject.
```

### Machine-Readable JSON Output (`--format json` excerpt)

```json
{
  "passed": true,
  "summary": {
    "errors": 0,
    "warnings": 0,
    "cmpDetected": "Custom CMP",
    "preConsentGcd": "13p3p3p3p5l1",
    "afterRejectGcd": "13q3q3q3q5l1",
    "afterAcceptGcd": "13r3r3r3r5l1"
  },
  "phases": {
    "after_accept": {
      "ga4Hits": [
        {
          "eventName": "page_view",
          "gcsRaw": "G111",
          "gcdRaw": "13r3r3r3r5l1",
          "gcd": {
            "valid": true,
            "isV2Complete": true,
            "signals": {
              "ad_storage": { "code": "r", "defaultState": "denied", "updateState": "granted", "effectiveState": "granted" },
              "analytics_storage": { "code": "r", "defaultState": "denied", "updateState": "granted", "effectiveState": "granted" },
              "ad_user_data": { "code": "r", "defaultState": "denied", "updateState": "granted", "effectiveState": "granted" },
              "ad_personalization": { "code": "r", "defaultState": "denied", "updateState": "granted", "effectiveState": "granted" }
            }
          }
        }
      ]
    }
  }
}
```

---

## Built-In Rule Matrix

| Category | Rule ID | Phase | What It Detects |
|---|---|---|---|
| **Consent Mode v2** | `GCM_DEFAULT_MISSING` | `pre_consent` | Missing `gtag('consent', 'default', ...)` command on initial load |
| **Consent Mode v2** | `GCM_DEFAULT_ORDER` | `pre_consent` | Race condition where `gtm.js` or a tracking event pushed before consent default |
| **Consent Mode v2** | `GCM_V2_MISSING_SIGNALS` | `pre_consent` / `overall` | Missing `ad_storage`, `analytics_storage`, `ad_user_data`, or `ad_personalization` (or wire `gcd` code `l`) |
| **Consent Mode v2** | `GCM_PRECONSENT_NOT_DENIED` | `pre_consent` | Default consent command granted a signal before user interaction |
| **Wire Verification** | `GCM_PRECONSENT_WIRE_GRANTED` | `pre_consent` | Outgoing GA4 `/g/collect` hit transmitted granted `gcd` or `gcs` before consent |
| **Wire Verification** | `GCM_INVALID_GCD` | Any phase | Outgoing GA4 `/g/collect` hit sent a malformed or unknown `gcd` wire code (fail-closed) |
| **Wire Verification** | `GCM_REJECT_VIOLATION` | `after_reject` | Outgoing GA4 `gcd`/`gcs` hit or `dataLayer` consent update granted signals after Reject All |
| **CMP Action** | `CMP_REJECT_ACTION_FAILED` | `after_reject` | Reject All click could not be completed (`cmpActionTaken="not_found"`), preventing false passes |
| **Wire Verification** | `GCM_ACCEPT_NOT_GRANTED` | `after_accept` | Clicking Accept All failed to grant all four v2 signals in `dataLayer` or GA4 `gcd` hits |
| **Meta Pixel** | `META_PRECONSENT_LEAK` | `pre_consent` | `facebook.com/tr` request or `_fbp`/`_fbc` cookie observed before consent |
| **Meta Pixel** | `META_REJECT_LEAK` | `after_reject` | `facebook.com/tr` request or `_fbp`/`_fbc` cookie observed after Reject All |
| **Cookies** | `COOKIE_PRECONSENT_LEAK` | `pre_consent` | Forbidden cookies (`_fbp`, `_fbc`, `_ga`, `_ga_*`, `_gid`, `_gcl_au`, `_gcl_*`, or custom list) set pre-consent |
| **Cookies** | `COOKIE_REJECT_LEAK` | `after_reject` | Forbidden cookies set or retained after Reject All |
| **Event Contracts** | `GA4_*` / `META_*` / `DATALAYER_*` | Configurable | `_EVENT_MISSING`, `_SCHEMA_MISMATCH` (exact or regex param check), or `_FORBIDDEN_EVENT` |

---

## `gcd` 9-State & `gcs` Wire Reference

ConsentSpec parses live `gtag.js` `gcd` wire strings such as `13p3pPp2p5l1` (supporting both digit separators and uppercase CMP template metadata separators). The four lowercase state letters map sequentially to **`ad_storage`**, **`analytics_storage`**, **`ad_user_data`**, and **`ad_personalization`**:

| `gcd` Code | Default State | Update State | Effective State | Typical Meaning |
|---|---|---|---|---|
| `l` | `not_set` | `not_set` | `not_set` | Consent Mode v2 signal missing / unconfigured |
| `p` | `denied` | `not_set` | `denied` | Compliant pre-consent default (awaiting banner choice) |
| `q` | `denied` | `denied` | `denied` | Compliant Reject All transition |
| `r` | `denied` | `granted` | `granted` | Compliant Accept All transition |
| `t` | `granted` | `not_set` | `granted` | Pre-consent default set to granted (EEA violation) |
| `u` | `granted` | `denied` | `denied` | Default granted, then explicitly denied on update |
| `v` | `granted` | `granted` | `granted` | Default granted and confirmed granted |
| `m` | `not_set` | `denied` | `denied` | No default set; denied via update only |
| `n` | `not_set` | `granted` | `granted` | No default set; granted via update only |

Legacy `gcs` parameter decoding: `G100` (both denied), `G101` (`analytics_storage` granted), `G110` (`ad_storage` granted), `G111` (both granted).

---

## Configuration (`consentspec.yaml`) & CMP Support

Built-in presets in the MIT core cover **Cookiebot** (`cookiebot`) and **OneTrust** (`onetrust`), plus full custom selector support for any banner architecture — including **Open Shadow DOM**, **cross-origin iframes**, and **two-layer preference modals**:

```yaml
url: https://staging.example.com
timeoutMs: 20000
settleMs: 800
# Optional server-side GTM first-party collection host
customGa4Domains:
  - metrics.example.com
cmp:
  preset: custom # "cookiebot" | "onetrust" | "custom"
  acceptSelector: "#cmp-accept"
  rejectSelector: "#cmp-reject"
  # Optional for complex banners:
  # openPreferencesSelector: "#open-prefs"
  # savePreferencesSelector: "#save-prefs"
  # shadowHostSelector: "#usercentrics-root"
  # iframeSelector: "iframe[src*='consent']"
expect:
  requireConsentDefault: true
  requireDefaultBeforeTags: true
  requireV2Signals: true
  requirePreConsentDenied: true
  requireRejectMaintained: true
  requireAcceptGranted: true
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
        ecommerce.value:
          regex: "^[0-9]+(\\.[0-9]{1,2})?$"
```

### CLI Options & Exit Codes

```text
Usage:
  node dist/cli.js check <url> [--format text|json] [--accept <selector>] [--reject <selector>] [--timeout <ms>]
  node dist/cli.js check --config <consentspec.yaml> [--format text|json]

Exit codes:
  0  All assertions passed
  1  One or more audit assertions failed
  2  Configuration or CLI usage error
```

### GitHub Actions CI Example

```yaml
name: Consent Mode v2 Audit
on: [pull_request]
jobs:
  consent-audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci && npx playwright install --with-deps chromium && npm run build
      - run: node dist/cli.js check --config examples/consentspec.yaml --format text
```

---

## Comparison With Existing Free Tools

| Capability | GTM Preview / Tag Assistant | Browser DevTools Network Tab | ConsentSpec CLI (MIT) |
|---|---|---|---|
| Interactive visual tag-trigger debugging | ✓ Best for manual debugging | — | — |
| Headless CI gate with exit codes (`0` / `1` / `2`) | — | — | ✓ |
| Automatic 3-state browser isolation (Pre / Reject / Accept) | — (manual cookie clear) | — (manual reload/clear) | ✓ |
| Automatic `gcs` & 9-state `gcd` wire decoding | ✓ (UI only) | — (raw string only) | ✓ (Text & JSON) |
| Pre-consent `gtm.js` race condition detection | Partial | — | ✓ (init-script hook) |
| Automated Meta Pixel `/tr` & `_fbp` leak assertions | — | Manual filter | ✓ |
| Declarative YAML event & parameter contract checks | — | — | ✓ |

Use **GTM Tag Assistant** while interactively building tags; run **ConsentSpec** in CI to make sure future deployments never silently break them.

---

## Known Boundaries & Limitations

- **Local Playwright Chromium required**: Runs a real Chromium binary (`~300 MB` via `npx playwright install chromium`) and requires Node.js `>=20`.
- **IP-based EEA geo-gating**: Sites that hide their CMP banner entirely based on client IP geolocation require running ConsentSpec from an EEA network or EU CI runner.
- **Single-URL scope per invocation**: Each CLI command audits one URL (or one `consentspec.yaml` target) and outputs plain text or JSON.
- **CMP presets**: Out-of-the-box presets cover Cookiebot and OneTrust; other CMPs work by supplying selectors (`acceptSelector`, `rejectSelector`, `shadowHostSelector`, `iframeSelector`, or two-layer preference selectors).
- **Closed Shadow DOM**: Playwright pierces Open Shadow DOM roots and cross-origin iframes automatically, but cannot inspect closed Shadow DOM trees (`mode: "closed"`).

---

## Testing & Development

```bash
npm run typecheck         # TypeScript strict check
npm test                  # 19 unit tests + 10 offline Playwright E2E tests (9 fixtures + CLI; 29 tests total)
npm run demo              # Live CLI pass/fail walkthrough against built-in local fixtures
npm run test:live-smoke   # Optional live-site smoke test against public GA4/CMP sites
```

## License

MIT — see [LICENSE](./LICENSE).

---

## Hosted REST API & Remote MCP Service

The full ConsentSpec codebase is MIT open source so you can self-host or run Playwright CI checks locally at `$0`. If you want an immediately callable HTTPS endpoint or Remote MCP server for AI agents (Claude Desktop, Cursor, OpenBot) without managing infrastructure, use our live deployed gateway:

- **Live Service Portal & Free Sandbox Key**: [https://openbot-pro-portal.stst55.workers.dev/?service=consentspec](https://openbot-pro-portal.stst55.workers.dev/?service=consentspec)
- **Hosted REST API**: `POST https://openbot-pro-portal.stst55.workers.dev/api/consentspec/v1/inspect-url`
- **Remote MCP (Streamable HTTP JSON-RPC 2.0)**: `https://openbot-pro-portal.stst55.workers.dev/mcp/consentspec` (tool: `inspect_consent_url`)

### Quick REST Example

```bash
curl -X POST "https://openbot-pro-portal.stst55.workers.dev/api/consentspec/v1/inspect-url" \
  -H "Authorization: Bearer sk_test_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://www.google-analytics.com/g/collect?v=2&tid=G-TEST12345&gcs=G111&gcd=13r3r3r3r5"}'
```

### Remote MCP Client Config (`mcpServers`)

```json
{
  "mcpServers": {
    "consentspec": {
      "url": "https://openbot-pro-portal.stst55.workers.dev/mcp/consentspec",
      "headers": {
        "Authorization": "Bearer sk_test_YOUR_KEY"
      }
    }
  }
}
```

### Self-Host vs Hosted Service

| Capability | Self-Host CLI (MIT / GitHub) | Hosted API & Remote MCP Portal |
| :--- | :---: | :---: |
| Full 3-state Playwright browser audit (`Pre-Consent` / `Reject` / `Accept`) | ✓ | — |
| Instant HTTPS REST API (`/api/consentspec/v1/inspect-url`) for `gcs`/`gcd` decoding | — | ✓ |
| Zero-setup Remote MCP Server (`/mcp/consentspec`) for AI agents | — | ✓ |
| Unified API key & hourly quota management (Sandbox 30 req/hr free) | — | ✓ |
