import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { getDb } from './database.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Gemini Client safely
let ai: GoogleGenAI | null = null;
if (process.env.GEMINI_API_KEY) {
  try {
    ai = new GoogleGenAI({});
    console.log('Gemini API Client initialized successfully.');
  } catch (e: any) {
    console.warn(`Could not initialize GoogleGenAI: ${e.message}. Using mock agent fallbacks.`);
  }
} else {
  console.warn('GEMINI_API_KEY not found in environment. Running agents in mock demonstration mode.');
}

interface Insight {
  agent_type: 'ux_critic' | 'product' | 'code_architect';
  severity: 'info' | 'warning' | 'critical';
  insight_text: string;
  suggested_code?: string;
}

export async function analyzePageState(stateId: string): Promise<Insight[]> {
  const db = await getDb();
  const state = await db.get('SELECT * FROM page_states WHERE id = ?', stateId);
  if (!state) {
    throw new Error(`State ${stateId} not found in database.`);
  }

  // Parse path and read file
  const fullScreenshotPath = path.resolve(__dirname, '..', state.screenshot_path.replace(/^\//, ''));
  let base64Image = '';
  if (fs.existsSync(fullScreenshotPath)) {
    base64Image = fs.readFileSync(fullScreenshotPath).toString('base64');
  }

  const domSummary = state.dom_tree_json;
  const consoleLogs = state.console_logs;
  const networkFailures = state.network_failures;

  const insights: Insight[] = [];

  // Run UX Critic Agent and Product Agent concurrently to cut multimodal latency by ~50%
  const [uxCriticInsight, productInsight] = await Promise.all([
    runUXCritic(base64Image, domSummary, consoleLogs, networkFailures),
    runProductAgent(base64Image, domSummary)
  ]);
  insights.push(...uxCriticInsight, ...productInsight);

  // Concurrently generate Code Architect fixes for all warning/critical insights
  await Promise.all(
    insights
      .filter((ins) => ins.severity === 'critical' || ins.severity === 'warning')
      .map(async (ins) => {
        const codeFix = await runCodeArchitect(base64Image, domSummary, ins.insight_text);
        if (codeFix) {
          ins.suggested_code = codeFix;
        }
      })
  );

  // Save insights to database
  for (const ins of insights) {
    await db.run(
      `INSERT INTO agent_insights (state_id, agent_type, severity, insight_text, suggested_code)
       VALUES (?, ?, ?, ?, ?)`,
      stateId,
      ins.agent_type,
      ins.severity,
      ins.insight_text,
      ins.suggested_code || null
    );
  }

  return insights;
}

async function runUXCritic(base64Img: string, domJson: string, logs: string, networkErrors: string): Promise<Insight[]> {
  if (!ai || !base64Img) {
    // Return mock UX critique
    return [
      {
        agent_type: 'ux_critic',
        severity: 'critical',
        insight_text: 'Detected overlapping text/buttons in the navigation area. The login button element bounding box overlaps with the logo wrapper, causing touch overlap.'
      },
      {
        agent_type: 'ux_critic',
        severity: 'warning',
        insight_text: 'Color contrast ratio on disabled/secondary buttons is below WCAG AA compliance (measured: 2.1:1, required: 4.5:1 for normal text).'
      }
    ];
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        'You are an expert UI/UX Critic Agent. Analyze this webpage screenshot, DOM structure, and browser console/network logs. Identify layout bugs, text cutoffs, accessibility issues, alignment anomalies, or contrast errors. Return your findings as a JSON array of objects with fields: "severity" ("info", "warning", "critical") and "insight_text" (a clear, descriptive summary of the problem). Keep it brief, and only output valid JSON.',
        `DOM Tree Summary: ${domJson}`,
        `Console logs: ${logs}`,
        `Network errors: ${networkErrors}`,
        {
          inlineData: {
            data: base64Img,
            mimeType: 'image/png'
          }
        }
      ]
    });

    const text = response.text || '[]';
    // Clean up potential markdown formatting
    const cleanedJson = text.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanedJson);
    return parsed.map((item: any) => ({
      agent_type: 'ux_critic',
      severity: item.severity || 'warning',
      insight_text: item.insight_text
    }));
  } catch (err: any) {
    console.error('Error running UX Critic model:', err);
    return [{
      agent_type: 'ux_critic',
      severity: 'warning',
      insight_text: `UI/UX Model analysis failed: ${err.message}`
    }];
  }
}

