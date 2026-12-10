import { expect, test } from '@playwright/test';
import { openSandbox } from './country';
import { recordCause, step } from '../../src/sim/engine';
import { serialize } from '../../src/sim/save';
import { traceStep } from '../../src/sim/trace';
import { foodMassKg } from '../../src/sim/units';
import { createGame } from '../../src/sim/world';
import { formatSimValue, formatWaterTransfer } from '../../src/ui/sim-units';

test('selected isometric tile reports the same soil, harvest and shipment mass as the engine', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openSandbox(page);
  await page.getByRole('button', { name: 'Soil water', exact: true }).click();
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.locator('.date strong')).toHaveText('Feb 2032');
  const canvas = page.locator('#map'), box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const description = page.locator('.inspector-description');
  await expect(description).toContainText('Mapxel');
  const id = Number((await description.innerText()).match(/Mapxel (\d+)/)![1]);
  const game = step(createGame()), cell = game.model.cells[id];
  await expect(page.locator('.inspector h2')).toHaveText(cell.name);
  const reading = (name: string) => page.locator('.tile-readings').getByText(name, { exact: true }).locator('..').locator('dd');
  await page.getByText('Land & water', { exact: true }).click();
  await expect(reading('Root-zone water')).toContainText(`${cell.soilWaterMm.toFixed(1)} mm`);
  await page.getByText('Harvest & trade', { exact: true }).click();
  await expect(reading('Grain harvested')).toContainText(`${Math.round(foodMassKg(cell.foodMade)).toLocaleString('en-US')} kg/month`);
  const incomingKg = game.foodShipments.filter(shipment => shipment.to === id).reduce((sum, shipment) => sum + foodMassKg(shipment.amount), 0);
  await expect(reading('Grain delivered here')).toContainText(`${Math.round(incomingKg).toLocaleString('en-US')} kg/month`);
  await page.getByRole('button', { name: 'Inspect simulation rules' }).click();
  const journal = page.getByRole('region', { name: 'Recorded causal chains' });
  await expect(journal).toContainText(cell.name);
  await expect(journal).toContainText('Feb 2032');
  await journal.getByLabel('Whole country').check();
  await expect(journal.getByLabel('Recorded consequence', { exact: true })).toBeVisible();
  await journal.getByRole('button', { name: 'Advance inspector one month' }).click();
  await expect(journal).toContainText('Mar 2032');
  await page.getByRole('button', { name: 'Return to map' }).click();
  await expect(page.locator('.date strong')).toHaveText('Feb 2032');
  await expect(page.locator('.inspector h2')).toHaveText(cell.name);
  expect(errors).toEqual([]);
});

test('an earlier household journal keeps its original meaning and the current catalog exposes settled water', async ({ page }) => {
  const saved = createGame('archive-and-water', 12, 12, 12);
  const town = saved.model.cells.find(cell => cell.population > 0)!;
  recordCause(saved, saved.model, 'population.experience', {
    title: 'Archived employment hardship', detail: 'Employment fell before this household lost support.', cells: [town.id],
  }, 0.1);
  await page.goto('/');
  await page.getByRole('button', { name: 'Save & load' }).click();
  await page.locator('#import-save').setInputFiles({
    name: 'household-archive.json', mimeType: 'application/json', buffer: Buffer.from(serialize(saved)),
  });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Country record', exact: true }).click();
  await page.getByRole('button', { name: 'Inspect simulation rules' }).click();
  const journal = page.getByRole('region', { name: 'Recorded causal chains' });
  await journal.getByLabel('Find a recorded consequence').fill('Archived employment');
  await expect(journal).toContainText('Employment fell before this household lost support.');
  await expect(journal).toContainText('In this saved month one rule handled several household experiences');
  await expect(journal.getByRole('button', { name: /Preview this rule/ })).toHaveCount(0);
  const catalog = journal.getByLabel('Inspect a simulation rule');
  await expect(catalog.locator('option[value="wellbeing.food-access"]')).toHaveCount(1);
  await expect(catalog.locator('option[value="wellbeing.purchasing-power"]')).toHaveCount(1);
  await catalog.selectOption('water.evapotranspiration');
  await expect(page.getByRole('heading', { name: 'evaporation', exact: true })).toBeVisible();

  const phase = traceStep(saved).phases.find(item => item.phase === 'evaporation')!;
  const traced = phase.rules.find(rule => rule.id === 'water.evapotranspiration')!;
  const index = traced.allocated.findIndex(amount => amount > 0);
  const effect = traced.effects[index];
  if (effect.kind !== 'water-transfer') throw new Error('Expected evaporation to carry a settled water transfer');
  await page.getByLabel('Filter effects').fill(`cell ${effect.cell} ·`);
  const allocation = page.getByLabel('Settlement allocation');
  await expect(allocation.getByText('Proposed', { exact: true }).locator('..')).toContainText(formatWaterTransfer(effect.amount));
  await expect(allocation.getByText('Allocated', { exact: true }).locator('..')).toContainText(formatWaterTransfer(traced.allocated[index]));
  await expect(allocation.getByText('Root-zone water after this phase').locator('..')).toContainText(formatSimValue('soilWaterMm', phase.after.cells[effect.cell].soilWaterMm));
});
