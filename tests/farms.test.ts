import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { outputRule, productionRule } from '../src/sim/rules';
import { foodMassKg, millimetres, people } from '../src/sim/units';
import { createGame } from '../src/sim/world';

function farm(workers: number, children = 0, biome: 'plain' | 'city' = 'plain') {
  const game = createGame('paired-farms', 12, 12);
  const site = game.model.cells.find(cell => cell.biome === 'plain')!;
  const groups = game.model.populationGroups[site.id];
  const farmer = groups.find(group => group.occupation === 'agriculture' && group.employed)!;
  const child = groups.find(group => group.lifeStage === 'child')!;
  Object.assign(site, { biome, fertility: 1, infrastructure: 0.52, pollution: 0, waterStress: 0, soilWaterMm: millimetres(80),
    population: people(workers + children) });
  game.model.populationGroups[site.id] = [
    { ...farmer, count: workers, health: 1 }, { ...child, count: children, health: 0.1 },
  ].filter(group => group.count > 0);
  return { game, site };
}

function month(workers: number, children = 0, biome: 'plain' | 'city' = 'plain') {
  const { game, site } = farm(workers, children, biome);
  return step(game, [productionRule, outputRule]).model.cells[site.id];
}

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, `${a} vs ${b}`);

test('one healthy farm worker tends 0.5 ha and produces its dry grain mass and market value', () => {
  const crop = month(1);
  near(foodMassKg(crop.foodMade), 0.5 * 3500 / 12);
  near(crop.output, crop.foodMade * crop.price);
  near(foodMassKg(month(2).foodMade), 2 * foodMassKg(crop.foodMade));
  assert.equal(month(0, 40).foodMade, 0);
});

test('additional children consume food but cannot create extra harvest or worker output', () => {
  const employed = month(24), families = month(24, 80);
  near(employed.foodMade, families.foodMade);
  near(employed.output, families.output);
});

test('hiring can restore supply on open fields and stalls on occupied land at the same pay and soil water', () => {
  const urban = month(176, 0, 'city'), urbanHires = month(352, 0, 'city');
  const rural = month(176), ruralHires = month(352);
  near(rural.foodMade, urban.foodMade);
  near(urbanHires.foodMade, urban.foodMade);
  near(ruralHires.foodMade, rural.foodMade * 2);
  near(foodMassKg(urbanHires.foodMade), 88 * 3500 / 12);
});

test('a water shortage reaches the value of the harvest through the physical grain produced', () => {
  const { game, site } = farm(20);
  const dry = structuredClone(game);
  dry.model.cells[site.id].soilWaterMm = millimetres(0);
  const rules = [productionRule, outputRule];
  const wetCell = step(game, rules).model.cells[site.id], dryCell = step(dry, rules).model.cells[site.id];
  assert.ok(wetCell.output > 0);
  assert.equal(dryCell.foodMade, 0);
  assert.equal(dryCell.output, 0);
});
