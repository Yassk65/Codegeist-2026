/**
 * Null-safe numeric formatters for Forge UI Kit components so legacy or partial
 * backend payloads can never throw on `.toLocaleString()`.
 */
export function safeNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function fmtNum(value: unknown, fallback = 0): string {
  return safeNumber(value, fallback).toLocaleString('en-US');
}

export function fmtUsd(value: unknown, fallback = 0): string {
  return `$${safeNumber(value, fallback).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}
