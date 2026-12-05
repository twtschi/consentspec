import { analyzeDataLayerConsent } from './datalayer.js';
import {
  REQUIRED_V2_SIGNALS,
  type AuditExpectations,
  type AuditFinding,
  type AuditPhase,
  type EventAssertionRule,
  type PhaseCapture
} from './types.js';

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
    findings.push({
      ruleId: 'GCM_DEFAULT_ORDER',
      severity: 'error',
      phase: 'pre_consent',
      message: `Consent default (index ${dlPre.defaultIndex}) fired after tag execution (index ${dlPre.firstGtmOrTagIndex}).`,
      details: { defaultIndex: dlPre.defaultIndex, firstTagIndex: dlPre.firstGtmOrTagIndex }
    });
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
    const incompleteWireHit = [...pre.ga4Hits, ...rej.ga4Hits, ...acc.ga4Hits].find(
      (h) => h.gcd && h.gcd.valid && !h.gcd.isV2Complete
    );
    if (incompleteWireHit?.gcd) {
      findings.push({
        ruleId: 'GCM_V2_MISSING_SIGNALS',
        severity: 'error',
        phase: 'overall',
        message: `GA4 wire gcd="${incompleteWireHit.gcd.raw}" has unset v2 signals (code "l").`,
        details: { gcd: incompleteWireHit.gcd.raw, signals: incompleteWireHit.gcd.signals }
      });
    }
  }

  // 2. Pre-Consent Denied checks (dataLayer + GA4 wire gcs/gcd)
  if (exp.requirePreConsentDenied) {
    if (dlPre.hasDefault && dlPre.missingV2Signals.length === 0 && !dlPre.defaultAllDenied) {
      findings.push({
        ruleId: 'GCM_PRECONSENT_NOT_DENIED',
        severity: 'error',
        phase: 'pre_consent',
        message: 'Pre-consent default signals were not all set to "denied".',
        details: { defaultPayload: dlPre.defaultPayload }
      });
    }
    for (const hit of pre.ga4Hits) {
      if (hit.gcd?.valid) {
        const grantedSignals = REQUIRED_V2_SIGNALS.filter(
          (s) => hit.gcd!.signals[s].effectiveState === 'granted'
        );
        if (grantedSignals.length > 0) {
          findings.push({
            ruleId: 'GCM_PRECONSENT_WIRE_GRANTED',
            severity: 'error',
            phase: 'pre_consent',
            message: `GA4 hit sent granted signal(s) (${grantedSignals.join(', ')}) before consent via gcd="${hit.gcd.raw}".`
          });
        }
      }
      if (hit.gcs?.valid && (hit.gcs.ad_storage === 'granted' || hit.gcs.analytics_storage === 'granted')) {
        findings.push({
          ruleId: 'GCM_PRECONSENT_WIRE_GRANTED',
          severity: 'error',
          phase: 'pre_consent',
          message: `GA4 hit sent granted gcs="${hit.gcs.raw}" before user consent.`
        });
      }
    }
  }

  // 3. Reject-All checks
  if (exp.requireRejectMaintained) {
    for (const hit of rej.ga4Hits) {
      if (hit.gcd?.valid) {
        const grantedSignals = REQUIRED_V2_SIGNALS.filter(
          (s) => hit.gcd!.signals[s].effectiveState === 'granted'
        );
        if (grantedSignals.length > 0) {
          findings.push({
            ruleId: 'GCM_REJECT_VIOLATION',
            severity: 'error',
            phase: 'after_reject',
            message: `GA4 hit sent granted signal(s) (${grantedSignals.join(', ')}) after Reject All via gcd="${hit.gcd.raw}".`
          });
        }
      }
    }
  }

  // 4. Accept-All checks
  if (exp.requireAcceptGranted) {
    const dlAcc = analyzeDataLayerConsent(acc.dataLayer);
    const hasGrantedUpdate = dlAcc.updates.some((u) =>
      REQUIRED_V2_SIGNALS.every((s) => u.payload[s] === 'granted')
    );
    const hasGrantedWire = acc.ga4Hits.some(
      (h) =>
        (h.gcd?.valid && REQUIRED_V2_SIGNALS.every((s) => h.gcd!.signals[s].effectiveState === 'granted')) ||
        (h.gcs?.valid && h.gcs.ad_storage === 'granted' && h.gcs.analytics_storage === 'granted')
    );
    if (!hasGrantedUpdate && !hasGrantedWire) {
      findings.push({
        ruleId: 'GCM_ACCEPT_NOT_GRANTED',
        severity: 'error',
        phase: 'after_accept',
        message: 'Accept All did not result in granted Consent Mode v2 signals in dataLayer or GA4 requests.'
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
  const defaultForbiddenPre = exp.forbiddenCookiesBeforeConsent ?? ['_fbp', '_fbc', '_ga', '_gid', '_gcl_au'];
  const defaultForbiddenRej = exp.forbiddenCookiesAfterReject ?? ['_fbp', '_fbc', '_ga', '_gid', '_gcl_au'];
  checkCookieForbidden(pre, defaultForbiddenPre, 'COOKIE_PRECONSENT_LEAK', findings);
  checkCookieForbidden(rej, defaultForbiddenRej, 'COOKIE_REJECT_LEAK', findings);

  // 7. Declarative event assertions
  evaluateEventRules('ga4', exp.ga4Events, phases, findings);
  evaluateEventRules('meta', exp.metaEvents, phases, findings);
  evaluateEventRules('dataLayer', exp.dataLayerEvents, phases, findings);

  return findings;
}
