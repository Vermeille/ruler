import { expect, test, type Locator } from '@playwright/test';
import { step } from '../../src/sim/engine';
import { foodMassKg } from '../../src/sim/units';
import { createMandate } from '../../src/sim/world';
import { fitCountry, project } from '../../src/ui/isometric';

const bitmap = (canvas: Locator) => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());

test('play stays in a fixed atlas viewport while reports scroll inside their panel', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const map = page.getByLabel(/^Country map/);
  const advance = page.getByRole('button', { name: 'Next month' });
  const recordButton = page.getByRole('button', { name: 'Country record', exact: true });
  const panel = page.getByRole('region', { name: 'Country record', exact: true });
  const close = panel.getByRole('button', { name: 'Close panel', exact: true });
  const documentScroll = () => page.evaluate(() => ({
    x: window.scrollX,
    y: window.scrollY,
    extraWidth: document.documentElement.scrollWidth - window.innerWidth,
    extraHeight: document.documentElement.scrollHeight - window.innerHeight,
  }));

  for (const viewport of [
    { width: 1280, height: 850 }, { width: 390, height: 844 },
    { width: 320, height: 568 }, { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(map).toBeInViewport({ ratio: 0.99 });
    await expect(advance).toBeInViewport({ ratio: 0.99 });
    await expect(recordButton).toBeInViewport({ ratio: 0.99 });
    const opening = await map.boundingBox();
    expect(await documentScroll()).toEqual({ x: 0, y: 0, extraWidth: 0, extraHeight: 0 });

    await recordButton.click();
    await expect(panel).toBeInViewport({ ratio: 0.99 });
    await expect(close).toBeInViewport({ ratio: 0.99 });
    await expect(advance).toBeInViewport({ ratio: 0.99 });
    expect(await map.boundingBox()).toEqual(opening);
    if (viewport.width === 320) {
      const scroller = panel.locator('.command-body');
      await scroller.focus();
      await page.keyboard.press('PageDown');
      await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      await expect(close).toBeInViewport({ ratio: 0.99 });
    }
    expect(await documentScroll()).toEqual({ x: 0, y: 0, extraWidth: 0, extraHeight: 0 });

    if (viewport.width === 320) await page.keyboard.press('Escape');
    else await close.click();
    await expect(panel).toHaveCount(0);
    await expect(recordButton).toBeFocused();
    expect(await map.boundingBox()).toEqual(opening);
  }
});

test('drag and keyboard move the atlas camera, Shift-drag selects places, and N advances time', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const map = page.getByLabel(/^Country map/);
  const box = (await map.boundingBox())!;
  const start = { x: box.width * 0.4, y: box.height * 0.4 };
  const end = { x: box.width * 0.6, y: box.height * 0.6 };
  const opening = await bitmap(map);
  const drag = async () => {
    await page.mouse.move(box.x + start.x, box.y + start.y);
    await page.mouse.down();
    await page.mouse.move(box.x + end.x, box.y + end.y, { steps: 4 });
    await page.mouse.up();
    await page.mouse.move(10, 10);
  };

  await drag();
  expect(await bitmap(map)).not.toEqual(opening);
  const field = page.getByRole('complementary', { name: 'Field inspector' });
  await expect(field).toHaveCount(0);
  await page.getByRole('button', { name: 'Reset zoom' }).click();
  await expect.poll(() => bitmap(map)).toEqual(opening);
  await map.press('d');
  expect(await bitmap(map)).not.toEqual(opening);
  await page.getByRole('button', { name: 'Reset zoom' }).click();
  await expect.poll(() => bitmap(map)).toEqual(opening);

  const land = createMandate().model.cells.filter(cell => cell.biome !== 'water');
  const view = fitCountry(land, box.width, box.height, 1, { x: 0, y: 0 });
  const within = land.filter(cell => {
    const p = project(view, cell.x, cell.y);
    return p.x >= start.x && p.x <= end.x && p.y >= start.y && p.y <= end.y;
  });
  expect(within.length).toBeGreaterThan(1);
  await page.keyboard.down('Shift');
  await drag();
  await page.keyboard.up('Shift');
  await expect(field.getByRole('heading', { name: `${within.length} tiles selected`, exact: true })).toBeVisible();
  await map.press('n');
  await expect(page.locator('.date span')).toHaveText('1 month elapsed');

  if (await page.evaluate(() => document.fullscreenEnabled)) {
    await map.press('f');
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await map.press('f');
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  }
});

