import { expect, test } from '@playwright/test';

const DEMO_EMAIL = 'demo@legalresearch.local';
const DEMO_PASSWORD = 'Demo@12345';

async function signIn(page: import('@playwright/test').Page) {
  await page.goto('/auth/login');
  await page.getByLabel('Email').fill(DEMO_EMAIL);
  await page.getByLabel('Password').fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /^Sign in/ }).click();
  await page.waitForURL('http://127.0.0.1:5173/', { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('signs in and browses the judgment library', async ({ page }) => {
  await signIn(page);

  await page.getByRole('link', { name: 'All Judgments' }).click();
  await expect(page).toHaveURL(/\/judgments$/);
  const judgment = page.getByText('Aarav Mehta v. State of Maharashtra').first();
  await expect(judgment).toBeVisible();

  await judgment.click();
  await expect(page).toHaveURL(/\/judgments\/[0-9a-f-]{36}/);
  await expect(page.getByRole('heading', { name: 'Aarav Mehta v. State of Maharashtra' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Judgment PDF' })).toBeVisible();
});

test('runs a hybrid search and opens the cited PDF page', async ({ page }) => {
  await signIn(page);

  await page.goto('/search');
  await page.getByLabel('Legal search query').fill('anticipatory bail financial fraud');
  await page.getByRole('button', { name: 'Search', exact: true }).click();

  await expect(page.getByText(/matching passages?/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Aarav Mehta v. State of Maharashtra').first()).toBeVisible();

  const openPage = page.getByRole('button', { name: /^Open page \d+/ }).first();
  await expect(openPage).toBeVisible();
  await openPage.click();
  await expect(page).toHaveURL(/\/judgments\/[0-9a-f-]{36}\?/);
  await expect(page.getByRole('tab', { name: 'Judgment PDF' })).toBeVisible();
});
