import { readFileSync } from 'node:fs';
import YAML from 'yaml';
import type { AuditConfig } from './types.js';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadAuditConfig(filePath: string): AuditConfig {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (err) {
    throw new ConfigError(`Unable to read config file "${filePath}": ${(err as Error).message}`);
  }

  let parsed: unknown;
  try {
    parsed = filePath.endsWith('.json') ? JSON.parse(raw) : YAML.parse(raw);
  } catch (err) {
    throw new ConfigError(`Invalid config syntax in "${filePath}": ${(err as Error).message}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConfigError(`Config in "${filePath}" must be a YAML/JSON object.`);
  }

  const cfg = parsed as Partial<AuditConfig>;
  if (!cfg.url || typeof cfg.url !== 'string') {
    throw new ConfigError(`Config in "${filePath}" is missing a valid "url" string.`);
  }

  try {
    const u = new URL(cfg.url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new Error('Unsupported scheme');
    }
  } catch {
    throw new ConfigError(`Config "url" must be a valid http/https URL, got "${cfg.url}".`);
  }

  return cfg as AuditConfig;
}