async function runProductAgent(base64Img: string, domJson: string): Promise<Insight[]> {
  if (!ai || !base64Img) {
    return [
      {
        agent_type: 'product',
        severity: 'info',
        insight_text: 'Conversion suggestion: The checkout call-to-action is positioned low on the viewport. Moving it above the fold or adding a sticky bottom panel on mobile could improve conversions by 15-20%.'
      }
    ];
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        'You are a Product Consultant Agent. Analyze this page screenshot and its structural elements. Suggest layout changes, conversion optimization tricks, or valuable new features (e.g. social proof widgets, secondary CTAs). Return your findings as a JSON array of objects with fields: "severity" ("info", "warning") and "insight_text". Output ONLY valid JSON.',
        `DOM Structure: ${domJson}`,
        {
          inlineData: {
            data: base64Img,
            mimeType: 'image/png'
          }
        }
      ]
    });

    const text = response.text || '[]';
    const cleanedJson = text.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanedJson);
    return parsed.map((item: any) => ({
      agent_type: 'product',
      severity: item.severity || 'info',
      insight_text: item.insight_text
    }));
  } catch (err: any) {
    console.error('Error running Product Agent:', err);
    return [{
      agent_type: 'product',
      severity: 'info',
      insight_text: `Product analysis failed: ${err.message}`
    }];
  }
}

async function runCodeArchitect(base64Img: string, domJson: string, issueText: string): Promise<string> {
  if (!ai || !base64Img) {
    return `/* Code suggestion to fix overlap */
.navigation-bar .logo-wrapper {
  margin-right: 1.5rem;
}

.navigation-bar .login-button {
  position: static;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  padding: 0.5rem 1rem;
}`;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        `You are a Code Architect Agent. Write a CSS, HTML, or React code fix for the following issue: "${issueText}". Make sure your code is a precise, drop-in replacement or addition. Return ONLY the code inside a styled code comment block or plain text block without extra markdown descriptions.`,
        `DOM tree tags available: ${domJson}`,
        {
          inlineData: {
            data: base64Img,
            mimeType: 'image/png'
          }
        }
      ]
    });

    return response.text || '// No fix available.';
  } catch (err) {
    console.error('Error running Code Architect:', err);
    return '/* Could not generate automated code fix. */';
  }
}

export async function runChatWithAgent(stateId: string, messages: Array<{ role: string; content: string }>): Promise<string> {
  const db = await getDb();
  const state = await db.get('SELECT * FROM page_states WHERE id = ?', stateId);
  if (!state) {
    return 'Error: Page state not found.';
  }

  if (!ai) {
    return `[Mock Response] I received your question about page ${state.url}. Without a GEMINI_API_KEY, I can analyze the screenshot visually in demo-mode: The current layout has 3 buttons and 2 text inputs. If you want to improve this view, I recommend adjusting the button margins to avoid overlapping text on smaller displays.`;
  }

  try {
    const fullScreenshotPath = path.resolve(__dirname, '..', state.screenshot_path.replace(/^\//, ''));
    let base64Image = '';
    if (fs.existsSync(fullScreenshotPath)) {
      base64Image = fs.readFileSync(fullScreenshotPath).toString('base64');
    }

    const domJson = state.dom_tree_json;
    const consoleLogs = state.console_logs;

    const formattedHistory = messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n');

    const prompt = `You are UI-Scout, a helpful agentic QA testing and product design assistant. A user has run an automated crawl on their app, captured a screenshot, DOM tree, and console logs, and is asking you questions about it. Answer their questions clearly, suggest features, critique spacing, and output code patches where appropriate.
    
Page URL: ${state.url}
DOM elements: ${domJson}
Console issues: ${consoleLogs}

Conversation History:
${formattedHistory}

Assistant response:`;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        prompt,
        {
          inlineData: {
            data: base64Image,
            mimeType: 'image/png'
          }
        }
      ]
    });

    return response.text || "I'm sorry, I couldn't formulate a response.";
  } catch (err: any) {
    return `Error communicating with Gemini: ${err.message}`;
  }
}
