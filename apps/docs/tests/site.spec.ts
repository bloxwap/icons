import { test, expect, type Page } from '@playwright/test';
import usage from '../../../packages/icons/usage.json' with { type: 'json' };

async function expectNoHorizontalOverflow(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function installIsolatedClipboard(page: Page) {
  await page.addInitScript(() => {
    let clipboardText = '';
    const clipboard = {
      writeText: async (text: string) => {
        clipboardText = String(text);
      },
      readText: async () => clipboardText,
    };
    Object.defineProperty(navigator, 'clipboard', {
      value: clipboard,
      configurable: true,
    });
  });
}

test('browse, customize, copy, and download the catalog', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await installIsolatedClipboard(page);
  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('One library.Every interface.');
  await expect(page.locator('.icon-tile')).toHaveCount(60);
  while (await page.getByRole('button', { name: /^Show more icons/ }).count()) {
    const previousCount = await page.locator('.icon-tile').count();
    await page.getByRole('button', { name: /^Show more icons/ }).click();
    await expect(page.locator('.icon-tile').nth(previousCount)).toBeFocused();
  }
  await expect(page.locator('.icon-tile')).toHaveCount(usage.icons.length);
  await expect(page.getByRole('button', { name: 'Select scan-line', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Finance', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Select wallet', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select archive', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'All icons', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Search icons' });
  await search.fill('wallet');
  await expect(page.locator('.icon-tile')).toHaveCount(1);
  await page.getByRole('button', { name: 'Select wallet', exact: true }).click();
  await page.getByRole('slider', { name: 'Icon size' }).fill('32');
  await page.getByRole('slider', { name: 'Stroke width' }).fill('1.5');
  await page.getByRole('button', { name: 'Green icons' }).click();
  await expect(page.locator('.icon-tile svg')).toHaveAttribute('width', '32');
  await expect(page.locator('.icon-code')).toContainText('size={32}');
  await expect(page.locator('.icon-code')).toContainText('strokeWidth={1.5}');
  await page.getByRole('button', { name: 'React Native', exact: true }).click();
  await expect(page.locator('.icon-code')).toContainText('@bloxwap/icons/native/wallet');
  await page.locator('.icon-inspector').getByRole('button', { name: 'Copy code', exact: true }).click();
  await expect(page.locator('.icon-inspector .copy-status')).toHaveText('Copied');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('@bloxwap/icons/native/wallet');
  await page.getByRole('button', { name: 'SVG', exact: true }).click();
  await expect(page.locator('.icon-code')).toContainText('stroke="#00ff3f"');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download SVG' }).click()]);
  expect(download.suggestedFilename()).toBe('wallet.svg');
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(chunk);
  const svg = Buffer.concat(chunks).toString();
  expect(svg).toContain('width="32"');
  expect(svg).toContain('stroke-width="1.5"');
  await search.fill('no-such-icon');
  await expect(page.getByRole('heading', { name: 'No icons found' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(search).toBeFocused();
  await search.fill('AlertTriangle');
  await expect(page.getByRole('button', { name: 'Select triangle-alert' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('documentation and static search work under the Pages prefix', async ({ page }) => {
  const failed: string[] = [];
  page.on('response', response => { if (response.status() >= 400 && response.url().startsWith('http://127.0.0.1')) failed.push(response.url()); });
  await page.goto('./');
  await page.getByRole('link', { name: 'Start building' }).click();
  await expect(page.getByRole('heading', { name: 'Getting started', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/docs\/getting-started\//);
  await page.locator('button[data-search-full]').click();
  const dialog = page.getByRole('dialog');
  const searchInput = dialog.getByRole('combobox');
  await expect(searchInput).toBeFocused();
  await expect(dialog.locator('.search-header')).toHaveCSS('box-shadow', /0px -2px 0px(?: 0px)? inset/);
  await searchInput.fill('Expo');
  await expect(dialog.getByRole('option').filter({ hasText: /^Documentation\s*React Native$/ })).toBeVisible();
  await dialog.getByRole('option').filter({ hasText: /^Documentation\s*React Native$/ }).click();
  await expect(page).toHaveURL(/\/docs\/react-native\//);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'React Native', exact: true })).toBeVisible();
  expect(failed).toEqual([]);
  const missing = await page.goto('./missing-page/');
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This icon is off the grid.' })).toBeVisible();
});

test('mobile layout, touch selection, and keyboard controls', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('mobile.png') });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.getByRole('searchbox', { name: 'Search icons' }).fill('check');
  const tile = page.getByRole('button', { name: 'Select check', exact: true });
  await tile.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.icon-inspector h3')).toHaveText('Check');
  await expect(page.locator('.icon-inspector')).toBeInViewport();
  await expect(page.locator('.icon-inspector')).toBeFocused();
  await page.getByRole('button', { name: 'Back to icons' }).click();
  await expect(tile).toBeInViewport();
  await expect(tile).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('mobile-gallery.png') });
  await page.goto('./docs/react/');
  await expect(page.getByRole('heading', { name: 'React', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('mobile-docs.png'), fullPage: true });
});

test('desktop visual capture and clipboard failure feedback', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('desktop.png'), fullPage: true });
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(new Error('Denied')) });
    document.execCommand = () => false;
  });
  await page.locator('.icon-inspector').getByRole('button', { name: 'Copy code', exact: true }).click();
  await expect(page.locator('.icon-inspector .copy-status')).toContainText('Select the code to copy it manually');
  const copyExample = page.getByRole('button', { name: 'Copy example code' });
  await copyExample.click();
  await expect(copyExample).toBeFocused();
  await expect(copyExample).toHaveAttribute('data-state', 'failed');
  await page.goto('./docs/getting-started/');
  await expect(page.getByRole('heading', { name: 'Getting started', exact: true })).toBeVisible();
  await expect(page.locator('.page-nav > a')).toHaveCount(2);
  await expect(page.locator('.page-nav > a').first()).toHaveCSS('border-top-width', '0px');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('desktop-docs.png'), fullPage: true });
});

