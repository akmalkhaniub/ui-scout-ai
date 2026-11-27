import crypto from 'crypto';

const VALID_RUN_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

/**
 * Normalizes and validates a target crawl URL, allowing only HTTP(S) protocols.
 */
export function validateTargetUrl(rawInput: string): string {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) {
    throw new Error('Target URL is required.');
  }

  let candidate = trimmed;
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate) && !/^[a-zA-Z0-9.-]+:\d+(\/|$|\?)/.test(candidate);
  if (!hasExplicitScheme) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Invalid target URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}". Only http and https are allowed.`);
  }

  return parsed.toString();
}

/**
 * Guards route parameters used in database queries and filesystem paths against traversal.
 */
export function isValidIdentifier(id: string): boolean {
  return VALID_RUN_ID_RE.test(id) && !id.includes('..');
}

/**
 * Generates a collision-resistant run identifier safe for filesystem paths.
 */
export function generateRunId(): string {
  return `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}
