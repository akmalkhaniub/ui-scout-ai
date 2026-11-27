import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { buildAuditReport, generateAuditReport } from './report-generator.ts';

describe('UI Scout AI JSON Audit Report Generator (USA-001)', () => {
  it('serializes DOM state transitions and UI defects with screenshot references to audit_report.json', async () => {
    const report = buildAuditReport(
      { id: 'run-42', url: 'https://app.example.com', status: 'completed' },
      [
        {
          id: 'run-42_step_000_initial',
          run_id: 'run-42',
          url: 'https://app.example.com/',
          screenshot_path: '/screenshots/run-42/screenshot_0.png',
          dom_tree_json: JSON.stringify([{ tag: 'nav' }, { tag: 'button' }]),
          console_logs: JSON.stringify([{ level: 'error', text: 'Unhandled rejection' }]),
          network_failures: JSON.stringify([]),
        },
        {
          id: 'run-42_step_001_click_submit',
          run_id: 'run-42',
          url: 'https://app.example.com/checkout',
          screenshot_path: '/screenshots/run-42/screenshot_1.png',
          dom_tree_json: JSON.stringify([{ tag: 'form' }]),
          console_logs: JSON.stringify([]),
          network_failures: JSON.stringify([{ method: 'POST', url: '/api/pay', status: 502 }]),
        },
      ],
      [
        {
          id: 1,
          state_id: 'run-42_step_000_initial',
          agent_type: 'ux_critic',
          severity: 'critical',
          insight_text: 'Primary CTA overlaps navigation bar on mobile viewport.',
          suggested_code: '.cta-btn { margin-top: 1rem; }',
        },
      ],
      '2026-11-24T16:00:00Z'
    );

    expect(report.runId).toBe('run-42');
    expect(report.summary.totalStates).toBe(2);
    expect(report.summary.totalDefects).toBe(3); // 1 console_error + 1 network_failure + 1 agent_insight
    expect(report.summary.bySeverity.critical).toBe(2);
    expect(report.summary.bySeverity.warning).toBe(1);
    expect(report.stateTransitions[1].screenshotPath).toBe('/screenshots/run-42/screenshot_1.png');

    const consoleDefect = report.defects.find((d) => d.source === 'console_error');
    expect(consoleDefect?.severity).toBe('critical');
    expect(consoleDefect?.description).toContain('Unhandled rejection');

    const insightDefect = report.defects.find((d) => d.source === 'agent_insight');
    expect(insightDefect?.screenshotPath).toBe('/screenshots/run-42/screenshot_0.png');
    expect(insightDefect?.suggestedFix).toContain('.cta-btn');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-scout-report-'));
    try {
      const reportPath = path.join(tmpDir, 'reports', 'audit_report.json');
      const mockDb = {
        async get(sql: string) {
          if (sql.includes('test_runs')) {
            return { id: 'run-42', url: 'https://app.example.com', status: 'completed' };
          }
          return undefined;
        },
        async all(sql: string) {
          if (sql.includes('page_states')) {
            return [
              {
                id: 'run-42_step_000_initial',
                run_id: 'run-42',
                url: 'https://app.example.com/',
                screenshot_path: '/screenshots/run-42/screenshot_0.png',
                dom_tree_json: JSON.stringify([{ tag: 'nav' }, { tag: 'button' }]),
                console_logs: JSON.stringify([]),
                network_failures: JSON.stringify([]),
              },
            ];
          }
          return [
            {
              id: 1,
              state_id: 'run-42_step_000_initial',
              agent_type: 'ux_critic',
              severity: 'critical',
              insight_text: 'Primary CTA overlaps navigation bar.',
              suggested_code: '.cta-btn { margin-top: 1rem; }',
            },
          ];
        },
      };

      const exported = await generateAuditReport('run-42', reportPath, mockDb);
      expect(exported.outputPath).toBe(reportPath);
      const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      expect(parsed.runId).toBe('run-42');
      expect(parsed.defects).toHaveLength(1);
      expect(parsed.defects[0].screenshotPath).toBe('/screenshots/run-42/screenshot_0.png');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
