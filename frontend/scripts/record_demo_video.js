/* eslint-disable @typescript-eslint/no-require-imports */
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const BASE_URL = (process.env.SHOWCASE_URL || 'http://localhost:3001').replace(/\/+$/, '');
const VIDEO_DIR = process.env.DEMO_VIDEO_DIR || path.join(require('node:os').tmpdir(), 'clefatelier_demo_rec');

(async () => {
  fs.mkdirSync(VIDEO_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      locale: 'en-US',
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: VIDEO_DIR, size: { width: 1280, height: 720 } },
    });
    const page = await context.newPage();

    console.log('Recording ClefAtelier Showcase Demo Walkthrough...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(1200);

    // 1. Toggle Light <-> Dark mode cleanly
    await page.locator('#btn-toggle-theme').click();
    await page.waitForTimeout(900);
    await page.locator('#btn-toggle-theme').click();
    await page.waitForTimeout(800);

    // 2. Show 3-language globe menu (EN -> JA -> DE -> EN)
    await page.locator('#btn-language-menu').click();
    await page.waitForTimeout(500);
    await page.locator('#lang-option-ja').click();
    await page.waitForTimeout(800);
    await page.locator('#btn-language-menu').click();
    await page.waitForTimeout(500);
    await page.locator('#lang-option-en').click();
    await page.waitForTimeout(800);

    // 3. Run Synthetic Guitar Etude Demo
    await page.locator('#btn-run-demo').first().click();
    await page.locator('#transcribe-options-modal').waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(1100);
    await page.locator('#btn-modal-start-transcribe').click();
    await page.locator('#upload-status-text[data-job-status="COMPLETED"]').waitFor({ state: 'visible', timeout: 60000 });
    await page.locator('.at-surface-svg').first().waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForTimeout(1500);

    // 4. Play MIDI briefly to showcase synchronized playhead cursor
    await page.waitForFunction(() => {
      const b = document.querySelector('#btn-play-midi');
      return b && !b.disabled;
    }, { timeout: 25000 });
    await page.locator('#btn-play-midi').click();
    await page.waitForTimeout(2600);
    await page.locator('#btn-play-midi').click();
    await page.waitForTimeout(700);

    // 5. Click a rendered note and toggle 2-mode Floating Editor + Live Drop D Re-voice
    const noteTarget = await page.evaluate(() => {
      const api = window.__ALPHATAB_API__;
      const surface = document.querySelector('.at-surface');
      const bl = api?.renderer?.boundsLookup;
      if (!bl || !surface) return null;
      const rect = surface.getBoundingClientRect();
      for (const s of (bl.staffSystems || [])) {
        for (const m of (s.bars || [])) {
          for (const sb of (m.bars || [])) {
            for (const bb of (sb.beats || [])) {
              for (const n of (bb.notes || [])) {
                if (n?.noteHeadBounds?.w > 0) {
                  return {
                    x: rect.left + n.noteHeadBounds.x + n.noteHeadBounds.w * 0.5,
                    y: rect.top + n.noteHeadBounds.y + n.noteHeadBounds.h * 0.5,
                  };
                }
              }
            }
          }
        }
      }
      return null;
    });
    if (noteTarget) {
      await page.mouse.click(noteTarget.x, noteTarget.y);
      await page.waitForTimeout(1100);
      await page.locator('#tab-editor-pitch').click().catch(() => {});
      await page.waitForTimeout(900);
    }

    await page.locator('#btn-toggle-drop-d').click();
    await page.locator('#btn-toggle-drop-d[data-drop-d="on"]').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1200);

    // 6. Switch to Piano Grand Staff Demo briefly
    await page.locator('#btn-compact-options').click();
    await page.locator('#transcribe-options-modal').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#btn-modal-cat-piano').click();
    await page.waitForTimeout(700);
    await page.locator('#btn-modal-start-transcribe').click();
    await page.locator('#badge-piano-grand-staff').waitFor({ state: 'visible', timeout: 60000 });
    await page.waitForTimeout(1800);

    const videoPath = await page.video().path();
    await context.close();
    console.log(`VIDEO_RECORDED_PATH=${videoPath}`);
  } finally {
    await browser.close();
  }
})();
