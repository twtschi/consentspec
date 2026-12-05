#!/usr/bin/env node
import { ConfigError, loadAuditConfig } from './core/config.js';
import { formatJsonReport, formatTextReport } from './core/formatter.js';
import { runAudit } from './core/runner.js';
import type { AuditConfig } from './core/types.js';

function printHelp(): void {
  console.log(`consentspec — CI contract testing for Google Consent Mode v2, GA4, Meta Pixel, and dataLayer

Usage:
  consentspec check <url> [--format text|json] [--accept <selector>] [--reject <selector>] [--timeout <ms>]
  consentspec check --config <consentspec.yaml> [--format text|json]

Exit codes:
  0  All assertions passed
  1  One or more audit assertions failed
  2  Configuration or CLI usage error`);
}

function parseArgs(argv: string[]): {
  command?: string;
  url?: string;
  configPath?: string;
  format: 'text' | 'json';
  acceptSelector?: string;
  rejectSelector?: string;
  timeoutMs?: number;
  help: boolean;
} {
  const args = argv.slice(2);
  let command: string | undefined;
  let url: string | undefined;
  let configPath: string | undefined;
  let format: 'text' | 'json' = 'text';
  let acceptSelector: string | undefined;
  let rejectSelector: string | undefined;
  let timeoutMs: number | undefined;
  let help = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-h' || a === '--help') {
      help = true;
    } else if (a === '-c' || a === '--config') {
      configPath = args[++i];
    } else if (a === '-f' || a === '--format') {
      const val = args[++i];
      if (val !== 'text' && val !== 'json') {
        throw new ConfigError(`Unsupported --format "${val}". Use "text" or "json".`);
      }
      format = val;
    } else if (a === '--accept') {
      acceptSelector = args[++i];
    } else if (a === '--reject') {
      rejectSelector = args[++i];
    } else if (a === '--timeout') {
      const n = Number(args[++i]);
      if (!Number.isFinite(n) || n <= 0) {
        throw new ConfigError('Invalid --timeout value.');
      }
      timeoutMs = n;
    } else if (!a.startsWith('-')) {
      if (!command) {
        command = a;
      } else if (!url) {
        url = a;
      }
    } else {
      throw new ConfigError(`Unknown option "${a}".`);
    }
  }

  return { command, url, configPath, format, acceptSelector, rejectSelector, timeoutMs, help };
}

async function main(): Promise<void> {
  try {
    const parsed = parseArgs(process.argv);
    if (parsed.help || !parsed.command) {
      printHelp();
      process.exit(parsed.help ? 0 : 2);
    }

    if (parsed.command !== 'check' && parsed.command !== 'run') {
      throw new ConfigError(`Unknown command "${parsed.command}". Expected "check".`);
    }

    let config: AuditConfig;
    if (parsed.configPath) {
      config = loadAuditConfig(parsed.configPath);
    } else if (parsed.url) {
      try {
        const u = new URL(parsed.url);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          throw new Error('Invalid scheme');
        }
      } catch {
        throw new ConfigError(`Invalid URL "${parsed.url}".`);
      }
      config = {
        url: parsed.url,
        timeoutMs: parsed.timeoutMs,
        cmp:
          parsed.acceptSelector || parsed.rejectSelector
            ? { acceptSelector: parsed.acceptSelector, rejectSelector: parsed.rejectSelector }
            : undefined
      };
    } else {
      throw new ConfigError('Provide either a target <url> or --config <consentspec.yaml>.');
    }

    const result = await runAudit(config);
    console.log(parsed.format === 'json' ? formatJsonReport(result) : formatTextReport(result));
    process.exit(result.passed ? 0 : 1);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`Config error: ${err.message}`);
      process.exit(2);
    }
    console.error(`Execution error: ${(err as Error).message}`);
    process.exit(2);
  }
}

void main();
