import { expect, test } from '@playwright/test';

test('asks a scoped question and receives verified citations', async ({ page }) => {
  await page.goto('/auth/login');
  await page.getByLabel('Email').fill('demo@legalresearch.local');
  await page.getByLabel('Password').fill('Demo@12345');
  await page.getByRole('button', { name: /^Sign in/ }).click();
  await page.waitForURL('http://127.0.0.1:5173/', { timeout: 20_000 });

  await page.goto('/assistant/new');
  await page.getByRole('checkbox', { name: 'Select Aarav Mehta v. State of Maharashtra' }).click();
  await page.getByRole('button', { name: 'Start conversation' }).click();
  await page.waitForURL(/\/assistant\/[0-9a-f-]{36}/, { timeout: 20_000 });

  await page.getByLabel('Question').fill('What conditions were imposed while granting bail?');
  await page.getByRole('button', { name: 'Ask' }).click();

  await expect(page.getByText(/Verified sources \(/)).toBeVisible({ timeout: 45_000 });
  const sources = page.getByText(/Verified sources \(/);
  await expect(sources).toBeVisible();
  await expect(page.getByText(/Answer grounded in \d+ verified source/)).toBeVisible();
});
