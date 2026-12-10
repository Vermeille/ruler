import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { evaporationRule, rainfallRule, runoffRule, snowfallRule, snowmeltRule } from '../src/sim/rules/weather';
import { traceStep } from '../src/sim/trace';
import type { Effect, Phase, Rule, WaterDestination, WaterSource } from '../src/sim/types';
import { celsius, millimetres, runoffVolume } from '../src/sim/units';
import { createGame } from '../src/sim/world';

function basin(soilMm: number, snowMm = 0) {
  const game = createGame('water-phase-budget', 12, 12);
  const [field, neighbor] = game.model.cells.filter(cell => cell.biome === 'plain');
  field.soilWaterMm = millimetres(soilMm);
  field.snowpackMm = millimetres(snowMm);
  return { game, field, neighbor };
}

function claim(id: string, phase: Phase, cell: number, from: WaterSource, to: WaterDestination, mm: number): Rule {
  return {
    id, phase, direction: 'mapxel-to-mapxel', description: 'Fixed water withdrawal for the comparison.',
    run: () => [{ kind: 'water-transfer', cell, from, to, amount: millimetres(mm) }],
  };
}

test('two 8 mm withdrawals from 10 mm settle as 5 mm each, including 20,000 m³ of runoff from the 4 km² field', () => {
  for (const [soil, each, remaining] of [[10, 5, 0], [20, 8, 4], [0, 0, 0]]) {
    const { game, field } = basin(soil);
    const vapor = claim('a.vapor', 'evaporation', field.id, 'soilWaterMm', 'evaporationMm', 8);
    const drain = claim('b.drain', 'evaporation', field.id, 'soilWaterMm', 'runoffMm', 8);
    const trace = traceStep(game, [vapor, drain]);
    const result = trace.result.model.cells[field.id];
    assert.deepEqual(trace.result, step(game, [drain, vapor]));
    assert.deepEqual(trace.phases[0].rules.map(rule => rule.allocated[0]), [each, each]);
    assert.equal(result.soilWaterMm, remaining);
    assert.equal(result.evaporationMm, each);
    assert.equal(result.runoffMm, each);
    assert.equal(runoffVolume(result.runoffMm), each * 4_000);
    assert.equal(result.soilWaterMm + result.evaporationMm + result.runoffMm, soil);
  }
});

test('requests of 4 and 12 mm from one store receive the same share of each request', () => {
  const { game, field } = basin(10);
  const branch = traceStep(game, [
    claim('a.vapor', 'evaporation', field.id, 'soilWaterMm', 'evaporationMm', 4),
    claim('b.drain', 'evaporation', field.id, 'soilWaterMm', 'runoffMm', 12),
  ]);
  assert.deepEqual(branch.phases[0].rules.map(rule => rule.allocated[0]), [2.5, 7.5]);
  const result = branch.result.model.cells[field.id];
  assert.deepEqual([result.soilWaterMm, result.evaporationMm, result.runoffMm], [0, 2.5, 7.5]);
});

test('water received by a store is first spendable next phase; other stores and places have independent budgets', () => {
  const { game, field, neighbor } = basin(10, 2);
  field.runoffMm = millimetres(60); // Last month's discharge.
  neighbor.soilWaterMm = millimetres(3);
  const trace = traceStep(game, [
    claim('a.freeze', 'precipitation', field.id, 'soilWaterMm', 'snowpackMm', 8),
    claim('b.vapor', 'precipitation', field.id, 'soilWaterMm', 'evaporationMm', 8),
    claim('c.drain-snow', 'precipitation', field.id, 'snowpackMm', 'runoffMm', 8),
    claim('d.neighbor-drain', 'precipitation', neighbor.id, 'soilWaterMm', 'runoffMm', 8),
    claim('e.drain-snow-later', 'snowmelt', field.id, 'snowpackMm', 'runoffMm', 8),
  ]);
  const [opening, following] = trace.phases;
  assert.deepEqual(opening.rules.map(rule => rule.allocated[0]), [5, 5, 2, 3]);
  assert.equal(opening.before.cells[field.id].runoffMm, 0);
  assert.equal(opening.after.cells[field.id].runoffMm, 2);
  assert.equal(opening.after.cells[field.id].snowpackMm, 5);
  assert.equal(following.rules[0].allocated[0], 5);
  const final = trace.result.model.cells[field.id];
  assert.deepEqual([final.soilWaterMm, final.snowpackMm, final.evaporationMm, final.runoffMm], [0, 0, 5, 7]);
  assert.equal(trace.result.model.cells[neighbor.id].runoffMm, 3);
  assert.equal(game.model.cells[field.id].runoffMm, 60);
  const newMonth = step(trace.result, []).model.cells[field.id];
  assert.deepEqual([newMonth.evaporationMm, newMonth.runoffMm], [0, 0]);
});

