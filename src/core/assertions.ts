import { analyzeDataLayerConsent } from './datalayer.js';
import { decodeGcd, decodeGcs } from './gcd-decoder.js';
import {
  REQUIRED_V2_SIGNALS,
  type AuditExpectations,
  type AuditFinding,
  type AuditPhase,
  type EventAssertionRule,
  type Ga4Hit,
  type GcdDecoded,
  type GcsDecoded,
  type PhaseCapture
} from './types.js';

const DEFAULT_FORBIDDEN_COOKIES = ['_fbp', '_fbc', '_ga', '_ga_*', '_gid', '_gcl_au', '_gcl_*'];

function resolveGcd(hit: Ga4Hit): GcdDecoded | undefined {
  if (hit.gcd) return hit.gcd;
  if (hit.gcdRaw !== undefined && hit.gcdRaw.trim() !== '') {
    return decodeGcd(hit.gcdRaw);
  }
  return undefined;
}

function resolveGcs(hit: Ga4Hit): GcsDecoded | undefined {
  if (hit.gcs) return hit.gcs;
  if (hit.gcsRaw !== undefined && hit.gcsRaw.trim() !== '') {
    return decodeGcs(hit.gcsRaw);
  }
  return undefined;
}

const DEFAULT_EXPECTATIONS: Required<
  Pick<
    AuditExpectations,
    | 'requireConsentDefault'
    | 'requireDefaultBeforeTags'
    | 'requireV2Signals'
    | 'requirePreConsentDenied'
    | 'requireRejectMaintained'
    | 'requireAcceptGranted'
    | 'forbidMetaBeforeConsent'
    | 'forbidMetaAfterReject'
  >
> = {
  requireConsentDefault: true,
  requireDefaultBeforeTags: true,
  requireV2Signals: true,
  requirePreConsentDenied: true,
  requireRejectMaintained: true,
  requireAcceptGranted: true,
  forbidMetaBeforeConsent: true,
  forbidMetaAfterReject: true
};

function matchesParamValue(
  actual: unknown,
  expected: string | number | boolean | { regex: string }
): boolean {
  if (actual === undefined || actual === null) return false;
  if (typeof expected === 'object' && expected !== null && 'regex' in expected) {
    return new RegExp(expected.regex).test(String(actual));
  }
  return String(actual) === String(expected);
}

function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  if (path in obj) return obj[path];
  const parts = path.split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function checkCookieForbidden(
  phase: PhaseCapture,
  patterns: string[],
  ruleId: string,
  findings: AuditFinding[]
): void {
  for (const cookie of phase.cookies) {
    const matched = patterns.some((p) => {
      if (p.endsWith('*')) {
        return cookie.name.startsWith(p.slice(0, -1));
      }
      return cookie.name === p;
    });
    if (matched) {
      findings.push({
        ruleId,
        severity: 'error',
        phase: phase.phase,
        message: `Forbidden cookie "${cookie.name}" was set during ${phase.phase}.`,
        details: { cookie: cookie.name, domain: cookie.domain }
      });
    }
  }
}

