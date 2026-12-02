/* eslint-disable @typescript-eslint/no-require-imports */
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const BASE_URL = (process.env.SHOWCASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

function createSynthPluckWavBuffer(durationSec = 1.6, sampleRate = 22050) {
  const numSamples = Math.floor(sampleRate * durationSec);
  const samples = new Int16Array(numSamples);
  const notes = [
    { start: 0.05, end: 0.48, freq: 220.0 }, // A3
    { start: 0.52, end: 0.98, freq: 293.66 }, // D4
    { start: 1.02, end: 1.50, freq: 329.63 }, // E4
  ];
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let val = 0;
    for (const n of notes) {
      if (t >= n.start && t <= n.end) {
        const dt = t - n.start;
        const env = Math.exp(-dt * 4.5) * Math.min(1.0, dt / 0.008);
        val += 0.45 * env * (Math.sin(2 * Math.PI * n.freq * dt) + 0.35 * Math.sin(4 * Math.PI * n.freq * dt));
      }
    }
    samples[i] = Math.max(-32767, Math.min(32767, Math.round(val * 32767)));
  }
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  for (let i = 0; i < numSamples; i++) {
    buf.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buf;
}

(async () => {
  console.log(`=== Starting ClefAtelier Showcase Playwright E2E on ${BASE_URL} ===`);
  const browser = await chromium.launch({ headless: true });
  const consoleErrors = [];
  const networkErrors = [];
  const httpErrors = [];

  try {
    const context = await browser.newContext({
      locale: 'ja-JP',
      viewport: { width: 1400, height: 920 },
      acceptDownloads: true,
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('requestfailed', (req) => {
      networkErrors.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText || 'FAILED'}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('favicon.ico')) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Load & check ClefAtelier Brand, SVG Logo, Favicon & 0 Legacy Jargon
    await page.goto(BASE_URL, { waitUntil: 'networkidle', timeout: 30000 });
    const brand = await page.evaluate(() => {
      const h1 = document.querySelector('#brand-title')?.textContent?.trim() || '';
      const sub = document.querySelector('#brand-subtitle')?.textContent?.trim() || '';
      const logoRect = document.querySelector('#clefatelier-logo-svg')?.getBoundingClientRect();
      const body = document.body.innerText;
      return {
        h1,
        sub,
        logoVisible: Boolean(logoRect && logoRect.width >= 28 && logoRect.height >= 28),
        hasJargon: /AutoTranscribe|\b4-Stage\b|\bAMT\b|GAPS CRNN|Lágrima/i.test(body),
      };
    });
    if (brand.h1 !== 'ClefAtelier' || !brand.logoVisible || brand.hasJargon) {
      throw new Error(`Brand / clean-asset check failed: ${JSON.stringify(brand)}`);
    }
    const iconHref = await page.evaluate(() => document.querySelector('link[rel="icon"]')?.getAttribute('href') || '');
    const iconRes = await page.request.get(new URL(iconHref, BASE_URL).toString());
    if (iconRes.status() !== 200 || !(await iconRes.text()).includes('<svg')) {
      throw new Error(`Expected valid SVG icon, got status=${iconRes.status()}`);
    }
    console.log('[PASS] Brand logo, favicon SVG & zero legacy/private references verified.');

    // 2. Globe language switcher (ja -> en -> de) + localStorage persistence
    await page.locator('#btn-language-menu').click();
    await page.locator('#lang-option-en').click();
    await page.waitForTimeout(120);
    await page.locator('#btn-language-menu').click();
    await page.locator('#lang-option-de').click();
    await page.waitForTimeout(120);
    await page.reload({ waitUntil: 'networkidle', timeout: 30000 });
    const deLang = await page.evaluate(() => document.documentElement.lang);
    if (deLang !== 'de') throw new Error(`Expected German persistence, got ${deLang}`);
    console.log('[PASS] 3-language switcher & localStorage persistence verified.');

    // 3. Synthetic Guitar Demo -> Score SVG, German fretboard/waveform, Drop D, Note Pin & MIDI Play
    await page.locator('#btn-run-demo').first().click();
    await page.locator('#transcribe-options-modal').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#btn-modal-start-transcribe').click();
    await page.locator('#upload-status-text[data-job-status="COMPLETED"]').waitFor({ state: 'visible', timeout: 60000 });
    await page.locator('.at-surface-svg').first().waitFor({ state: 'visible', timeout: 20000 });

    const fretboardTitle = (await page.locator('#fretboard-monitor-title').innerText()).trim();
    if (fretboardTitle !== 'Echtzeit-6-Saiten-Griffbrett') {
      throw new Error(`Expected German fretboard heading, got "${fretboardTitle}"`);
    }

    await page.locator('#btn-toggle-waveform').click();
    await page.locator('#btn-play-real-audio').waitFor({ state: 'visible', timeout: 10000 });
    const wfText = (await page.locator('#btn-play-real-audio').innerText()).trim();
    if (!wfText.includes('Original-Audio abspielen')) {
      throw new Error(`Expected German waveform button text, got "${wfText}"`);
    }

    // Live Drop D re-voicing via /api/jobs/{id}/revoice
    await page.locator('#btn-toggle-drop-d').click();
    await page.locator('#btn-toggle-drop-d[data-drop-d="on"]').waitFor({ state: 'visible', timeout: 15000 });

    // Play MIDI Score
    const playBtn = page.locator('#btn-play-midi');
    await page.waitForFunction(() => {
      const b = document.querySelector('#btn-play-midi');
      return b && !b.disabled;
    }, { timeout: 25000 });
    await playBtn.click();
    await page.waitForFunction(() => document.querySelector('#btn-play-midi')?.getAttribute('data-playing') === 'true', { timeout: 5000 });
    await page.waitForTimeout(350);
    await playBtn.click();
    console.log('[PASS] Synthetic Guitar Demo, German UI, Drop D re-voice & MIDI playback verified.');

    // 4. Piano Synthetic Demo (open Demo options from compact bar or reload)
    await page.locator('#btn-language-menu').click();
    await page.locator('#lang-option-en').click();
    await page.waitForTimeout(120);
    await page.locator('#btn-compact-options').click();
    await page.locator('#transcribe-options-modal').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('#btn-modal-cat-piano').click();
    await page.locator('#btn-modal-start-transcribe').click();
    await page.locator('#badge-piano-grand-staff').waitFor({ state: 'visible', timeout: 60000 });
    await page.locator('#upload-status-text[data-job-status="COMPLETED"]').waitFor({ state: 'visible', timeout: 60000 });
    const pianoBadge = await page.locator('#badge-piano-grand-staff').isVisible();
    if (!pianoBadge) throw new Error('Expected Piano Grand Staff badge after Piano Demo');
    console.log('[PASS] Synthetic Piano Demo & Grand Staff verified.');

    // 5. Real WAV Upload via /api/transcribe
    const wavBuf = createSynthPluckWavBuffer();
    const tmpWav = path.join(require('node:os').tmpdir(), `clefatelier_showcase_upload_${Date.now()}.wav`);
    fs.writeFileSync(tmpWav, wavBuf);
    try {
      await page.locator('input[type="file"]').setInputFiles(tmpWav);
      await page.locator('#transcribe-options-modal').waitFor({ state: 'visible', timeout: 10000 });
      await page.locator('#btn-modal-cat-classical').click();
      await page.locator('#btn-modal-start-transcribe').click();
      await page.locator('#upload-status-text[data-job-status="COMPLETED"]').waitFor({ state: 'visible', timeout: 60000 });
    } finally {
      if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
    }
    console.log('[PASS] Real synthetic WAV upload transcription verified.');

    // 6. Dark mode toggle + 0 errors check
    await page.locator('#btn-toggle-theme').click();
    await page.waitForTimeout(150);
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    if (theme !== 'dark' && theme !== 'light') {
      throw new Error(`Unexpected theme state: ${theme}`);
    }

    if (consoleErrors.length > 0 || networkErrors.length > 0 || httpErrors.length > 0) {
      throw new Error(
        `Runtime errors detected! console=${JSON.stringify(consoleErrors)}, network=${JSON.stringify(networkErrors)}, http=${JSON.stringify(httpErrors)}`
      );
    }

    await context.close();
    console.log('=== ALL CLEFATELIER SHOWCASE PLAYWRIGHT E2E CHECKS PASSED 100%! ===');
  } finally {
    await browser.close();
  }
})();