test('the monthly precipitation reading can be divided between destinations exactly once', () => {
  const { game, field } = basin(0);
  field.precipitationMm = millimetres(10);
  const rain = claim('a.rain', 'precipitation', field.id, 'precipitationMm', 'soilWaterMm', 8);
  const snow = claim('b.snow', 'precipitation', field.id, 'precipitationMm', 'snowpackMm', 8);
  const result = step(game, [rain, snow]).model.cells[field.id];
  assert.deepEqual([result.precipitationMm, result.soilWaterMm, result.snowpackMm], [10, 5, 5]);
  assert.throws(() => step(game, [rain, { ...snow, phase: 'snowmelt' }]), /precipitation phase/);
});

test('direct deltas cannot create or bypass withdrawals on water stores or outflow readings', () => {
  const { game, field } = basin(10);
  function direct(effect: Effect, phase: Phase = 'evaporation'): Rule {
    return { id: 'fixture.direct', phase, direction: 'mapxel-to-mapxel', description: 'Direct write.', run: () => [effect] };
  }
  for (const name of ['soilWaterMm', 'snowpackMm', 'evaporationMm', 'runoffMm'] as const) {
    for (const mm of [-8, 8]) {
      assert.throws(() => step(game, [direct({ kind: 'delta', cell: field.id, field: name, amount: millimetres(mm) })]), /dedicated effect/);
    }
  }
  assert.throws(() => step(game, [direct({ kind: 'delta', cell: field.id, field: 'precipitationMm', amount: millimetres(8) })]), /weather phase/);
  const same = claim('bad.same', 'runoff', field.id, 'soilWaterMm', 'soilWaterMm', 8);
  assert.throws(() => step(game, [same]), /source or destination/);
  const ocean = game.model.cells.find(cell => cell.biome === 'water')!;
  assert.throws(() => step(game, [claim('bad.place', 'runoff', ocean.id, 'soilWaterMm', 'runoffMm', 8)]), /Invalid account/);
  assert.throws(() => step(game, [claim('bad.amount', 'runoff', field.id, 'soilWaterMm', 'runoffMm', -8)]), /Invalid effect amount/);
  const invalidRoutes = [
    { kind: 'water-transfer', cell: field.id, from: 'runoffMm', to: 'soilWaterMm', amount: 8 },
    { kind: 'water-transfer', cell: field.id, from: 'soilWaterMm', to: 'precipitationMm', amount: 8 },
    { kind: 'transfer', from: field.id, to: field.id, resource: 'soilWaterMm', amount: 8 },
    { kind: 'trade', from: field.id, to: field.id, resource: 'soilWaterMm', amount: 8, price: 1 },
  ];
  for (const invalid of invalidRoutes) {
    assert.throws(() => step(game, [direct(invalid as unknown as Effect)]), /Invalid/);
  }
});

test('ordinary rain, thaw, evaporation and overflow account for the original monthly water balance', () => {
  const { game, field } = basin(124, 12);
  field.precipitationMm = millimetres(8);
  field.airTemperatureC = celsius(2);
  const water = [rainfallRule, snowfallRule, snowmeltRule, evaporationRule, runoffRule];
  const result = step(game, water).model.cells[field.id];
  assert.deepEqual([result.precipitationMm, result.snowpackMm, result.soilWaterMm, result.evaporationMm, result.runoffMm],
    [8, 0, 125, 12, 7]);
  assert.equal(runoffVolume(result.runoffMm), 28_000);
});

test('the dry-weather observation distinguishes evaporative demand from the realized transfer', () => {
  const { game, field } = basin(45);
  field.airTemperatureC = celsius(5);
  const drain = claim('fixture.draining', 'evaporation', field.id, 'soilWaterMm', 'runoffMm', 63);
  const outcome = traceStep(game, [evaporationRule, drain]);
  const after = outcome.result.model.cells[field.id];
  assert.deepEqual([after.soilWaterMm, after.evaporationMm, after.runoffMm], [0, 11.25, 33.75]);
  const evidence = outcome.result.causes.find(cause => cause.rule === evaporationRule.id && cause.cells.includes(field.id));
  assert.ok(evidence);
  assert.match(evidence.detail, /requested 21.0 mm/);
  assert.equal(evidence.magnitude, 11.25);
});
