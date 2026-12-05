import type { Frame, Locator, Page } from 'playwright';
import type { CmpPreset, CustomCmpConfig } from './types.js';

export const BASE_CMP_PRESETS: readonly CmpPreset[] = [
  {
    id: 'cookiebot',
    name: 'Cookiebot',
    detectSelectors: ['#CybotCookiebotDialog', '#CybotCookiebotDialogBody'],
    acceptSelectors: [
      '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
      '#CybotCookiebotDialogBodyButtonAccept'
    ],
    rejectSelectors: [
      '#CybotCookiebotDialogBodyButtonDecline',
      '#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll'
    ]
  },
  {
    id: 'onetrust',
    name: 'OneTrust',
    detectSelectors: ['#onetrust-banner-sdk', '#onetrust-consent-sdk'],
    acceptSelectors: ['#onetrust-accept-btn-handler'],
    rejectSelectors: ['#onetrust-reject-all-handler'],
    openPreferencesSelectors: ['#onetrust-pc-btn-handler'],
    savePreferencesSelectors: ['.save-preference-btn-handler', '.ot-pc-refuse-all-handler']
  }
];

function buildCustomPreset(custom?: CustomCmpConfig): CmpPreset | null {
  if (!custom) return null;
  if (
    !custom.acceptSelector &&
    !custom.rejectSelector &&
    !custom.openPreferencesSelector &&
    !custom.savePreferencesSelector
  ) {
    return null;
  }
  return {
    id: 'custom',
    name: 'Custom CMP',
    detectSelectors: [
      ...(custom.acceptSelector ? [custom.acceptSelector] : []),
      ...(custom.rejectSelector ? [custom.rejectSelector] : []),
      ...(custom.openPreferencesSelector ? [custom.openPreferencesSelector] : [])
    ],
    acceptSelectors: custom.acceptSelector ? [custom.acceptSelector] : [],
    rejectSelectors: custom.rejectSelector ? [custom.rejectSelector] : [],
    openPreferencesSelectors: custom.openPreferencesSelector ? [custom.openPreferencesSelector] : [],
    savePreferencesSelectors: custom.savePreferencesSelector ? [custom.savePreferencesSelector] : [],
    iframeSelectors: custom.iframeSelector ? [custom.iframeSelector] : [],
    shadowHostSelectors: custom.shadowHostSelector ? [custom.shadowHostSelector] : []
  };
}

async function findVisibleLocatorInTarget(
  target: Page | Frame,
  selector: string,
  shadowHosts: string[] = [],
  timeoutMs = 1200
): Promise<Locator | null> {
  // Playwright CSS engine pierces open shadow roots natively.
  const candidates: string[] = [selector];
  for (const host of shadowHosts) {
    candidates.push(`${host} ${selector}`);
  }

  for (const candidate of candidates) {
    try {
      const loc = target.locator(candidate).first();
      if (await loc.isVisible({ timeout: timeoutMs })) {
        return loc;
      }
    } catch {
      // ignore selector mismatch or detached frame
    }
  }
  return null;
}

async function locateAcrossDocumentAndFrames(
  page: Page,
  selectors: string[],
  iframeSelectors: string[] = [],
  shadowHosts: string[] = [],
  timeoutMs = 1500
): Promise<Locator | null> {
  if (selectors.length === 0) return null;

  // 1. Try main page (including open Shadow DOM piercing)
  for (const sel of selectors) {
    const loc = await findVisibleLocatorInTarget(page, sel, shadowHosts, timeoutMs);
    if (loc) return loc;
  }

  // 2. Try explicit iframe selectors first
  for (const iframeSel of iframeSelectors) {
    for (const sel of selectors) {
      try {
        const loc = page.frameLocator(iframeSel).locator(sel).first();
        if (await loc.isVisible({ timeout: timeoutMs })) {
          return loc;
        }
      } catch {
        // continue
      }
    }
  }

  // 3. Traverse all child frames (supports cross-origin iframes)
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    for (const sel of selectors) {
      const loc = await findVisibleLocatorInTarget(frame, sel, shadowHosts, 700);
      if (loc) return loc;
    }
  }

  return null;
}