function evaluateEventRules(
  kind: 'ga4' | 'meta' | 'dataLayer',
  rules: EventAssertionRule[] | undefined,
  phases: Record<AuditPhase, PhaseCapture>,
  findings: AuditFinding[]
): void {
  if (!rules || rules.length === 0) return;

  for (const rule of rules) {
    const targetPhase: AuditPhase = rule.phase ?? 'after_accept';
    const capture = phases[targetPhase];

    const matchingPayloads: Array<Record<string, unknown>> = [];
    if (kind === 'ga4') {
      for (const hit of capture.ga4Hits) {
        if (hit.eventName === rule.event) {
          matchingPayloads.push({ ...hit.rawParams, ...hit.eventParams });
        }
      }
    } else if (kind === 'meta') {
      for (const hit of capture.metaHits) {
        if (hit.eventName === rule.event) {
          matchingPayloads.push({ ...hit.rawParams, ...hit.customData });
        }
      }
    } else {
      for (const rec of capture.dataLayer) {
        if (rec.eventName === rule.event) {
          matchingPayloads.push(rec.payload);
        }
      }
    }

    if (rule.forbidden) {
      if (matchingPayloads.length > 0) {
        findings.push({
          ruleId: `${kind.toUpperCase()}_FORBIDDEN_EVENT`,
          severity: 'error',
          phase: targetPhase,
          message: `Forbidden ${kind} event "${rule.event}" fired in ${targetPhase}.`,
          details: { count: matchingPayloads.length }
        });
      }
      continue;
    }

    const required = rule.required !== false;
    if (matchingPayloads.length === 0) {
      if (required) {
        findings.push({
          ruleId: `${kind.toUpperCase()}_EVENT_MISSING`,
          severity: 'error',
          phase: targetPhase,
          message: `Expected ${kind} event "${rule.event}" did not fire during ${targetPhase}.`
        });
      }
      continue;
    }

    if (rule.params) {
      const matchedOne = matchingPayloads.some((payload) =>
        Object.entries(rule.params!).every(([k, expected]) =>
          matchesParamValue(getNestedValue(payload, k), expected)
        )
      );
      if (!matchedOne) {
        findings.push({
          ruleId: `${kind.toUpperCase()}_SCHEMA_MISMATCH`,
          severity: 'error',
          phase: targetPhase,
          message: `${kind} event "${rule.event}" fired in ${targetPhase}, but required parameters did not match.`,
          details: { expectedParams: rule.params, observedPayloads: matchingPayloads.slice(0, 3) }
        });
      }
    }
  }
}

