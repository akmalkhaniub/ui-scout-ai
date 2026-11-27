import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface TestRunRow {
  id: string;
  url: string;
  created_at?: string;
  status?: string;
}

export interface PageStateRow {
  id: string;
  run_id?: string;
  url: string;
  screenshot_path?: string | null;
  dom_tree_json?: string | null;
  accessibility_report_json?: string | null;
  console_logs?: string | null;
  network_failures?: string | null;
}

export interface AgentInsightRow {
  id?: number;
  state_id: string;
  agent_type: 'ux_critic' | 'product' | 'code_architect' | string;
  severity: 'info' | 'warning' | 'critical' | string;
  insight_text: string;
  suggested_code?: string | null;
}

export interface StateTransitionEntry {
  stepIndex: number;
  stateId: string;
  url: string;
  screenshotPath: string | null;
  domElementCount: number;
  consoleLogCount: number;
  networkFailureCount: number;
}

export interface DiscoveredDefect {
  defectId: string;
  stateId: string;
  url: string;
  screenshotPath: string | null;
  source: 'agent_insight' | 'console_error' | 'network_failure';
  agentType: string;
  severity: 'info' | 'warning' | 'critical' | string;
  description: string;
  suggestedFix: string | null;
}

export interface AuditReport {
  runId: string;
  targetUrl: string;
  status: string;
  generatedAt: string;
  summary: {
    totalStates: number;
    totalDefects: number;
    bySeverity: {
      critical: number;
      warning: number;
      info: number;
    };
    consoleErrorCount: number;
    networkFailureCount: number;
  };
  stateTransitions: StateTransitionEntry[];
  defects: DiscoveredDefect[];
}

function safeParseArray(raw: string | null | undefined): any[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function buildAuditReport(
  run: TestRunRow,
  states: PageStateRow[],
  insights: AgentInsightRow[],
  generatedAt: string = new Date().toISOString()
): AuditReport {
  const stateById = new Map<string, PageStateRow>();
  const stateTransitions: StateTransitionEntry[] = [];
  const defects: DiscoveredDefect[] = [];
  let consoleErrorCount = 0;
  let networkFailureCount = 0;

  states.forEach((state, idx) => {
    stateById.set(state.id, state);
    const domNodes = safeParseArray(state.dom_tree_json);
    const consoleLogs = safeParseArray(state.console_logs);
    const networkFailures = safeParseArray(state.network_failures);

    consoleErrorCount += consoleLogs.length;
    networkFailureCount += networkFailures.length;

    stateTransitions.push({
      stepIndex: idx,
      stateId: state.id,
      url: state.url,
      screenshotPath: state.screenshot_path ?? null,
      domElementCount: domNodes.length,
      consoleLogCount: consoleLogs.length,
      networkFailureCount: networkFailures.length,
    });

    for (const logItem of consoleLogs) {
      const level = typeof logItem === 'object' && logItem !== null ? String(logItem.level || '').toLowerCase() : '';
      const text =
        typeof logItem === 'string'
          ? logItem
          : String(logItem?.text || logItem?.message || JSON.stringify(logItem));
      const isError = level === 'error' || text.includes('[Console ERROR]') || text.includes('[JS Exception]');
      defects.push({
        defectId: `console-${state.id}-${defects.length + 1}`,
        stateId: state.id,
        url: state.url,
        screenshotPath: state.screenshot_path ?? null,
        source: 'console_error',
        agentType: 'console_monitor',
        severity: isError ? 'critical' : 'warning',
        description: text,
        suggestedFix: null,
      });
    }

    for (const errItem of networkFailures) {
      defects.push({
        defectId: `net-${state.id}-${defects.length + 1}`,
        stateId: state.id,
        url: state.url,
        screenshotPath: state.screenshot_path ?? null,
        source: 'network_failure',
        agentType: 'network_monitor',
        severity: 'warning',
        description:
          typeof errItem === 'string'
            ? errItem
            : `Network failure: ${errItem?.method || 'GET'} ${errItem?.url || ''} (${errItem?.status || errItem?.failure || 'error'})`.trim(),
        suggestedFix: null,
      });
    }
  });

  insights.forEach((ins, idx) => {
    const parentState = stateById.get(ins.state_id);
    defects.push({
      defectId: `insight-${ins.id ?? idx + 1}`,
      stateId: ins.state_id,
      url: parentState?.url ?? run.url,
      screenshotPath: parentState?.screenshot_path ?? null,
      source: 'agent_insight',
      agentType: ins.agent_type,
      severity: ins.severity,
      description: ins.insight_text,
      suggestedFix: ins.suggested_code ?? null,
    });
  });

  const bySeverity = { critical: 0, warning: 0, info: 0 };
  for (const defect of defects) {
    if (defect.severity === 'critical') bySeverity.critical++;
    else if (defect.severity === 'warning') bySeverity.warning++;
    else bySeverity.info++;
  }

  return {
    runId: run.id,
    targetUrl: run.url,
    status: run.status ?? 'completed',
    generatedAt,
    summary: {
      totalStates: stateTransitions.length,
      totalDefects: defects.length,
      bySeverity,
      consoleErrorCount,
      networkFailureCount,
    },
    stateTransitions,
    defects,
  };
}

export interface ReportDbClient {
  get(sql: string, ...params: any[]): Promise<any>;
  all(sql: string, ...params: any[]): Promise<any[]>;
}

export async function generateAuditReport(
  runId: string,
  outputPath: string = path.resolve(__dirname, '..', 'reports', 'audit_report.json'),
  dbOverride?: ReportDbClient
): Promise<{ report: AuditReport; outputPath: string }> {
  const db: ReportDbClient = dbOverride ?? (await (await import('./database.ts')).getDb());
  const run = (await db.get('SELECT * FROM test_runs WHERE id = ?', runId)) as TestRunRow | undefined;
  if (!run) {
    throw new Error(`Run ${runId} not found.`);
  }

  const states = (await db.all(
    'SELECT * FROM page_states WHERE run_id = ? ORDER BY rowid ASC',
    runId
  )) as PageStateRow[];

  const stateIds = states.map((s) => s.id);
  let insights: AgentInsightRow[] = [];
  if (stateIds.length > 0) {
    const placeholders = stateIds.map(() => '?').join(', ');
    insights = (await db.all(
      `SELECT * FROM agent_insights WHERE state_id IN (${placeholders}) ORDER BY id ASC`,
      ...stateIds
    )) as AgentInsightRow[];
  }

  const report = buildAuditReport(run, states, insights);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2), 'utf8');

  return { report, outputPath };
}
