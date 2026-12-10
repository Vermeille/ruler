import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { deserialize } from '../../src/sim/save';

test.use({ locale: 'fr-CA', viewport: { width: 390, height: 844 } });

async function exportSave(page: Page, save: string, exportButton: string) {
  await page.getByRole('button', { name: save }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: exportButton }).click();
  const file = await (await download).path();
  return deserialize(await readFile(file!, 'utf8'));
}

test('French settings, budget and report preserve the same played country across languages', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.getByRole('heading', { name: 'Le pays des céréales' })).toBeVisible();
  await expect(page.locator('.date strong')).toHaveText('janvier · An 1');

  await page.getByRole('button', { name: 'Nouveau pays', exact: true }).click();
  await page.getByRole('combobox', { name: 'Mandat', exact: true }).selectOption('foundations');
  await page.getByLabel('Graine du pays').fill('alder-42');
  await page.getByRole('button', { name: 'Commencer un nouveau mandat' }).click();
  await page.getByRole('button', { name: 'Budget du conseil', exact: true }).click();
  const budget = page.locator('#police-budget');
  await expect(budget).toHaveValue('0,4');
  await budget.fill('0,605');
  expect(await budget.evaluate(input => (input as HTMLInputElement).validity.valid)).toBe(false);
  await budget.fill('');
  await budget.pressSequentially('0,6');
  await expect(budget).toHaveValue('0,6');
  await page.getByRole('button', { name: 'Examiner le budget' }).click();
  await expect(page.getByRole('dialog').getByRole('listitem')).toContainText(/police.*0,60/i);
  await page.getByRole('button', { name: /^Adopter/ }).click();
  await page.getByRole('button', { name: 'Mois suivant' }).click();
  await expect(page.locator('.date strong')).toHaveText('févr. 2032');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByLabel('Options de la partie', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Farms and markets' })).toBeVisible();
  await expect(page.locator('.date strong')).toHaveText('Feb 2032');
  await page.reload();
  await expect(page.locator('.date strong')).toHaveText('Feb 2032');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  await page.getByLabel('Session options', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
  await page.getByLabel('Options de la partie', { exact: true }).click();
  for (let month = 1; month < 12; month++) {
    await page.getByRole('button', { name: 'Mois suivant' }).click();
  }
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Comptes du conseil' })).toBeVisible();
  await page.getByRole('button', { name: 'Fermer la fenêtre' }).click();
  const saved = await exportSave(page, 'Sauvegarder et charger', 'Exporter la sauvegarde');

  const english = await browser.newPage({ locale: 'en-US' });
  try {
    await english.goto(page.url());
    await english.getByRole('button', { name: 'New country' }).click();
    await english.getByRole('combobox', { name: 'Mandate', exact: true }).selectOption('foundations');
    await english.getByLabel('Country seed').fill('alder-42');
    await english.getByRole('button', { name: 'Begin a new mandate' }).click();
    await english.getByRole('button', { name: 'Council budget', exact: true }).click();
    await english.locator('#police-budget').fill('0.6');
    await english.getByRole('button', { name: 'Review budget' }).click();
    await english.getByRole('button', { name: 'Enact measure' }).click();
    for (let month = 0; month < 12; month++) {
      await english.getByRole('button', { name: 'Next month' }).click();
    }
    await english.getByRole('button', { name: 'Close dialog' }).click();
    const expected = await exportSave(english, 'Save & load', 'Export save');
    expect(saved).toEqual(expected);
  } finally {
    await english.close();
  }
  expect(errors).toEqual([]);
});

test('switching languages updates an existing atlas note and retains its place', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Mois suivant' }).click();
  const note = page.locator('.atlas-note');
  const title = await note.locator('strong').innerText();
  await expect(note.getByRole('button')).toHaveText(/^Examiner /);
  await page.getByLabel('Options de la partie', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('en');
  await expect(note).toHaveAttribute('aria-label', 'Monthly field note');
  await expect(note.locator('strong')).not.toHaveText(title);
  await page.getByLabel('Session options', { exact: true }).click();
  const inspect = note.getByRole('button', { name: /^Inspect / });
  const place = (await inspect.textContent())!.trim().replace(/^Inspect /, '');
  await inspect.click();
  await expect(page.getByRole('complementary', { name: 'Field inspector' }).getByRole('heading', { name: place })).toBeVisible();
  await expect(page.locator('.date span')).toHaveText('1 month elapsed');
});
