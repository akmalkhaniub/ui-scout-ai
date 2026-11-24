import { describe, it, expect } from 'vitest';

describe('UI Scout AI State Transitions & AST Scraper', () => {
  it('normalizes target crawl URLs properly', () => {
    function normalizeUrl(input: string): string {
      let url = input.trim();
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        url = 'https://' + url;
      }
      return new URL(url).toString();
    }

    expect(normalizeUrl('example.com')).toBe('https://example.com/');
    expect(normalizeUrl('http://localhost:3000/app')).toBe('http://localhost:3000/app');
    expect(normalizeUrl('https://my-saas.com/login?ref=test')).toBe('https://my-saas.com/login?ref=test');
  });

  it('generates deterministic screenshot state identifiers', () => {
    function generateStateId(runId: string, stepIndex: number, action: string): string {
      const paddedStep = String(stepIndex).padStart(3, '0');
      const normalizedAction = action
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      return `${runId}_step_${paddedStep}_${normalizedAction}`;
    }

    const stateId = generateStateId('run-1234', 1, 'CLICK button#submit');
    expect(stateId).toBe('run-1234_step_001_click_button_submit');
  });

  it('filters sensitive DOM attributes from telemetry logs', () => {
    function sanitizeElementAttributes(attrs: Record<string, string>): Record<string, string> {
      const sanitized = { ...attrs };
      const sensitiveKeys = ['password', 'token', 'secret', 'authorization', 'creditcard'];
      for (const [key, val] of Object.entries(sanitized)) {
        if (sensitiveKeys.some(k => key.toLowerCase().includes(k) || val.toLowerCase().includes(k))) {
          sanitized[key] = '[REDACTED]';
        }
      }
      return sanitized;
    }

    const raw = {
      id: 'login-btn',
      type: 'password',
      'data-token': 'xyz-secret-123',
      name: 'user_pass',
    };
    const clean = sanitizeElementAttributes(raw);
    expect(clean['type']).toBe('[REDACTED]');
    expect(clean['data-token']).toBe('[REDACTED]');
    expect(clean['id']).toBe('login-btn');
  });
});
