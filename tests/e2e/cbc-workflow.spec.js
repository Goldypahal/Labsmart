import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const TECH_EMAIL = process.env.E2E_TECH_EMAIL || 'e2e-tech@example.com';
const TECH_PASSWORD = process.env.E2E_TECH_PASSWORD || 'E2eTechStrongPassword_2026!';
const SUP_EMAIL = process.env.E2E_SUP_EMAIL || 'e2e-supervisor@example.com';
const SUP_PASSWORD = process.env.E2E_SUP_PASSWORD || 'E2eSupStrongPassword_2026!';

test('CBC workflow with separate LAB_TECHNICIAN and LAB_SUPERVISOR accounts', async ({ page }) => {
  const unique = Date.now();
  const patientLast = `Patient${unique}`;
  const patientEmail = `e2e-patient-${unique}@example.com`;
  const barcode = `BC-E2E-${unique}`;

  // 1. Log in as LAB_TECHNICIAN
  await page.goto('/login');
  await page.fill('input[type="email"]', TECH_EMAIL);
  await page.fill('input[type="password"]', TECH_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/dashboard|orders|\/$/);

  // 2. Register patient
  await page.goto('/orders');
  await page.getByRole('button', { name: /Register Patient/i }).click();
  await page.getByPlaceholder('First Name').fill('Synthetic');
  await page.getByPlaceholder('Last Name').fill(patientLast);
  await page.getByPlaceholder('Email').fill(patientEmail);
  await page.locator('input[type="date"]').fill('1994-05-15');
  await page.getByRole('button', { name: /^Register$/i }).click();
  await expect(page.getByText(/Patient registered/i)).toBeVisible();

  // 3. Create CBC order
  await page.getByRole('button', { name: /Create Order/i }).click();
  await page.locator('select').nth(1).selectOption({ value: 'CBC' });
  await page.getByRole('button', { name: /^Create Order$/i }).last().click();
  await expect(page.getByText(/Lab order created/i)).toBeVisible();

  const row = page.locator('tr', { hasText: patientLast }).first();

  // 4. Collect sample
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
  await expect(numberInputs.first()).toBeVisible();
  const count = await numberInputs.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await numberInputs.nth(i).fill('13.1');
  }
  await page.getByRole('button', { name: /Save/i }).click();
  await expect(page.getByText(/Results successfully recorded/i)).toBeVisible();

  // 7. Validate as technician and assert Authorize/Release are hidden
  await page.goto('/orders');
  await row.getByRole('button', { name: /Validate/i }).click();
  await expect(page.getByText(/Results validated/i)).toBeVisible();
  await expect(row.getByRole('button', { name: /Authorize/i })).toHaveCount(0);
  await expect(row.getByRole('button', { name: /Release PDF/i })).toHaveCount(0);

  // 8. Log out and log in as LAB_SUPERVISOR
  await page.getByRole('button', { name: /Logout/i }).click();
  await page.waitForSelector('input[type="email"]');
  await page.fill('input[type="email"]', SUP_EMAIL);
  await page.fill('input[type="password"]', SUP_PASSWORD);
  await Promise.all([
    page.waitForResponse((res) => res.url().includes('/auth/login') && res.status() === 200),
    page.click('button[type="submit"]'),
  ]);
  await expect(page.locator('input[type="email"]')).toHaveCount(0);

  // 9. Authorize, release PDF, and download
  await page.goto('/orders');
  const supRow = page.locator('tr', { hasText: patientLast }).first();
  await supRow.getByRole('button', { name: /Authorize/i }).click();
  await expect(page.getByText(/Results authorized/i)).toBeVisible();

  await supRow.getByRole('button', { name: /Release PDF/i }).click();
  await expect(page.getByText(/Report released/i)).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    supRow.getByRole('button', { name: /Download PDF/i }).click(),
  ]);
  const filePath = await download.path();
  const pdfHeader = fs.readFileSync(filePath).subarray(0, 8).toString('utf8');
  expect(pdfHeader).toBe('%PDF-1.4');
});
