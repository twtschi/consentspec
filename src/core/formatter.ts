import type { AuditResult } from './types.js';

export function formatTextReport(result: AuditResult): string {
  const lines: string[] = [];
  const status = result.passed ? 'PASS' : 'FAIL';
  lines.push(`ConsentSpec Audit [${status}] — ${result.url}`);
  lines.push(
    `CMP: ${result.summary.cmpDetected ?? 'None detected'} | Errors: ${result.summary.errors} | Warnings: ${result.summary.warnings}`
  );
  lines.push(
    `GCD Wire States: pre=${result.summary.preConsentGcd ?? 'n/a'} | reject=${result.summary.afterRejectGcd ?? 'n/a'} | accept=${result.summary.afterAcceptGcd ?? 'n/a'}`
  );

  if (result.findings.length === 0) {
    lines.push('All Consent Mode v2 and tracking contract checks passed.');
  } else {
    lines.push('');
    lines.push('Findings:');
    for (const f of result.findings) {
      lines.push(`  [${f.severity.toUpperCase()}] (${f.phase}) ${f.ruleId}: ${f.message}`);
    }
  }

  return lines.join('\n');
}

export function formatJsonReport(result: AuditResult): string {
  return JSON.stringify(result, null, 2);
}