test('the mobile atlas shows one observed local change and opens its evidence with reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const map = page.getByLabel(/^Country map/);
  await expect(map).toBeInViewport({ ratio: 0.9 });
  const advance = page.getByRole('button', { name: 'Next month' });
  await expect(advance).toBeInViewport();
  await expect(page.getByRole('complementary', { name: 'Field inspector' })).not.toBeVisible();

  let game = createMandate();
  let previous = game;
  for (let month = 1; month <= 7; month++) {
    await advance.click();
    await expect(page.locator('.date span')).toHaveText(`${month} ${month === 1 ? 'month' : 'months'} elapsed`);
    previous = game;
    game = step(game);
  }

  const note = page.getByRole('group', { name: 'Monthly field note' });
  await expect(note).toHaveCount(1);
  await expect(note).toContainText('Aug 2032');
  await expect(note).toContainText('Fields dried out');
  const inspect = note.getByRole('button', { name: /^Inspect / });
  const name = (await inspect.innerText()).replace(/^Inspect | ↗$/g, '');
  const place = game.model.cells.find(cell => cell.name === name)!;
  const before = previous.model.cells[place.id];
  await expect(note).toContainText(`${Math.round(before.soilWaterMm)} → ${Math.round(place.soilWaterMm)} mm of root-zone water`);
  await inspect.click();
  const field = page.getByRole('complementary', { name: 'Field inspector' });
  await expect(field.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(field.locator('details[open][data-evidence="Land & water"]')).toContainText(
    `${place.soilWaterMm.toLocaleString('en-US', { maximumFractionDigits: 1 })} mm in the root zone`,
  );

  await page.reload();
  await expect(page.locator('.date span')).toHaveText('7 months elapsed');
  await expect(note).toHaveCount(0);
});

test('manual and running months animate once and settled grain quantities remain available', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.clock.install({ time: new Date('2032-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2032-01-01T00:01:00Z'));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const map = page.getByLabel(/^Country map/);
  const advance = page.getByRole('button', { name: 'Next month' });
  await expect(map).toBeVisible();
  // Let the atlas sprites and canvas paint before comparing frames.
  await page.clock.runFor(100);
  const opening = await bitmap(map);
  await advance.click();
  await expect(page.locator('.date span')).toHaveText('1 month elapsed');
  await page.clock.runFor(300);
  const midMonth = await bitmap(map);
  await page.clock.runFor(500);
  const settled = await bitmap(map);
  expect(midMonth).not.toEqual(settled);
  expect(opening).not.toEqual(settled);
  await page.clock.runFor(800);
  expect(await bitmap(map)).toEqual(settled);

  await advance.click();
  await expect(page.locator('.date span')).toHaveText('2 months elapsed');
  await page.clock.runFor(800);
  await advance.click();
  await expect(page.locator('.date span')).toHaveText('3 months elapsed');
  await page.clock.runFor(800);
  await expect(page.getByRole('button', { name: 'Play simulation' })).toBeVisible();

  const game = step(step(step(createMandate())));
  const amounts = new Map<string, { from: number; to: number; kg: number }>();
  for (const delivery of game.foodShipments) {
    const key = `${delivery.from}:${delivery.to}`;
    const route = amounts.get(key) ?? { from: delivery.from, to: delivery.to, kg: 0 };
    route.kg += foodMassKg(delivery.amount);
    amounts.set(key, route);
  }
  const route = [...amounts.values()].sort((a, b) => b.kg - a.kg)[0];
  const box = (await map.boundingBox())!;
  const view = fitCountry(game.model.cells.filter(cell => cell.biome !== 'water'), box.width, box.height, 1, { x: 0, y: 0 });
  const from = game.model.cells[route.from], to = game.model.cells[route.to];
  const a = project(view, from.x, from.y), b = project(view, to.x, to.y);
  const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
  await page.mouse.move(box.x + (a.x + b.x) / 2 - 2 * dy / length, box.y + (a.y + b.y) / 2 + 2 * dx / length);
  await expect(page.getByRole('tooltip')).toContainText(
    `${from.name} → ${to.name} · ${route.kg.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg grain delivered this month`,
  );

  await page.getByRole('button', { name: 'Play simulation' }).click();
  await page.clock.runFor(1_320);
  await expect(page.locator('.date span')).toHaveText('4 months elapsed');
  const duringPlay = await bitmap(map);
  await page.clock.runFor(700);
  expect(await bitmap(map)).not.toEqual(duringPlay);
  await page.getByRole('button', { name: 'Pause simulation' }).click();
  const afterPlay = await bitmap(map);
  await page.clock.runFor(800);
  await expect(page.locator('.date span')).toHaveText('4 months elapsed');
  expect(await bitmap(map)).toEqual(afterPlay);

  await page.getByRole('button', { name: 'Play simulation' }).click();
  const dragX = box.x + box.width * 0.4;
  const dragY = box.y + box.height * 0.45;
  await page.mouse.move(dragX, dragY);
  await page.mouse.down();
  try {
    await page.mouse.move(dragX + 30, dragY);
    await expect(map).toHaveAttribute('data-panning', '');
    await page.clock.runFor(1_220);
    await expect(page.locator('.date span')).toHaveText('5 months elapsed');
    await page.clock.runFor(760);
    const settledWhileDragging = await bitmap(map);
    await page.clock.runFor(100);
    expect(await bitmap(map)).toEqual(settledWhileDragging);
    await page.mouse.move(dragX + 75, dragY + 15);
    await expect(map).toHaveAttribute('data-panning', '');
    expect(await bitmap(map)).not.toEqual(settledWhileDragging);
  } finally {
    await page.mouse.up();
  }
  await expect(map).not.toHaveAttribute('data-panning', '');
  await expect(page.getByRole('complementary', { name: 'Field inspector' })).toHaveCount(0);
});
