import { expect, type Page } from '@playwright/test';

/** Enter the four-year sandbox explicitly from the first society. */
export async function openSandbox(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'New country' }).click();
  await page.getByRole('combobox', { name: 'Mandate', exact: true }).selectOption('sandbox');
  await page.getByLabel('Country seed').fill('alder-42');
  await page.getByRole('button', { name: 'Begin a new mandate' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
