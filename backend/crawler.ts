import { chromium, Page, ElementHandle } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDb } from './database.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface CrawlerOptions {
  username?: string;
  password?: string;
  customGoals?: string;
  recordVideo?: boolean;
  onProgress: (msg: string) => void;
  onScreenshot: (data: { stateId: string; url: string; base64: string }) => void;
}

export async function runCrawler(runId: string, targetUrl: string, options: CrawlerOptions) {
  const { onProgress, onScreenshot, username, password } = options;
  onProgress(`Launching browser for run ${runId}...`);

  const screenshotsDir = path.resolve(__dirname, '..', 'screenshots', runId);
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  const browser = await chromium.launch({ headless: true });
  const contextOptions: any = {
    viewport: { width: 1280, height: 720 }
  };
  if (options.recordVideo) {
    contextOptions.recordVideo = {
      dir: screenshotsDir,
      size: { width: 1280, height: 720 }
    };
  }
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();

  const consoleLogs: string[] = [];
  const networkFailures: string[] = [];

  // Listen for console logs
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error' || type === 'warning') {
      consoleLogs.push(`[Console ${type.toUpperCase()}] ${text}`);
      onProgress(`Console warning/error: ${text}`);
    }
  });

  // Listen for page errors (JS exceptions)
  page.on('pageerror', (err) => {
    consoleLogs.push(`[JS Exception] ${err.message}`);
    onProgress(`Uncaught JS exception: ${err.message}`);
  });

  // Listen for failed network requests
  page.on('requestfailed', (req) => {
    const failure = req.failure();
    networkFailures.push(`[Network Error] ${req.method()} ${req.url()} - ${failure?.errorText || 'Failed'}`);
    onProgress(`Network request failed: ${req.url()}`);
  });

  try {
    onProgress(`Navigating to ${targetUrl}...`);
    await page.goto(targetUrl, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(2000);

    // 1. Handle Heuristic Auto-Login
    if (username && password) {
      onProgress('Attempting heuristic auto-login...');
      const loggedIn = await attemptAutoLogin(page, username, password, onProgress);
      if (loggedIn) {
        onProgress('Login submitted. Waiting for page settlement...');
        await page.waitForTimeout(3000);
      } else {
        onProgress('No login form detected or login failed. Crawling homepage directly.');
      }
    }

    // 2. Crawl loop
    const visitedUrls = new Set<string>();
    visitedUrls.add(page.url());
    
    // Save initial state
    await captureAndSaveState(page, runId, visitedUrls.size, screenshotsDir, consoleLogs, networkFailures, onProgress, onScreenshot);

    onProgress('Starting interactive UI scouting...');
    let stateCount = 1;
    const maxStates = 8; // Keep it bounded for performance

    // Breadth-first exploration of clickable elements
    while (stateCount < maxStates) {
      // Find all visible, clickable elements on the current view
      const interactives = await getInteractiveElements(page);
      onProgress(`Found ${interactives.length} interactive elements on this view.`);

      if (interactives.length === 0) {
        onProgress('No more interactive elements found. Finishing crawl.');
        break;
      }

      // Choose a button or link to click (let's pick one we haven't clicked, or randomise/prioritise menu items)
      // We will loop through up to 3 interactive elements to test on this page
      const elementsToTry = interactives.slice(0, 3);
      let clickedAny = false;

      for (const element of elementsToTry) {
        if (stateCount >= maxStates) break;

        const elText = (element.text || 'Unnamed element').trim().substring(0, 30);
        const description = `[${element.tag.toUpperCase()}] "${elText}"`;

        onProgress(`Targeting element: ${description}`);

        try {
          // Resolve ElementHandle
          const handle = await page.$(`xpath=${element.xpath}`);
          if (!handle) continue;

          // Highlight the element visually so user sees it in the live stream
          await page.evaluate((xpath) => {
            const result = document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
            const el = result.singleNodeValue as HTMLElement;
            if (el) {
              el.setAttribute('data-prev-outline', el.style.outline || '');
              el.setAttribute('data-prev-boxshadow', el.style.boxShadow || '');
              el.style.outline = '3px solid #00ffcc';
              el.style.boxShadow = '0 0 12px #00ffcc';
              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }, element.xpath);

          // Give user a split second to see the highlight
          await page.waitForTimeout(400);

          // Stream the highlighted state so the user sees what's about to be clicked
          const stateId = `state_${runId}_${Date.now()}_highlight`;
          const base64 = await page.screenshot({ type: 'png' });
          onScreenshot({ stateId, url: page.url(), base64: base64.toString('base64') });

          // Remove outline and click
          await page.evaluate((xpath) => {
            const result = document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
            const el = result.singleNodeValue as HTMLElement;
            if (el) {
              el.style.outline = el.getAttribute('data-prev-outline') || '';
              el.style.boxShadow = el.getAttribute('data-prev-boxshadow') || '';
            }
          }, element.xpath);

          await handle.click({ timeout: 5000 });
          clickedAny = true;
          stateCount++;

          // Wait for load/navigation
          await page.waitForTimeout(2000);

          // Save the post-click state
          const currentUrl = page.url();
          onProgress(`Action successful. New URL: ${currentUrl}`);
          
          await captureAndSaveState(page, runId, stateCount, screenshotsDir, consoleLogs, networkFailures, onProgress, onScreenshot);

          // If we navigated to a new internal page, crawl it. Otherwise go back.
          if (currentUrl !== targetUrl && visitedUrls.has(currentUrl)) {
            onProgress('Already visited this page. Backtracking...');
            await page.goBack();
            await page.waitForTimeout(1500);
          } else {
            visitedUrls.add(currentUrl);
          }

        } catch (clickErr: any) {
          onProgress(`Failed to interact with ${description}: ${clickErr.message}`);
        }
      }

      if (!clickedAny) {
        onProgress('Could not interact with any elements on this page. Stopping crawl.');
        break;
      }
    }

    onProgress('Crawl complete. Updating database status to completed.');
    const db = await getDb();
    await db.run('UPDATE test_runs SET status = ? WHERE id = ?', 'completed', runId);

  } catch (err: any) {
    onProgress(`Critical error during crawl: ${err.message}`);
    const db = await getDb();
    await db.run('UPDATE test_runs SET status = ? WHERE id = ?', 'failed', runId);
  } finally {
    let videoFile: string | null = null;
    try {
      if (options.recordVideo && page.video()) {
        const video = page.video();
        if (video) {
          videoFile = await video.path();
        }
      }
    } catch (e) {
      console.warn('Failed to get video path:', e);
    }

    await context.close();
    await browser.close();

    if (videoFile && fs.existsSync(videoFile)) {
      const destPath = path.join(screenshotsDir, 'walkthrough-raw.webm');
      try {
        fs.copyFileSync(videoFile, destPath);
        onProgress(`Video recording saved raw to: ${destPath}`);
      } catch (err: any) {
        console.error('Failed to copy video file:', err);
      }
    }
    onProgress('Browser context closed. Run completed.');
  }
}

async function attemptAutoLogin(page: Page, user: string, pass: string, log: (m: string) => void): Promise<boolean> {
  try {
    // Look for password fields
    const passInput = await page.$('input[type="password"]');
    if (!passInput) {
      log('No password input field found on the initial page.');
      return false;
    }

    // Find preceding input fields (text, email)
    const usernameInput = await page.$('input[type="text"], input[type="email"], input[name*="user"], input[name*="email"]');
    if (!usernameInput) {
      log('Could not find username/email input near the password field.');
      return false;
    }

    log('Filling login credentials...');
    await usernameInput.fill(user);
    await passInput.fill(pass);

    // Look for submit button
    const submitBtn = await page.$('button[type="submit"], input[type="submit"], button:has-text("Log In"), button:has-text("Sign In"), button:has-text("Submit")');
    if (submitBtn) {
      log('Clicking login submit button...');
      await submitBtn.click();
      return true;
    }

    // Fallback: press Enter on password field
    log('No submit button found. Pressing Enter key...');
    await passInput.press('Enter');
    return true;
  } catch (e: any) {
    log(`Auto-login encounter error: ${e.message}`);
    return false;
  }
}

async function captureAndSaveState(
  page: Page,
  runId: string,
  stateIdx: number,
  screenshotsDir: string,
  consoleLogs: string[],
  networkFailures: string[],
  log: (m: string) => void,
  onScreenshot: (data: { stateId: string; url: string; base64: string }) => void
) {
  const stateId = `state_${runId}_${stateIdx}`;
  const screenshotName = `screenshot_${stateIdx}.png`;
  const screenshotPath = path.join(screenshotsDir, screenshotName);
  const dbPath = `/screenshots/${runId}/${screenshotName}`;

  log(`Capturing state ${stateId}...`);

  // Take screenshot
  const screenshotBuffer = await page.screenshot({ fullPage: false });
  fs.writeFileSync(screenshotPath, screenshotBuffer);
  
  // Stream screenshot over websocket
  onScreenshot({
    stateId,
    url: page.url(),
    base64: screenshotBuffer.toString('base64')
  });

  // Extract DOM tree
  const domTree = await page.evaluate(() => {
    const root = document.body;
    const items: Array<{ tag: string; id: string; classes: string; text: string; role: string }> = [];

    const recurse = (node: Element) => {
      const tag = node.tagName.toLowerCase();
      if (['button', 'a', 'h1', 'h2', 'input', 'select'].includes(tag) || node.getAttribute('role') || node.getAttribute('onclick')) {
        items.push({
          tag,
          id: node.id || '',
          classes: node.className || '',
          text: (node.textContent || '').trim().substring(0, 100),
          role: node.getAttribute('role') || ''
        });
      }
      for (let i = 0; i < node.children.length; i++) {
        recurse(node.children[i]);
      }
    };
    recurse(root);
    return items;
  });

  // Save to database
  const db = await getDb();
  await db.run(
    `INSERT INTO page_states (id, run_id, url, screenshot_path, dom_tree_json, accessibility_report_json, console_logs, network_failures)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    stateId,
    runId,
    page.url(),
    dbPath,
    JSON.stringify(domTree),
    JSON.stringify({ title: await page.title(), url: page.url() }),
    JSON.stringify(consoleLogs),
    JSON.stringify(networkFailures)
  );

  log(`State ${stateId} saved with ${domTree.length} structural elements.`);
}

async function getInteractiveElements(page: Page): Promise<Array<{ tag: string; text: string; xpath: string }>> {
  return page.evaluate(() => {
    const results: Array<{ tag: string; text: string; xpath: string }> = [];
    
    // Find all typical interactive tags
    const els = document.querySelectorAll('button, a, input[type="button"], input[type="submit"], [role="button"], [onclick]');
    
    const getXPath = (el: Element): string => {
      const paths: string[] = [];
      let current: Node | null = el;
      while (current && current.nodeType === Node.ELEMENT_NODE) {
        let index = 0;
        let sibling = current.previousSibling;
        while (sibling) {
          if (sibling.nodeType === Node.DOCUMENT_TYPE_NODE) {
            sibling = sibling.previousSibling;
            continue;
          }
          if (sibling.nodeName === current.nodeName) {
            index++;
          }
          sibling = sibling.previousSibling;
        }
        const tagName = (current as Element).tagName.toLowerCase();
        const pathIndex = (index > 0 ? `[${index + 1}]` : '');
        paths.unshift(`${tagName}${pathIndex}`);
        current = current.parentNode;
      }
      return paths.length ? '/' + paths.join('/') : '';
    };

    els.forEach((el) => {
      // Filter out non-visible and disabled elements
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      
      if (
        rect.width > 0 && 
        rect.height > 0 && 
        style.display !== 'none' && 
        style.visibility !== 'hidden' &&
        !(el as any).disabled
      ) {
        results.push({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent || '').trim().substring(0, 50),
          xpath: getXPath(el)
        });
      }
    });

    return results;
  });
}
