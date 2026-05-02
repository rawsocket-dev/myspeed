import { test, expect } from '@playwright/test';

test('runs a speed test and records history', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'speedtest' })).toBeVisible();

  await page.getByRole('button', { name: /start test/i }).click();

  // Wait for the run to finish — the button label changes back.
  await expect(page.getByRole('button', { name: /run again/i })).toBeVisible({
    timeout: 4 * 60 * 1000,
  });

  // Share link appears.
  await expect(page.getByText(/share:/i)).toBeVisible();

  // Exactly one history row should appear: header + 1 data row.
  // The selector is scoped to the History table specifically because
  // uPlot's chart legend also renders as an HTML <table>.
  const historyRows = page.locator('[data-testid="history-table"] tr');
  await expect(historyRows).toHaveCount(2);
});
