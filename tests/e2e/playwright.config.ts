import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 5 * 60 * 1000, // a real test can take >1 minute
  use: {
    baseURL: process.env.SPEEDTEST_URL ?? 'http://localhost:8080',
    headless: true,
  },
  reporter: 'list',
});
