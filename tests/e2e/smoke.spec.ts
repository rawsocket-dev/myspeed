import { test, expect } from '@playwright/test';

test('runs a speed test and records history', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'speedtest' })).toBeVisible();

  // Click Start.
  await page.getByRole('button', { name: /start test/i }).click();

  // Wait for the run to finish — the button label changes back.
  await expect(page.getByRole('button', { name: /run again/i })).toBeVisible({
    timeout: 4 * 60 * 1000,
  });

  // Share link appears.
  await expect(page.getByText(/share:/i)).toBeVisible();

  // Exactly one history row should appear: header + 1 data row.
  // Previously we saw multi-post over loopback; the inFlightRef guard in
  // Home.tsx and the `done` flag in lib/speedtest.ts now make onStart
  // and onFinish strictly one-shot per click.
  const historyRows = page.locator('table tr');
  await expect(historyRows).toHaveCount(2);
});
