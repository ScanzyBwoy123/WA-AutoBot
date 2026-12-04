'use strict';

const fs = require('node:fs');
const puppeteer = require('puppeteer');

async function main() {
  const executablePath =
    process.env.CHROME_BIN ||
    process.env.PUPPETEER_EXECUTABLE_PATH ||
    puppeteer.executablePath();

  if (!executablePath || !fs.existsSync(executablePath)) {
    throw new Error(
      'Chrome/Chromium executable was not found. Check PUPPETEER_CACHE_DIR or CHROME_BIN.'
    );
  }

  console.log('[BrowserCheck] Executable:', executablePath);

  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-first-run'
      ]
    });

    const page = await browser.newPage();
    await page.setContent('<!doctype html><title>WA-AutoBot browser check</title><p>Browser runtime ready</p>');
    const title = await page.title();

    console.log('[BrowserCheck] Chromium launched successfully.');
    console.log('[BrowserCheck] Test page title:', title);
  } finally {
    if (browser) await browser.close();
  }
}

main().catch(error => {
  console.error('[BrowserCheck] Failed:', error.stack || error.message || error);
  process.exitCode = 1;
});
