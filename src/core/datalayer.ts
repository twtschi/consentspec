import { REQUIRED_V2_SIGNALS, type ConsentSignalName, type DataLayerRecord } from './types.js';

/**
 * Browser init-script injected before any page script executes.
 * Captures every push to window.dataLayer with monotonic index and timestamp,
 * handling both plain objects and gtag() `arguments` array-like pushes.
 */
export function buildDataLayerInitScript(): string {
  return `(() => {
    const log = [];
    Object.defineProperty(window, '__consentspec_dl__', {
      value: log,
      configurable: false,
      enumerable: false,
      writable: false
    });

    function normalizeEntry(item) {
      const ts = Date.now();
      const idx = log.length;
      if (item && typeof item === 'object' && typeof item.length === 'number' && !Array.isArray(item)) {
        item = Array.prototype.slice.call(item);
      }
      if (Array.isArray(item)) {
        const cmd = typeof item[0] === 'string' ? item[0] : undefined;
        const sub = typeof item[1] === 'string' ? item[1] : undefined;
        const payload = item[2] && typeof item[2] === 'object' ? JSON.parse(JSON.stringify(item[2])) : {};
        log.push({
          index: idx,
          timestamp: ts,
          kind: cmd === 'consent' ? 'consent' : 'command',
          command: cmd,
          subcommand: sub,
          eventName: cmd === 'event' ? sub : undefined,
          payload,
          raw: JSON.parse(JSON.stringify(item))
        });
        return;
      }
      if (item && typeof item === 'object') {
        let cloned = {};
        try {
          cloned = JSON.parse(JSON.stringify(item));
        } catch {
          cloned = { unserializable: true };
        }
        const ev = typeof cloned.event === 'string' ? cloned.event : undefined;
        log.push({
          index: idx,
          timestamp: ts,
          kind: ev ? 'event' : 'object',
          eventName: ev,
          payload: cloned,
          raw: cloned
        });
      }
    }

    function hookArray(arr) {
      if (!Array.isArray(arr) || arr.__consentspec_hooked__) return arr;
      for (let i = 0; i < arr.length; i++) {
        normalizeEntry(arr[i]);
      }
      const origPush = arr.push;
      arr.push = function (...args) {
        for (const a of args) {
          normalizeEntry(a);
        }
        return origPush.apply(this, args);
      };
      Object.defineProperty(arr, '__consentspec_hooked__', { value: true, enumerable: false });
      return arr;
    }

    let currentDl = hookArray(window.dataLayer || []);
    Object.defineProperty(window, 'dataLayer', {
      configurable: true,
      enumerable: true,
      get() {
        return currentDl;
      },
      set(val) {
        currentDl = Array.isArray(val) ? hookArray(val) : val;
      }
    });
  })();`;
}

export interface DataLayerDefaultCommand {
  index: number;
  payload: Record<string, unknown>;
  regions: string[];
}

export interface DataLayerConsentAnalysis {
  hasDefault: boolean;
  defaultIndex: number;
  lateDefaultIndex: number;
  firstGtmOrTagIndex: number;
  defaultBeforeTags: boolean;
  defaultPayload: Record<string, unknown>;
  defaultCommands: DataLayerDefaultCommand[];
  hasRegionalDefault: boolean;
  missingV2Signals: ConsentSignalName[];
  nonDeniedDefaultSignals: ConsentSignalName[];
  defaultAllDenied: boolean;
  updates: Array<{ index: number; payload: Record<string, unknown> }>;
}

function extractRegions(payload: Record<string, unknown>): string[] {
  const reg = payload.region;
  if (!Array.isArray(reg)) return [];
  return reg.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

export function analyzeDataLayerConsent(records: DataLayerRecord[]): DataLayerConsentAnalysis {
  const defaultRecs = records.filter(
    (r) => r.kind === 'consent' && r.command === 'consent' && r.subcommand === 'default'
  );
  const firstTagRec = records.find(
    (r) =>
      r.eventName === 'gtm.js' ||
      r.eventName === 'gtm.dom' ||
      r.eventName === 'page_view' ||
      (r.kind === 'command' && (r.command === 'config' || r.command === 'event'))
  );

  const defaultCommands: DataLayerDefaultCommand[] = defaultRecs.map((r) => ({
    index: r.index,
    payload: r.payload,
    regions: extractRegions(r.payload)
  }));

  const defaultIndex = defaultRecs.length > 0 ? defaultRecs[0].index : -1;
  const firstGtmOrTagIndex = firstTagRec ? firstTagRec.index : -1;
  const lateDefault =
    firstTagRec !== undefined ? defaultRecs.find((r) => r.index >= firstGtmOrTagIndex) : undefined;
  const lateDefaultIndex = lateDefault ? lateDefault.index : -1;
  const defaultBeforeTags = defaultRecs.length > 0 && lateDefault === undefined;

  // Merge unscoped global defaults first, then layer region-scoped defaults on top.
  // This reflects Google Consent Mode v2 semantics where a regional default (e.g. EEA)
  // overrides a global default regardless of push order, and also supports split v1+v2 defaults.
  const globalDefaults = defaultCommands.filter((c) => c.regions.length === 0);
  const regionalDefaults = defaultCommands.filter((c) => c.regions.length > 0);
  const defaultPayload: Record<string, unknown> = {};
  for (const cmd of [...globalDefaults, ...regionalDefaults]) {
    for (const [k, v] of Object.entries(cmd.payload)) {
      if (k !== 'region' && v !== undefined) {
        defaultPayload[k] = v;
      }
    }
  }

  const missingV2Signals = REQUIRED_V2_SIGNALS.filter(
    (sig) => typeof defaultPayload[sig] !== 'string'
  );
  const nonDeniedDefaultSignals = REQUIRED_V2_SIGNALS.filter(
    (sig) => typeof defaultPayload[sig] === 'string' && defaultPayload[sig] !== 'denied'
  );
  const defaultAllDenied =
    defaultRecs.length > 0 &&
    missingV2Signals.length === 0 &&
    nonDeniedDefaultSignals.length === 0;

  const updates = records
    .filter((r) => r.kind === 'consent' && r.command === 'consent' && r.subcommand === 'update')
    .map((r) => ({ index: r.index, payload: r.payload }));

  return {
    hasDefault: defaultRecs.length > 0,
    defaultIndex,
    lateDefaultIndex,
    firstGtmOrTagIndex,
    defaultBeforeTags,
    defaultPayload,
    defaultCommands,
    hasRegionalDefault: regionalDefaults.length > 0,
    missingV2Signals,
    nonDeniedDefaultSignals,
    defaultAllDenied,
    updates
  };
}
