import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'ci-admin@example.com';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'CiOnlyStrongPassword_2026!';

test('end-to-end CBC workflow through the lab portal UI (synthetic data)', async ({ page }) => {
  const unique = Date.now();
  const email = `e2e-patient-${unique}@example.com`;
  const barcode = `BC-E2E-${unique}`;

  // 1. Login
  await page.goto('/login');
  await page.fill('input[type="email"]', ADMIN_EMAIL);
  await page.fill('input[type="password"]', ADMIN_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/dashboard|orders|\/$/);

  // 2. Register patient
  await page.goto('/orders');
  await page.getByRole('button', { name: /Register Patient/i }).click();
  await page.getByPlaceholder('First Name').fill('Synthetic');
  await page.getByPlaceholder('Last Name').fill(`Patient${unique}`);
  await page.getByPlaceholder('Email').fill(email);
  await page.locator('input[type="date"]').fill('1994-05-15');
  await page.getByRole('button', { name: /^Register$/i }).click();
  await expect(page.getByText(/Patient registered/i)).toBeVisible();

  // 3. Create CBC order
  await page.getByRole('button', { name: /Create Order/i }).click();
  await page.locator('select').nth(1).selectOption({ value: 'CBC' });
  await page.getByRole('button', { name: /^Create Order$/i }).last().click();
  await expect(page.getByText(/Lab order created/i)).toBeVisible();

  // 4. Collect sample
  const row = page.locator('tr', { hasText: `Patient${unique}` }).first();
  await row.getByRole('button', { name: /Collect/i }).click();
  await page.getByPlaceholder(/Unique sample barcode/i).fill(barcode);
  await page.getByRole('button', { name: /Confirm Collection/i }).click();
  await expect(page.getByText(/Sample collected/i)).toBeVisible();

  // 5. Receive sample
  await row.getByRole('button', { name: /Receive/i }).click();
  await expect(page.getByText(/Sample received/i)).toBeVisible();

  // 6. Enter results
  await row.getByRole('button', { name: /Enter Results/i }).click();
  await page.waitForURL(/\/results/);
  const numberInputs = page.locator('input[type="number"]');
  const count = await numberInputs.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await numberInputs.nth(i).fill('13.1');
  }
  await page.getByRole('button', { name: /Save/i }).click();
  await expect(page.getByText(/Results successfully recorded/i)).toBeVisible();

  // 7. Validate, authorize, release PDF, and download
  await page.goto('/orders');
  await row.getByRole('button', { name: /Validate/i }).click();
  await expect(page.getByText(/Results validated/i)).toBeVisible();

  await row.getByRole('button', { name: /Authorize/i }).click();
  await expect(page.getByText(/Results authorized/i)).toBeVisible();

  await row.getByRole('button', { name: /Release PDF/i }).click();
  await expect(page.getByText(/Report released/i)).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    row.getByRole('button', { name: /Download PDF/i }).click(),
  ]);
  const filePath = await download.path();
  const pdfHeader = fs.readFileSync(filePath).subarray(0, 8).toString('utf8');
  expect(pdfHeader).toBe('%PDF-1.4');
});
