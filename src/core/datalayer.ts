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

export interface DataLayerConsentAnalysis {
  hasDefault: boolean;
  defaultIndex: number;
  firstGtmOrTagIndex: number;
  defaultBeforeTags: boolean;
  defaultPayload: Record<string, unknown>;
  missingV2Signals: ConsentSignalName[];
  defaultAllDenied: boolean;
  updates: Array<{ index: number; payload: Record<string, unknown> }>;
}

export function analyzeDataLayerConsent(records: DataLayerRecord[]): DataLayerConsentAnalysis {
  const defaultRec = records.find(
    (r) => r.kind === 'consent' && r.command === 'consent' && r.subcommand === 'default'
  );
  const firstTagRec = records.find(
    (r) =>
      r.eventName === 'gtm.js' ||
      r.eventName === 'gtm.dom' ||
      r.eventName === 'page_view' ||
      (r.kind === 'command' && (r.command === 'config' || r.command === 'event'))
  );

  const defaultIndex = defaultRec ? defaultRec.index : -1;
  const firstGtmOrTagIndex = firstTagRec ? firstTagRec.index : -1;
  const defaultBeforeTags =
    defaultRec !== undefined && (firstTagRec === undefined || defaultIndex < firstGtmOrTagIndex);

  const defaultPayload = defaultRec?.payload ?? {};
  const missingV2Signals = REQUIRED_V2_SIGNALS.filter(
    (sig) => typeof defaultPayload[sig] !== 'string'
  );
  const defaultAllDenied =
    defaultRec !== undefined &&
    missingV2Signals.length === 0 &&
    REQUIRED_V2_SIGNALS.every((sig) => defaultPayload[sig] === 'denied');

  const updates = records
    .filter((r) => r.kind === 'consent' && r.command === 'consent' && r.subcommand === 'update')
    .map((r) => ({ index: r.index, payload: r.payload }));

  return {
    hasDefault: defaultRec !== undefined,
    defaultIndex,
    firstGtmOrTagIndex,
    defaultBeforeTags,
    defaultPayload,
    missingV2Signals,
    defaultAllDenied,
    updates
  };
}