export async function detectCmp(
  page: Page,
  custom?: CustomCmpConfig,
  extraPresets: readonly CmpPreset[] = []
): Promise<CmpPreset | null> {
  const customPreset = buildCustomPreset(custom);
  const allPresets: CmpPreset[] = [
    ...(customPreset ? [customPreset] : []),
    ...BASE_CMP_PRESETS,
    ...extraPresets
  ];

  const ordered =
    custom?.preset && custom.preset !== 'custom'
      ? [
          ...allPresets.filter((p) => p.id === custom.preset),
          ...allPresets.filter((p) => p.id !== custom.preset)
        ]
      : allPresets;

  for (const preset of ordered) {
    const found = await locateAcrossDocumentAndFrames(
      page,
      preset.detectSelectors,
      preset.iframeSelectors ?? [],
      preset.shadowHostSelectors ?? [],
      800
    );
    if (found) {
      return preset;
    }
  }

  return null;
}

export async function performCmpAction(
  page: Page,
  action: 'accept' | 'reject',
  preset: CmpPreset | null,
  custom?: CustomCmpConfig
): Promise<{ ok: boolean; usedPreset?: string }> {
  if (!preset) return { ok: false };

  const iframeSelectors = [
    ...(custom?.iframeSelector ? [custom.iframeSelector] : []),
    ...(preset.iframeSelectors ?? [])
  ];
  const shadowHosts = [
    ...(custom?.shadowHostSelector ? [custom.shadowHostSelector] : []),
    ...(preset.shadowHostSelectors ?? [])
  ];

  if (action === 'accept') {
    const selectors = [
      ...(custom?.acceptSelector ? [custom.acceptSelector] : []),
      ...preset.acceptSelectors
    ];
    const btn = await locateAcrossDocumentAndFrames(page, selectors, iframeSelectors, shadowHosts, 2500);
    if (!btn) return { ok: false, usedPreset: preset.name };
    await btn.click();
    return { ok: true, usedPreset: preset.name };
  }

  // Action === 'reject': Try direct Reject button first
  const directRejectSelectors = [
    ...(custom?.rejectSelector ? [custom.rejectSelector] : []),
    ...(preset.rejectSelectors ?? [])
  ];
  const directBtn = await locateAcrossDocumentAndFrames(
    page,
    directRejectSelectors,
    iframeSelectors,
    shadowHosts,
    1800
  );
  if (directBtn) {
    await directBtn.click();
    return { ok: true, usedPreset: preset.name };
  }

  // Fallback: Two-layer reject flow (Open Preferences -> Reject All / Save Preferences)
  const openPrefsSelectors = [
    ...(custom?.openPreferencesSelector ? [custom.openPreferencesSelector] : []),
    ...(preset.openPreferencesSelectors ?? [])
  ];
  const savePrefsSelectors = [
    ...(custom?.savePreferencesSelector ? [custom.savePreferencesSelector] : []),
    ...(preset.savePreferencesSelectors ?? []),
    ...directRejectSelectors
  ];

  const prefsBtn = await locateAcrossDocumentAndFrames(
    page,
    openPrefsSelectors,
    iframeSelectors,
    shadowHosts,
    1800
  );
  if (!prefsBtn) return { ok: false, usedPreset: preset.name };

  await prefsBtn.click();
  await page.waitForTimeout(250);

  const confirmBtn = await locateAcrossDocumentAndFrames(
    page,
    savePrefsSelectors,
    iframeSelectors,
    shadowHosts,
    2500
  );
  if (!confirmBtn) return { ok: false, usedPreset: preset.name };

  await confirmBtn.click();
  return { ok: true, usedPreset: preset.name };
}
