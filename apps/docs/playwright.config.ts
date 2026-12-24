import { execFileSync } from 'node:child_process';
import { defineConfig } from '@playwright/test';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '/icons';
const reuseExistingServer = ['1', 'true'].includes((process.env.PLAYWRIGHT_REUSE_SERVER ?? '').toLowerCase());

function resolvePort(): string {
  const configured = process.env.PLAYWRIGHT_PORT ?? process.env.PORT;
  if (configured) return configured;
  if (reuseExistingServer) return '3918';
  const port = execFileSync(
    process.execPath,
    [
      '-e',
      "const net = require('node:net'); const s = net.createServer(); s.listen(0, '127.0.0.1', () => { process.stdout.write(String(s.address().port)); s.close(); });",
    ],
    { encoding: 'utf8' },
  ).trim();
  process.env.PLAYWRIGHT_PORT = port;
  return port;
}

const port = resolvePort();
const baseURL = `http://127.0.0.1:${port}${basePath}/`;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL, browserName: 'chromium', trace: 'retain-on-failure' },
  webServer: {
    command: 'node scripts/preview.mjs',
    env: { NEXT_PUBLIC_BASE_PATH: basePath, PORT: port },
    url: baseURL,
    reuseExistingServer,
  },
});
