import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DB_PATH = path.join(__dirname, '..', 'scout.db');

let dbInstance: Database | null = null;

export async function getDb(): Promise<Database> {
  if (dbInstance) return dbInstance;

  dbInstance = await open({
    filename: DB_PATH,
    driver: sqlite3.Database
  });

  // Enable foreign keys
  await dbInstance.run('PRAGMA foreign_keys = ON');

  // Initialize tables
  await dbInstance.exec(`
    CREATE TABLE IF NOT EXISTS test_runs (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      status TEXT CHECK(status IN ('running', 'completed', 'failed'))
    );

    CREATE TABLE IF NOT EXISTS page_states (
      id TEXT PRIMARY KEY,
      run_id TEXT,
      url TEXT NOT NULL,
      screenshot_path TEXT,
      dom_tree_json TEXT,
      accessibility_report_json TEXT,
      console_logs TEXT,
      network_failures TEXT,
      FOREIGN KEY(run_id) REFERENCES test_runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS agent_insights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      state_id TEXT,
      agent_type TEXT CHECK(agent_type IN ('ux_critic', 'product', 'code_architect')),
      severity TEXT CHECK(severity IN ('info', 'warning', 'critical')),
      insight_text TEXT NOT NULL,
      suggested_code TEXT,
      FOREIGN KEY(state_id) REFERENCES page_states(id) ON DELETE CASCADE
    );
  `);

  console.log(`Database initialized successfully at: ${DB_PATH}`);
  return dbInstance;
}