test('Bloxwap and Pro chart collections match audited usage and preserve chart geometry', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: /^Bloxwap \d/ }).click();
  await expect(page.locator('.result-count')).toHaveText(`${usage.icons.filter(icon => icon.collections.includes('bloxwap')).length} icons`);
  await expect(page.getByRole('button', { name: 'Select pro-fib', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Pro chart \d/ }).click();
  await expect(page.locator('.result-count')).toHaveText(`${usage.icons.filter(icon => icon.collections.includes('pro-chart')).length} icons`);
  await page.getByRole('searchbox', { name: 'Search icons' }).fill('pro-fib');
  await page.getByRole('button', { name: 'Select pro-fib', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Stroke width' })).toHaveValue('1.5');
  await expect(page.locator('.icon-inspector svg')).toHaveAttribute('stroke-width', '1.5');
  await expect(page.locator('.icon-code')).toContainText("@bloxwap/icons/react/pro-fib");
  await expect(page.getByRole('link', { name: 'Pro chart artwork' })).toHaveAttribute('href', /bloxwap\/chart\/blob\/.*\/fib.svg$/);
  await page.getByRole('button', { name: 'SVG', exact: true }).click();
  await expect(page.locator('.icon-code')).toContainText('stroke-width="1.5"');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test('shared controls use Bloxwap fonts, accessible targets, and current install commands', async ({ page }) => {
  await installIsolatedClipboard(page);
  await page.goto('./');
  await expect(page.getByRole('img', { name: 'A selection from the Bloxwap icon collection' })).toBeVisible();
  const action = page.getByRole('link', { name: 'Explore the icons' });
  expect(await action.evaluate(element => getComputedStyle(element).fontFamily)).toMatch(/Bloxwap/);
  expect(await page.locator('.install-command').evaluate(element => getComputedStyle(element).fontFamily)).toMatch(/Bloxwap/);
  for (const selector of [
    '.hero-actions .hig-button',
    '.package-install [role="tab"]',
    '.install-command .copy-btn',
    '.code-toolbar .copy-btn',
    'button[data-search-full]',
    '.collection-filters button',
    '.category-filters button',
    '.format-tabs button',
    '.color-controls button',
    '.icon-source',
    '.download-link',
    '.footer-col a',
  ]) {
    const targets = await page.locator(selector).evaluateAll(elements => elements.map(element => parseFloat(getComputedStyle(element).minHeight)));
    expect(targets.length, selector).toBeGreaterThan(0);
    expect(Math.min(...targets), selector).toBeGreaterThanOrEqual(44);
  }
  const footerWidths = await page.locator('.footer-col a, .footer-base a').evaluateAll(elements => elements.map(element => parseFloat(getComputedStyle(element).minWidth)));
  expect(Math.min(...footerWidths)).toBeGreaterThanOrEqual(44);
  const bun = page.getByRole('tab', { name: 'bun', exact: true });
  const npm = page.getByRole('tab', { name: 'npm', exact: true });
  await bun.focus();
  await page.keyboard.press('ArrowRight');
  await expect(npm).toHaveAttribute('aria-selected', 'true');
  const copyInstall = page.getByRole('button', { name: 'Copy install command' });
  await copyInstall.click();
  await expect(copyInstall).toHaveAttribute('data-state', 'ok');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('npm install @bloxwap/icons');
  await page.getByRole('tab', { name: 'pnpm', exact: true }).click();
  await expect(copyInstall).toHaveAttribute('data-state', 'idle');
  const copyExample = page.getByRole('button', { name: 'Copy example code' });
  await copyExample.click();
  await expect(copyExample).toHaveAttribute('data-state', 'ok');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("import { Wallet } from '@bloxwap/icons/react/wallet'");
});

test('coarse pointers receive 48px targets', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, isMobile: true, reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto('./');
    for (const selector of [
      '.hero-actions .hig-button',
      '.package-install [role="tab"]',
      '.install-command .copy-btn',
      '.collection-filters button',
      '.category-filters button',
      '.format-tabs button',
      '.color-controls button',
      '.icon-source',
      '.download-link',
      '.footer-col a',
    ]) {
      const targets = await page.locator(selector).evaluateAll(elements => elements.map(element => parseFloat(getComputedStyle(element).minHeight)));
      expect(targets.length, selector).toBeGreaterThan(0);
      expect(Math.min(...targets), selector).toBeGreaterThanOrEqual(48);
    }
    const footerWidths = await page.locator('.footer-col a, .footer-base a').evaluateAll(elements => elements.map(element => parseFloat(getComputedStyle(element).minWidth)));
    expect(Math.min(...footerWidths)).toBeGreaterThanOrEqual(48);
  } finally {
    await context.close();
  }
});

test('short viewports and display preferences preserve access and selected states', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./');
  await expect(page.locator('.icon-inspector')).toHaveCSS('position', 'static');
  const selectedControls = page.locator('.icon-browser button[aria-pressed="true"], .package-install button[aria-selected="true"]');
  await page.emulateMedia({ contrast: 'more' });
  for (const control of await selectedControls.all()) {
    await expect(control).toHaveCSS('outline-width', '2px');
    await expect(control).toHaveCSS('outline-style', 'solid');
  }
  await page.emulateMedia({ contrast: 'no-preference', forcedColors: 'active' });
  for (const control of await selectedControls.all()) {
    await expect(control).toHaveCSS('outline-width', '2px');
    await expect(control).toHaveCSS('outline-style', 'solid');
  }
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });
    const nav = page.locator('#nd-nav > .backdrop-blur-lg');
    const bodyBackground = await page.locator('body').evaluate(element => getComputedStyle(element).backgroundColor);
    await expect(nav).toHaveCSS('backdrop-filter', 'none');
    await expect(nav).toHaveCSS('background-color', bodyBackground);
    await page.locator('button[data-search-full]').click();
    const overlay = page.locator('.bg-fd-overlay');
    await expect(overlay).toHaveCSS('backdrop-filter', 'none');
    await expect(overlay).toHaveCSS('background-color', bodyBackground);
  } finally {
    await session.detach();
  }
});

test('320px layouts and 200% text reflow without horizontal page scrolling', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('mobile-320.png'), fullPage: true });
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('mobile-320-large-text.png'), fullPage: true });
  await page.goto('./docs/react/');
  await expect(page.getByRole('heading', { name: 'React', exact: true })).toBeVisible();
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expectNoHorizontalOverflow(page);
});
