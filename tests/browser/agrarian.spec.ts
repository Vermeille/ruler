import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { step } from '../../src/sim/engine';
import { grainRouteCapacityKg, grainRouteKey } from '../../src/sim/grain-routes';
import { deserialize } from '../../src/sim/save';
import { foodMassKg, MONTHLY_STAPLE_KG, staplePricePerKg } from '../../src/sim/units';
import { createMandate } from '../../src/sim/world';

function errorsFrom(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return errors;
}

function reading(section: Locator, name: string | RegExp) {
  return section.locator('dt').filter({ hasText: name }).locator('..').locator('dd');
}

function display(value: number, digits = 2): string {
  if (value > 0 && value < 10 ** -digits) return `<${10 ** -digits}`;
  return value.toLocaleString('en-US', { maximumFractionDigits: digits });
}

test('a household in the first society keeps its identity from field to meal and into rule inspection on mobile', async ({ page }) => {
  const errors = errorsFrom(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The grain country' })).toBeVisible();
  await page.getByRole('button', { name: 'Grain shipments', exact: true }).click();
  const ledger = page.locator('#grain-shipments');
  await expect(ledger).toContainText('The first deliveries will appear');
  await expect(ledger.getByRole('table')).toHaveCount(0);
  await page.getByRole('button', { name: 'Country record', exact: true }).click();
  const overview = page.getByRole('region', { name: 'Compare fields' });
  await overview.getByRole('button').first().click();

  const field = page.getByRole('complementary', { name: 'Field inspector' });
  const cellId = Number((await field.locator('.inspector-description').innerText()).match(/Tile (\d+)/)![1]);
  const households = field.getByRole('region', { name: 'Households' });
  const selected = households.getByLabel('Household group');
  const otherGrower = selected.getByRole('option', { name: /^Grower/ }).nth(1);
  await selected.selectOption((await otherGrower.getAttribute('value'))!);
  const groupId = Number(await selected.inputValue());
  const initial = createMandate('alder-42', 'agrarian');
  const opening = initial.model.populationGroups[cellId].find(group => group.id === groupId)!;
  expect(opening.occupation).toBe('agriculture');
  await expect(reading(households, /^Grain on hand$/)).toHaveText(`${display(opening.grainStockKgPerPerson!, 1)} kg/person`);
  const soil = field.locator('details').filter({ has: page.getByText('Land & water', { exact: true }) });
  await expect(reading(soil, /soil$/)).toContainText(`${display(initial.model.cells[cellId].soilWaterMm, 1)} mm in the root zone`);
  await households.getByText('Who shares provisions?', { exact: true }).click();
  const family = initial.model.populationGroups[cellId].filter(group => group.archetype === opening.archetype);
  const children = family.filter(group => group.lifeStage === 'child').reduce((n, group) => n + group.count, 0);
  await expect(reading(households, /^Children$/)).toHaveText(`${display(children, 1)} people`);

  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.locator('.date span')).toHaveText(/^1 months? elapsed$/);
  const month = step(initial), place = month.model.cells[cellId];
  const group = month.model.populationGroups[cellId].find(current => current.id === groupId)!;
  await expect(selected).toHaveValue(String(groupId));
  await expect(reading(households, /^Grain eaten$/)).toHaveText(`${display(group.grainEatenKgPerPerson!)} / ${MONTHLY_STAPLE_KG} kg/person`);
  await expect(reading(households, /^Eaten from own stock$/)).toHaveText(`${display(group.grainFromOwnStockKgPerPerson!)} kg/person`);
  await expect(reading(households, /^Money on hand$/)).toHaveText(`${display(group.wealth)} ₡/person`);
  const harvest = field.locator('details').filter({ has: page.getByText('Harvest & trade', { exact: true }) });
  await harvest.getByText('Harvest & trade', { exact: true }).click();
  await expect(reading(harvest, /^Grain harvested$/)).toContainText(`${display(foodMassKg(place.foodMade), 0)} kg/month`);
  await expect(reading(harvest, /^Local grain quote$/)).toContainText(`${display(staplePricePerKg(place.price), 4)} ₡/kg`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await field.getByRole('button', { name: 'Inspect simulation rules' }).click();
  const catalog = page.getByLabel('Inspect a simulation rule');
  await expect(catalog.locator('option[value="employment.overseas-offers"]')).toHaveCount(0);
  await catalog.selectOption('households.eat-owned-grain');
  const graph = page.getByRole('region', { name: 'Rule causal explanation' });
  await expect(graph.locator('.rule-lens-header')).toContainText('households.eat-owned-grain');
  await expect(page.getByLabel('Inspect mapxel')).toHaveValue(String(cellId));
  await expect(page.getByLabel('Counterfactual population')).toHaveValue(String(groupId));
  await page.getByRole('button', { name: 'Return to map' }).click();
  await expect(field.getByRole('heading', { name: place.name })).toBeVisible();
  await expect(selected).toHaveValue(String(groupId));
  await expect(page.locator('.date span')).toHaveText(/^1 months? elapsed$/);
  expect(errors).toEqual([]);
});

test('a year of grain deliveries reconciles with the household ledger after save and reload', async ({ page }) => {
  const errors = errorsFrom(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The grain country' })).toBeVisible();
  await page.getByLabel('Advance time', { exact: true }).click();
  await page.getByRole('button', { name: 'Advance a year' }).click();
  await expect(page.locator('.date span')).toHaveText('12 months elapsed');
  await expect(page.getByRole('button', { name: 'Play simulation' })).toBeVisible();
  let actual = createMandate('alder-42', 'agrarian');
  for (let month = 0; month < 12; month++) actual = step(actual);
  const records = new Map<string, { from: number; to: number; kg: number; paid: number; freight: number }>();
  for (const delivery of actual.foodShipments) {
    const key = `${delivery.from}:${delivery.to}`;
    const record = records.get(key) ?? { from: delivery.from, to: delivery.to, kg: 0, paid: 0, freight: 0 };
    record.kg += foodMassKg(delivery.amount);
    record.paid += delivery.paid!;
    record.freight += delivery.freightPaid!;
    records.set(key, record);
  }
  expect(records.size).toBeGreaterThan(0);
  const showShipments = page.getByRole('button', { name: 'Grain shipments', exact: true });
  await showShipments.click();
  const ledger = page.locator('#grain-shipments');
  const visible = ledger.locator('tbody tr');
  const observed = new Set<string>();
  for (;;) {
    await expect(visible.first()).toBeVisible();
    for (const row of await visible.all()) {
      const cells = row.getByRole('cell');
      const origin = await cells.nth(0).innerText(), destination = await cells.nth(1).innerText();
      const record = [...records.values()].find(route => origin === `${actual.model.cells[route.from].name} ↗`
        && destination === `${actual.model.cells[route.to].name} ↗`)!;
      const link = actual.model.grainRoutes![grainRouteKey(record.from, record.to)];
      const key = `${record.from}:${record.to}`;
      expect(observed.has(key)).toBe(false);
      observed.add(key);
      await expect(cells.nth(2)).toHaveText(`${display(record.kg)} kg`);
      await expect(cells.nth(3)).toHaveText(`₡${display(record.paid)}`);
      await expect(cells.nth(4)).toHaveText(`₡${display(record.freight)}`);
      await expect(cells.nth(5)).toHaveText(`${display(grainRouteCapacityKg(link))} kg/month`);
    }
    const next = ledger.getByRole('button', { name: 'Next routes' });
    if (!await next.count() || !await next.isEnabled()) break;
    await next.click();
  }
  expect(observed.size).toBe(records.size);

  await page.getByRole('button', { name: 'Save & load' }).click();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export save' }).click();
  const exported = await file;
  const backup = (await exported.path())!;
  const saved = deserialize(await readFile(backup, 'utf8'));
  expect(saved.model.society).toBe('agrarian');
  expect(saved.model.tick).toBe(12);
  expect(saved.foodShipments).toHaveLength(actual.foodShipments.length);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.reload();
  await expect(page.locator('.date span')).toHaveText('12 months elapsed');
  await showShipments.click();
  const destination = visible.first().getByRole('button').nth(1);
  const name = (await destination.innerText()).replace(/ ↗$/, '');
  await destination.click();
  const field = page.getByRole('complementary', { name: 'Field inspector' });
  await expect(field.getByRole('heading', { name })).toBeVisible();
  const cellId = Number((await field.locator('.inspector-description').innerText()).match(/Tile (\d+)/)![1]);
  await field.getByText('Harvest & trade', { exact: true }).click();
  const arrivals = actual.foodShipments.filter(delivery => delivery.to === cellId).reduce((kg, delivery) => kg + foodMassKg(delivery.amount), 0);
  expect(arrivals).toBeGreaterThan(0);
  await expect(reading(field, /^Grain delivered here$/)).toContainText(`${display(arrivals, 1)} kg/month`);

  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.locator('.date span')).toHaveText('13 months elapsed');
  await page.getByRole('button', { name: 'Save & load' }).click();
  await page.locator('#import-save').setInputFiles(backup);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.date span')).toHaveText('12 months elapsed');
  await showShipments.click();
  await expect(ledger.getByRole('button', { name: `${name} ↗`, exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('a player can interrupt a running agricultural year and step forward from the paused month', async ({ page }) => {
  const errors = errorsFrom(page);
  await page.clock.install({ time: new Date('2032-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2032-01-01T00:01:00Z'));
  await page.goto('/');
  await page.getByLabel('Advance time', { exact: true }).click();
  await page.getByRole('button', { name: 'Advance a year' }).click();
  await page.clock.runFor(60);
  await expect(page.locator('.date span')).toHaveText(/^1 months? elapsed$/);
  await page.getByRole('button', { name: 'Pause simulation' }).click();
  await page.clock.runFor(3000);
  await expect(page.locator('.date span')).toHaveText(/^1 months? elapsed$/);
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.locator('.date span')).toHaveText('2 months elapsed');
  expect(errors).toEqual([]);
});