export function evaluateAudit(
  phases: Record<AuditPhase, PhaseCapture>,
  userExpectations?: AuditExpectations
): AuditFinding[] {
  const exp = { ...DEFAULT_EXPECTATIONS, ...(userExpectations ?? {}) };
  const findings: AuditFinding[] = [];

  const pre = phases.pre_consent;
  const rej = phases.after_reject;
  const acc = phases.after_accept;

  // 1. DataLayer Consent Mode v2 analysis on pre-consent load
  const dlPre = analyzeDataLayerConsent(pre.dataLayer);

  if (exp.requireConsentDefault && !dlPre.hasDefault) {
    findings.push({
      ruleId: 'GCM_DEFAULT_MISSING',
      severity: 'error',
      phase: 'pre_consent',
      message: "Missing gtag('consent', 'default', ...) command in window.dataLayer on initial load."
    });
  }

  if (exp.requireDefaultBeforeTags && dlPre.hasDefault && !dlPre.defaultBeforeTags) {
    const offendingIndex = dlPre.lateDefaultIndex >= 0 ? dlPre.lateDefaultIndex : dlPre.defaultIndex;
    findings.push({
      ruleId: 'GCM_DEFAULT_ORDER',
      severity: 'error',
      phase: 'pre_consent',
      message: `Consent default (index ${offendingIndex}) fired after tag execution (index ${dlPre.firstGtmOrTagIndex}).`,
      details: { defaultIndex: offendingIndex, firstTagIndex: dlPre.firstGtmOrTagIndex }
    });
  }

  // Fail-closed check for malformed / unknown gcd wire parameters across all phases
  for (const capture of [pre, rej, acc]) {
    for (const hit of capture.ga4Hits) {
      const gcd = resolveGcd(hit);
      if (gcd && !gcd.valid) {
        findings.push({
          ruleId: 'GCM_INVALID_GCD',
          severity: 'error',
          phase: capture.phase,
          message: `GA4 hit sent invalid or unknown gcd="${hit.gcdRaw ?? gcd.raw}" (${gcd.error ?? 'malformed gcd'}).`,
          details: { gcd: hit.gcdRaw ?? gcd.raw, error: gcd.error }
        });
      }
    }
  }

  if (exp.requireV2Signals) {
    if (dlPre.hasDefault && dlPre.missingV2Signals.length > 0) {
      findings.push({
        ruleId: 'GCM_V2_MISSING_SIGNALS',
        severity: 'error',
        phase: 'pre_consent',
        message: `Consent Mode v2 default is missing required signal(s): ${dlPre.missingV2Signals.join(', ')}.`,
        details: { missingSignals: dlPre.missingV2Signals }
      });
    }
    const incompleteWireHit = [...pre.ga4Hits, ...rej.ga4Hits, ...acc.ga4Hits].find((h) => {
      const gcd = resolveGcd(h);
      return gcd && gcd.valid && !gcd.isV2Complete;
    });
    const incompleteGcd = incompleteWireHit ? resolveGcd(incompleteWireHit) : undefined;
    if (incompleteGcd) {
      findings.push({
        ruleId: 'GCM_V2_MISSING_SIGNALS',
        severity: 'error',
        phase: 'overall',
        message: `GA4 wire gcd="${incompleteGcd.raw}" has unset v2 signals (code "l").`,
        details: { gcd: incompleteGcd.raw, signals: incompleteGcd.signals }
      });
    }
  }

  // 2. Pre-Consent Denied checks (dataLayer + GA4 wire gcs/gcd)
  if (exp.requirePreConsentDenied) {
    if (dlPre.hasDefault && dlPre.nonDeniedDefaultSignals.length > 0) {
      findings.push({
        ruleId: 'GCM_PRECONSENT_NOT_DENIED',
        severity: 'error',
        phase: 'pre_consent',
        message: `Pre-consent default signal(s) were not set to "denied": ${dlPre.nonDeniedDefaultSignals.join(', ')}.`,
        details: {
          nonDeniedSignals: dlPre.nonDeniedDefaultSignals,
          defaultPayload: dlPre.defaultPayload
        }
      });
    }
    for (const hit of pre.ga4Hits) {
      const gcd = resolveGcd(hit);
      if (gcd?.valid) {
        const grantedSignals = REQUIRED_V2_SIGNALS.filter(
          (s) => gcd.signals[s].effectiveState === 'granted'
        );
        if (grantedSignals.length > 0) {
          findings.push({
            ruleId: 'GCM_PRECONSENT_WIRE_GRANTED',
            severity: 'error',
            phase: 'pre_consent',
            message: `GA4 hit sent granted signal(s) (${grantedSignals.join(', ')}) before consent via gcd="${gcd.raw}".`
          });
        }
      }
      const gcs = resolveGcs(hit);
      if (gcs?.valid && (gcs.ad_storage === 'granted' || gcs.analytics_storage === 'granted')) {
        findings.push({
          ruleId: 'GCM_PRECONSENT_WIRE_GRANTED',
          severity: 'error',
          phase: 'pre_consent',
          message: `GA4 hit sent granted gcs="${gcs.raw}" before user consent.`
        });
      }
    }
  }

  // 3. Reject-All checks (CMP action + dataLayer updates + GA4 wire gcd & gcs)
  if (exp.requireRejectMaintained) {
    if (rej.cmpActionTaken === 'not_found') {
      findings.push({
        ruleId: 'CMP_REJECT_ACTION_FAILED',
        severity: 'error',
        phase: 'after_reject',
        message: rej.cmpDetected
          ? `Detected CMP "${rej.cmpDetected}", but Reject All action could not be completed (cmpActionTaken="not_found").`
          : 'Reject All action could not be completed because no CMP banner or reject control was found (cmpActionTaken="not_found").',
        details: { cmpDetected: rej.cmpDetected, cmpActionTaken: rej.cmpActionTaken }
      });
    }

    const dlRej = analyzeDataLayerConsent(rej.dataLayer);
    for (const upd of dlRej.updates) {
      const grantedSignals = REQUIRED_V2_SIGNALS.filter((s) => upd.payload[s] === 'granted');
      if (grantedSignals.length > 0) {
        findings.push({
          ruleId: 'GCM_REJECT_VIOLATION',
          severity: 'error',
          phase: 'after_reject',
          message: `dataLayer consent update granted signal(s) (${grantedSignals.join(', ')}) after Reject All.`,
          details: { index: upd.index, grantedSignals, payload: upd.payload }
        });
      }
    }

    for (const hit of rej.ga4Hits) {
      const gcd = resolveGcd(hit);
      if (gcd?.valid) {
        const grantedSignals = REQUIRED_V2_SIGNALS.filter(
          (s) => gcd.signals[s].effectiveState === 'granted'
        );
        if (grantedSignals.length > 0) {
          findings.push({
            ruleId: 'GCM_REJECT_VIOLATION',
            severity: 'error',
            phase: 'after_reject',
            message: `GA4 hit sent granted signal(s) (${grantedSignals.join(', ')}) after Reject All via gcd="${gcd.raw}".`
          });
        }
      }
      const gcs = resolveGcs(hit);
      if (gcs?.valid && (gcs.ad_storage === 'granted' || gcs.analytics_storage === 'granted')) {
        findings.push({
          ruleId: 'GCM_REJECT_VIOLATION',
          severity: 'error',
          phase: 'after_reject',
          message: `GA4 hit sent granted gcs="${gcs.raw}" after Reject All.`
        });
      }
    }
  }

  // 4. Accept-All checks (never let 2-signal gcs override failing/present 4-signal gcd)
  if (exp.requireAcceptGranted) {
    const dlAcc = analyzeDataLayerConsent(acc.dataLayer);
    const hasGrantedUpdate = dlAcc.updates.some((u) =>
      REQUIRED_V2_SIGNALS.every((s) => u.payload[s] === 'granted')
    );

    const accHitsWithGcd = acc.ga4Hits.filter((h) => resolveGcd(h) !== undefined);
    const hasGrantedGcdWire = accHitsWithGcd.some((h) => {
      const gcd = resolveGcd(h);
      return Boolean(
        gcd?.valid && REQUIRED_V2_SIGNALS.every((s) => gcd.signals[s].effectiveState === 'granted')
      );
    });
    const hasGrantedV1GcsOnlyWire = acc.ga4Hits.some((h) => {
      if (resolveGcd(h) !== undefined) return false;
      const gcs = resolveGcs(h);
      return Boolean(gcs?.valid && gcs.ad_storage === 'granted' && gcs.analytics_storage === 'granted');
    });

    const acceptSatisfied =
      accHitsWithGcd.length > 0
        ? hasGrantedGcdWire
        : hasGrantedUpdate || (!exp.requireV2Signals && hasGrantedV1GcsOnlyWire);

    if (!acceptSatisfied) {
      findings.push({
        ruleId: 'GCM_ACCEPT_NOT_GRANTED',
        severity: 'error',
        phase: 'after_accept',
        message:
          accHitsWithGcd.length > 0
            ? 'Accept All did not result in all 4 Consent Mode v2 signals granted on outgoing GA4 gcd wire hits.'
            : 'Accept All did not result in granted Consent Mode v2 signals in dataLayer or GA4 requests.'
      });
    }
  }

  // 5. Meta Pixel leak checks
  if (exp.forbidMetaBeforeConsent) {
    const hasFbp = pre.cookies.some((c) => c.name === '_fbp' || c.name === '_fbc');
    if (pre.metaHits.length > 0 || hasFbp) {
      findings.push({
        ruleId: 'META_PRECONSENT_LEAK',
        severity: 'error',
        phase: 'pre_consent',
        message: `Meta Pixel leaked before consent (${pre.metaHits.length} /tr hit(s), _fbp/_fbc cookie: ${hasFbp}).`,
        details: { metaHits: pre.metaHits.length, hasFbp }
      });
    }
  }

  if (exp.forbidMetaAfterReject) {
    const hasFbp = rej.cookies.some((c) => c.name === '_fbp' || c.name === '_fbc');
    if (rej.metaHits.length > 0 || hasFbp) {
      findings.push({
        ruleId: 'META_REJECT_LEAK',
        severity: 'error',
        phase: 'after_reject',
        message: `Meta Pixel leaked after Reject All (${rej.metaHits.length} /tr hit(s), _fbp/_fbc cookie: ${hasFbp}).`,
        details: { metaHits: rej.metaHits.length, hasFbp }
      });
    }
  }

  // 6. Cookie leak checks
  const defaultForbiddenPre = exp.forbiddenCookiesBeforeConsent ?? DEFAULT_FORBIDDEN_COOKIES;
  const defaultForbiddenRej = exp.forbiddenCookiesAfterReject ?? DEFAULT_FORBIDDEN_COOKIES;
  checkCookieForbidden(pre, defaultForbiddenPre, 'COOKIE_PRECONSENT_LEAK', findings);
  checkCookieForbidden(rej, defaultForbiddenRej, 'COOKIE_REJECT_LEAK', findings);

  // 7. Declarative event assertions
  evaluateEventRules('ga4', exp.ga4Events, phases, findings);
  evaluateEventRules('meta', exp.metaEvents, phases, findings);
  evaluateEventRules('dataLayer', exp.dataLayerEvents, phases, findings);

  return findings;
}
