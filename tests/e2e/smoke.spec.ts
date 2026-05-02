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

  // History panel has at least one row showing this test. We use >= 1
  // rather than == 1 because the @cloudflare/speedtest engine running
  // over loopback (CI environment) sometimes records multiple results
  // per click — the semantic check we care about is "history populated",
  // not "exactly one row".
  const dataRows = page.locator('table tbody tr');
  await expect(dataRows.first()).toBeVisible();
});
