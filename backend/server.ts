import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getDb } from './database.ts';
import { runCrawler } from './crawler.ts';
import { analyzePageState, runChatWithAgent } from './agent-orchestrator.ts';
import { generateVideoWalkthrough } from './video-generator.ts';
import { generateAuditReport } from './report-generator.ts';
import { generateRunId, isValidIdentifier, validateTargetUrl } from './validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 5000;

app.use(express.json());

// Expose screenshots static directory
const screenshotsDir = path.resolve(__dirname, '..', 'screenshots');
if (!fs.existsSync(screenshotsDir)) {
  fs.mkdirSync(screenshotsDir, { recursive: true });
}
app.use('/screenshots', express.static(screenshotsDir));

// Expose frontend build when in production
const frontendBuildDir = path.resolve(__dirname, '..', 'dist', 'frontend');
if (fs.existsSync(frontendBuildDir)) {
  app.use(express.static(frontendBuildDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/screenshots')) return next();
    res.sendFile(path.join(frontendBuildDir, 'index.html'));
  });
}

// Socket.io Connection
io.on('connection', (socket) => {
  console.log(`Socket client connected: ${socket.id}`);
  
  socket.on('join_run', (runId) => {
    socket.join(runId);
    console.log(`Socket ${socket.id} joined room for run: ${runId}`);
  });

  socket.on('disconnect', () => {
    console.log(`Socket client disconnected: ${socket.id}`);
  });
});

// API Routes

// 1. Get all runs
app.get('/api/runs', async (req, res) => {
  try {
    const db = await getDb();
    const runs = await db.all('SELECT * FROM test_runs ORDER BY created_at DESC');
    res.json(runs);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Start a new run
app.post('/api/runs', async (req, res) => {
  const { url, username, password, goals, generateVideo } = req.body;
  let normalizedUrl: string;
  try {
    normalizedUrl = validateTargetUrl(url);
  } catch (validationErr: any) {
    return res.status(400).json({ error: validationErr.message });
  }

  const runId = generateRunId();
  try {
    const db = await getDb();
    
    // Create database record
    await db.run(
      'INSERT INTO test_runs (id, url, status) VALUES (?, ?, ?)',
      runId,
      normalizedUrl,
      'running'
    );

    // Send immediate response containing run ID
    res.json({ runId, url: normalizedUrl, message: 'Test execution started.' });

    // Run Playwright crawler asynchronously
    setTimeout(async () => {
      try {
        await runCrawler(runId, normalizedUrl, {
          username,
          password,
          customGoals: goals,
          recordVideo: generateVideo,
          onProgress: (msg) => {
            console.log(`[Run ${runId}]: ${msg}`);
            io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: msg });
          },
          onScreenshot: (data) => {
            io.to(runId).emit('state_captured', data);
          }
        });

        // Trigger AI Agent review for all page states captured
        io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: 'Crawl completed. Starting Multi-Agent AI UI/UX analysis...' });
        const states = await db.all('SELECT id FROM page_states WHERE run_id = ?', runId);
        
        for (const state of states) {
          try {
            io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: `Running AI Critic and Code Architect on state: ${state.id}...` });
            await analyzePageState(state.id);
          } catch (agentErr: any) {
            console.error(`Error analyzing state ${state.id}:`, agentErr);
            io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: `AI analysis error on state ${state.id}: ${agentErr.message}` });
          }
        }

        io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: 'All AI agent reviews and recommendations generated successfully.' });

        let reportUrl: string | null = null;
        try {
          await generateAuditReport(runId);
          reportUrl = `/api/runs/${runId}/report`;
          io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: 'JSON defect audit report serialized to reports/audit_report.json.' });
        } catch (reportErr: any) {
          console.error(`Error generating JSON audit report for ${runId}:`, reportErr);
        }

        if (generateVideo) {
          io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: 'Initiating video compilation and voiceover synthesis...' });
          try {
            await generateVideoWalkthrough(runId, (msg) => {
              io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: msg });
            });
          } catch (vidErr: any) {
            io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: `Video synthesis error: ${vidErr.message}` });
          }
        }

        io.to(runId).emit('run_finished', { runId, reportUrl });

      } catch (err: any) {
        console.error(`Error executing run ${runId}:`, err);
        try {
          await db.run('UPDATE test_runs SET status = ? WHERE id = ?', 'failed', runId);
        } catch (dbErr) {
          console.error(`Failed to mark run ${runId} as failed:`, dbErr);
        }
        io.to(runId).emit('log', { timestamp: new Date().toISOString(), message: `Fatal crawl failure: ${err.message}` });
      }
    }, 500);

  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Get single run details (with page states)
app.get('/api/runs/:id', async (req, res) => {
  const { id } = req.params;
  if (!isValidIdentifier(id)) {
    return res.status(400).json({ error: 'Invalid run identifier.' });
  }
  try {
    const db = await getDb();
    const run = await db.get('SELECT * FROM test_runs WHERE id = ?', id);
    if (!run) {
      return res.status(404).json({ error: 'Run not found.' });
    }

    const states = await db.all('SELECT * FROM page_states WHERE run_id = ?', id);
    
    const videoFile = path.join(screenshotsDir, id, 'walkthrough.mp4');
    const hasVideo = fs.existsSync(videoFile);
    
    res.json({ ...run, states, videoUrl: hasVideo ? `/screenshots/${id}/walkthrough.mp4` : null });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 3b. Generate and return structured JSON defect report
app.get('/api/runs/:id/report', async (req, res) => {
  const { id } = req.params;
  if (!isValidIdentifier(id)) {
    return res.status(400).json({ error: 'Invalid run identifier.' });
  }
  try {
    const { report } = await generateAuditReport(id);
    res.json(report);
  } catch (err: any) {
    const status = err.message?.includes('not found') ? 404 : 500;
    res.status(status).json({ error: err.message });
  }
});

// 4. Get insights for a specific page state
app.get('/api/states/:id/insights', async (req, res) => {
  const { id } = req.params;
  if (!isValidIdentifier(id)) {
    return res.status(400).json({ error: 'Invalid state identifier.' });
  }
  try {
    const db = await getDb();
    const insights = await db.all('SELECT * FROM agent_insights WHERE state_id = ?', id);
    res.json(insights);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Submit user questions to the chat assistant
app.post('/api/states/:id/chat', async (req, res) => {
  const { id } = req.params;
  if (!isValidIdentifier(id)) {
    return res.status(400).json({ error: 'Invalid state identifier.' });
  }
  const { messages } = req.body; // array of {role, content}
  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'Messages array is required.' });
  }

  try {
    const response = await runChatWithAgent(id, messages);
    res.json({ response });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

httpServer.listen(PORT, () => {
  console.log(`===================================================`);
  console.log(`  UI-Scout AI Backend Server running on port ${PORT}`);
  console.log(`===================================================`);
});
