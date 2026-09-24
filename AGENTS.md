# AGENTS.md — Autonomous Agent Operating Contract

## 🎯 Repository Purpose & Architecture
`ui-scout-ai` is an autonomous UI/UX visual and interaction crawler that captures DOM state transitions and flags regressions using Gemini Vision and Playwright.

### Tech Stack
- **Language**: TypeScript / Node.js
- **Frameworks**: Express, Playwright, Socket.IO, Gemini Vision

---

## ⚡ Autonomous Execution Protocol
1. Pull task from `TASKS.json`.
2. Run verification: `npm run typecheck` or `npm test`.
3. Commit with: `feat(task-id): description`.
