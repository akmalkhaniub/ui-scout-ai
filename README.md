# UI-Scout AI 🎯
> **Visual QA & Product Consultant**

UI-Scout AI is an autonomous, multi-agent QA testing and product consulting platform. It navigates web applications, performs authentication steps, monitors functional bugs and console traces, and leverages Multimodal AI Agents (using Google Gemini 3.8 Flash) to critique visual layouts, suggest conversion rate optimizations, draft CSS/React code fixes, and converse in an interactive design chat.

---

## Key Features

1. **Autonomous Web Scouting (Playwright Core):** Crawls the target application DOM to identify buttons, links, and forms. Performs heuristic auto-login using provided credentials.
2. **Real-time Viewport Streaming:** Visualizes what the crawler is testing via real-time image frame updates over WebSockets.
3. **Visual Highlighting:** Draws a neon focus border around targeted elements before clicking them, giving visual context on the live feed.
4. **Multi-Agent AI Auditing:**
   * 🎨 **UI/UX Critic Agent:** Critiques visual hierarchy, alignment, contrast, spacing, and accessibility errors.
   * 📈 **Product Consultant Agent:** Suggests CTA improvements, usability adjustments, and feature suggestions to boost conversion rates.
   * 💻 **Code Architect Agent:** Synthesizes ready-to-copy styling rules (CSS or React/Tailwind overrides) to resolve layout issues.
5. **Interactive UI Chat Assistant:** Allows developers to click on any captured screenshot state and chat directly with the AI agent regarding specific design adjustments or code modifications.
6. **Detailed Sitemap:** Generates a route node-graph mapping unique pages visited with associated console warnings and network issues.

---

## Tech Stack

* **Frontend:** React (Vite) + Vanilla CSS (Glassmorphism & Glowing Dark Theme) + Socket.io-Client
* **Backend:** Node.js (Express) + Socket.io + SQLite3 + Playwright Chromium
* **AI Model Engine:** Gemini 3.8 Flash / Gemini 3.7 Flash (via official `@google/genai` SDK)

---

## Installation & Setup

### 1. Install Dependencies
Ensure you have Node.js (v18+) installed.

```bash
# In the ui-scout-ai directory
npm install
```

### 2. Install Playwright Web Browser
```bash
npm run playwright:install
```

### 3. Add API Key
Create or update the `.env` file at the root:
```env
GEMINI_API_KEY=your_google_gemini_api_key_here
PORT=5000
```
*Note: If no API key is specified, the application will degrade gracefully and run in **Demonstration Mode** using mock agent responses.*

---

## Running the Application

### Development Mode (Recommended)
You can run the frontend and backend concurrently in development mode.

1. **Start the Express API & WebSocket Server:**
   ```bash
   npm run dev:backend
   ```
   *Runs on port 5000.*

2. **Start the Vite Dev Server:**
   ```bash
   npm run dev:frontend
   ```
   *Runs on port 3000 (proxies API and WebSockets to 5000).*

Open **`http://localhost:3000`** in your browser to start scouting!

---

## Project Structure

```
ui-scout-ai/
  ├── backend/
  │     ├── server.ts              # Express API & socket.io setup
  │     ├── database.ts            # SQLite db tables initialization
  │     ├── crawler.ts             # Playwright automated crawling pipeline
  │     └── agent-orchestrator.ts  # Google Gemini agent prompts & calls
  ├── frontend/
  │     ├── index.html             # Main index template & fonts
  │     ├── vite.config.ts         # Vite configuration with backend proxy
  │     └── src/
  │           ├── main.tsx         # Entry rendering
  │           ├── App.tsx          # Main React Dashboard
  │           └── index.css        # Responsive Glassmorphism Styling System
  ├── .env                         # Local environment configs (git ignored)
  ├── scout.db                     # SQLite database (generated at run)
  └── package.json                 # Project dependencies & build scripts
```
