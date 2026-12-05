export type ConsentDecision = 'granted' | 'denied' | 'not_set';

export type AuditPhase = 'pre_consent' | 'after_reject' | 'after_accept';

export type ConsentSignalName =
  | 'ad_storage'
  | 'analytics_storage'
  | 'ad_user_data'
  | 'ad_personalization';

export const REQUIRED_V2_SIGNALS: readonly ConsentSignalName[] = [
  'ad_storage',
  'analytics_storage',
  'ad_user_data',
  'ad_personalization'
] as const;

export interface GcsDecoded {
  raw: string;
  valid: boolean;
  ad_storage: ConsentDecision;
  analytics_storage: ConsentDecision;
  error?: string;
}

export interface GcdSignalState {
  code: string;
  defaultState: ConsentDecision;
  updateState: ConsentDecision;
  effectiveState: ConsentDecision;
}

export interface GcdDecoded {
  raw: string;
  valid: boolean;
  version?: string;
  trailing?: string;
  signals: Record<ConsentSignalName, GcdSignalState>;
  isV2Complete: boolean;
  error?: string;
}

export interface Ga4Hit {
  url: string;
  timestamp: number;
  measurementId?: string;
  eventName?: string;
  gcsRaw?: string;
  gcdRaw?: string;
  gcs?: GcsDecoded;
  gcd?: GcdDecoded;
  eventParams: Record<string, string>;
  items: string[];
  rawParams: Record<string, string>;
  isServerSide?: boolean;
}

export interface MetaPixelHit {
  url: string;
  timestamp: number;
  pixelId?: string;
  eventName?: string;
  eventId?: string;
  customData: Record<string, string>;
  rawParams: Record<string, string>;
}

export interface DataLayerRecord {
  index: number;
  timestamp: number;
  kind: 'consent' | 'event' | 'object' | 'command';
  command?: string;
  subcommand?: string;
  eventName?: string;
  payload: Record<string, unknown>;
  raw: unknown;
}

export interface CookieSnapshot {
  name: string;
  domain: string;
  path: string;
  valueLength: number;
  httpOnly: boolean;
  secure: boolean;
}

export interface CmpPreset {
  id: string;
  name: string;
  detectSelectors: string[];
  acceptSelectors: string[];
  rejectSelectors?: string[];
  openPreferencesSelectors?: string[];
  savePreferencesSelectors?: string[];
  iframeSelectors?: string[];
  shadowHostSelectors?: string[];
}

export interface CustomCmpConfig {
  preset?: string;
  acceptSelector?: string;
  rejectSelector?: string;
  openPreferencesSelector?: string;
  savePreferencesSelector?: string;
  iframeSelector?: string;
  shadowHostSelector?: string;
}

export interface EventAssertionRule {
  event: string;
  phase?: AuditPhase;
  required?: boolean;
  forbidden?: boolean;
  params?: Record<string, string | number | boolean | { regex: string }>;
}

export interface JourneyStep {
  action: 'goto' | 'click' | 'fill' | 'wait';
  url?: string;
  selector?: string;
  value?: string;
  ms?: number;
}

export interface AuditExpectations {
  requireConsentDefault?: boolean;
  requireDefaultBeforeTags?: boolean;
  requireV2Signals?: boolean;
  requirePreConsentDenied?: boolean;
  requireRejectMaintained?: boolean;
  requireAcceptGranted?: boolean;
  forbidMetaBeforeConsent?: boolean;
  forbidMetaAfterReject?: boolean;
  forbiddenCookiesBeforeConsent?: string[];
  forbiddenCookiesAfterReject?: string[];
  ga4Events?: EventAssertionRule[];
  metaEvents?: EventAssertionRule[];
  dataLayerEvents?: EventAssertionRule[];
}

export interface AuditConfig {
  url: string;
  name?: string;
  timeoutMs?: number;
  settleMs?: number;
  cmp?: CustomCmpConfig;
  expect?: AuditExpectations;
  customGa4Domains?: string[];
  locale?: string;
  timezoneId?: string;
  extraHeaders?: Record<string, string>;
  journeyAfterAccept?: JourneyStep[];
}

export interface PhaseCapture {
  phase: AuditPhase;
  url: string;
  cmpDetected?: string;
  cmpActionTaken?: 'none' | 'reject' | 'accept' | 'not_found';
  dataLayer: DataLayerRecord[];
  ga4Hits: Ga4Hit[];
  metaHits: MetaPixelHit[];
  cookies: CookieSnapshot[];
  thirdPartyHosts: string[];
  allRequests: Array<{ url: string; method: string; postData?: string; timestamp: number }>;
  screenshotBase64?: string;
}

export type FindingSeverity = 'error' | 'warning' | 'info';

export interface AuditFinding {
  ruleId: string;
  severity: FindingSeverity;
  phase: AuditPhase | 'overall';
  message: string;
  details?: Record<string, unknown>;
}

export interface AuditResult {
  url: string;
  name?: string;
  timestamp: string;
  passed: boolean;
  summary: {
    errors: number;
    warnings: number;
    cmpDetected?: string;
    preConsentGcd?: string;
    afterRejectGcd?: string;
    afterAcceptGcd?: string;
  };
  phases: Record<AuditPhase, PhaseCapture>;
  findings: AuditFinding[];
}
