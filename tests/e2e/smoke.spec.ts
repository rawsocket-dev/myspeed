import { test, expect } from '@playwright/test';

test('runs a speed test and records history', async ({ page }) => {
  // Diagnostics: surface every POST to /api/results so failures show
  // exactly how many calls happened and from where.
  const posts: { url: string; body: string | null }[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/api/results')) {
      posts.push({ url: req.url(), body: req.postData() });
      console.log('PLAYWRIGHT: POST /api/results body=', req.postData());
    }
  });
  page.on('console', (msg) => {
    console.log('PAGE LOG:', msg.type(), msg.text());
  });
  page.on('pageerror', (err) => {
    console.log('PAGE ERROR:', err.message);
  });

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

  // Wait briefly for any trailing async work, then capture the actual count.
  await page.waitForTimeout(1500);
  const dataRowCount = await page.locator('table tbody tr').count();
  console.log('PLAYWRIGHT: data rows after run =', dataRowCount);
  console.log('PLAYWRIGHT: total POST /api/results count =', posts.length);

  // Pull the API directly to see what the server actually returns.
  const apiResp = await page.request.get('/api/results');
  const apiJson = await apiResp.json();
  console.log('PLAYWRIGHT: GET /api/results returned',
    Array.isArray(apiJson.results) ? apiJson.results.length : 'non-array',
    'public_ids:', apiJson.results?.map((r: any) => r.public_id));

  // Capture the actual rendered public_ids in the table.
  const tableIds = await page.locator('table tbody tr').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-pid') ?? el.textContent?.slice(0, 60))
  );
  console.log('PLAYWRIGHT: rendered table ids/excerpts:', tableIds);

  // Exactly one history row should appear: header + 1 data row.
  const historyRows = page.locator('table tr');
  await expect(historyRows).toHaveCount(2);
});
