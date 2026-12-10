import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { harvestPolicy, OPENING_GRAIN_KG_PER_PERSON, OPENING_SOIL_WATER_MM } from '../src/sim/harvest-mandate';
import { enact } from '../src/sim/policy';
import { deserialize, serialize } from '../src/sim/save';
import { traceStep } from '../src/sim/trace';
import type { Game } from '../src/sim/types';
import { crowns, foodMassKg, MONTHLY_STAPLE_KG } from '../src/sim/units';
import { createGame } from '../src/sim/world';
import { harvestReport } from '../src/ui/harvest-report';
import { formatRationCoverage } from '../src/ui/format';

const crisis = (seed = 'red-fennel') => createGame(seed, 18, 14, 12, 'lean-season');
const last = (game: Game) => game.history[game.history.length - 1].harvest!;
const missing = (game: Game) => game.history.reduce((sum, entry) =>
  sum + Math.max(0, entry.harvest!.requiredKg - entry.harvest!.eatenKg), 0);
const farmers = (game: Game) => game.scenario!.cells.reduce((count, id) => count + game.model.populationGroups[id]
  .reduce((sum, group) => sum + (group.occupation === 'agriculture' && group.employed ? group.count : 0), 0), 0);
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('a remaining shortfall stays visible even when the national percentage is close to complete', () => {
  assert.equal(formatRationCoverage(0.9985823374), '99.9%');
  assert.equal(formatRationCoverage(0.99999), '>99.9%');
  assert.equal(formatRationCoverage(1), '100%');
});

test('one local opening shock leaves residents, the public budget and the rest of the country intact', () => {
  const game = crisis();
  const sandbox = createGame('red-fennel', 18, 14, 12);
  const district = game.scenario!;
  const within = new Set(district.cells);
  assert.ok(district.marketRoad.length > 1 && within.has(district.town));
  assert.ok(!within.has(district.marketRoad[district.marketRoad.length - 1]));
  district.marketRoad.slice(1).forEach((to, i) => assert.ok(game.model.neighbors[district.marketRoad[i]].includes(to)));
  assert.deepEqual(game.model.populationGroups, sandbox.model.populationGroups);
  assert.equal(game.model.treasury, sandbox.model.treasury);
  for (const cell of game.model.cells) {
    if (!within.has(cell.id)) { assert.deepEqual(cell, sandbox.model.cells[cell.id]); continue; }
    close(foodMassKg(cell.food) / cell.population, OPENING_GRAIN_KG_PER_PERSON);
    assert.ok(cell.soilWaterMm <= OPENING_SOIL_WATER_MM && cell.snowpackMm === 0);
    assert.equal(cell.waterStress, 0.5);
    assert.equal(game.provenance[`${cell.id}:food`], game.articles[0].causeIds[0]);
  }
  assert.ok(game.causes[0].observations.some(observation => observation.field === 'soilWaterMm'));
  close(last(game).storedKg / last(game).population, OPENING_GRAIN_KG_PER_PERSON);
  assert.equal(last(game).requiredKg, 0);
  assert.equal(sandbox.history[0].harvest, undefined);
});

test('soil, crop damage and incoming grain determine whether a week of starting reserves actually becomes hunger', () => {
  const dry = crisis(), healthy = structuredClone(dry);
  const ordinary = createGame('red-fennel', 18, 14, 12);
  for (const id of healthy.scenario!.cells) {
    const place = healthy.model.cells[id], normal = ordinary.model.cells[id];
    place.snowpackMm = normal.snowpackMm; place.soilWaterMm = normal.soilWaterMm;
    place.waterStress = normal.waterStress;
  }
  const impacted = step(dry), buffered = step(healthy), otherRegion = step(crisis('alder-42'));
  assert.ok(last(impacted).harvestedKg < last(buffered).harvestedKg);
  assert.ok(missing(impacted) > MONTHLY_STAPLE_KG);
  close(missing(buffered), 0);
  close(missing(otherRegion), 0);
  const result = last(impacted);
  close(result.requiredKg, last(dry).population * MONTHLY_STAPLE_KG);
  close(result.eatenKg, impacted.scenario!.cells.reduce((sum, id) => sum + foodMassKg(impacted.model.cells[id].foodUsed), 0));
  assert.ok(result.leastFed && result.leastFed.fraction < 1);
  const covered = new Set(impacted.scenario!.cells);
  const deliveries = impacted.foodShipments.filter(f => !covered.has(f.from) && covered.has(f.to));
  close(result.importedKg, deliveries.reduce((sum, f) => sum + foodMassKg(f.amount), 0));
});

test('one route buys immediate grain while funded farm jobs increase later harvests', () => {
  const base = crisis(), district = base.scenario!;
  const road = harvestPolicy(base.model, district, 'road');
  if (road.type !== 'invest') assert.fail('Road repairs must use the normal capital budget');
  let control = base, repairs = enact(base, road), grant = enact(base, harvestPolicy(base.model, district, 'grant'));
  close(base.model.treasury - repairs.model.treasury, road.amount);
  close(repairs.model.externalCash - base.model.externalCash, road.amount);
  close(base.model.treasury, grant.model.treasury);
  control = step(control); repairs = step(repairs); grant = step(grant);
  close(last(repairs).harvestedKg, last(control).harvestedKg);
  assert.ok(last(repairs).importedKg > last(control).importedKg);
  assert.ok(last(repairs).eatenKg > last(control).eatenKg + MONTHLY_STAPLE_KG);
  close(last(grant).eatenKg, last(control).eatenKg);
  assert.ok(grant.model.budget.spending > control.model.budget.spending);
  for (let month = 2; month <= 12; month++) {
    control = step(control); grant = step(grant);
  }
  const totalHarvest = (game: Game) => game.history.reduce((sum, item) => sum + item.harvest!.harvestedKg, 0);
  assert.ok(farmers(grant) > farmers(control));
  assert.ok(totalHarvest(grant) > totalHarvest(control));
  close(missing(grant), missing(control));
  assert.ok(harvestReport(grant).some(line => line.includes('Feb 2032')));
  assert.ok(harvestReport(grant).some(line => line.includes('₡1.50 per worker')));
});

test('an improved road cannot buy grain for an insolvent district', () => {
  const game = crisis(), district = game.scenario!;
  for (const id of district.cells) {
    const cell = game.model.cells[id];
    game.model.externalCash = crowns(game.model.externalCash + cell.cash);
    cell.cash = crowns(0);
  }
  const control = step(game), repairs = step(enact(game, harvestPolicy(game.model, district, 'road')));
  close(last(control).importedKg, 0);
  close(last(repairs).importedKg, 0);
  close(last(repairs).eatenKg, last(control).eatenKg);
});

test('the journal and district measurements replay identically in saves, normal steps and the workbench', () => {
  const opening = createGame('red-fennel', 12, 12, 2, 'lean-season');
  const first = step(opening);
  assert.deepEqual(traceStep(opening).result, first);
  const resumed = deserialize(serialize(first));
  assert.deepEqual(resumed, first);
  assert.deepEqual(step(resumed), step(first));
  assert.equal(step(resumed).ended, true);
  const bad = JSON.parse(serialize(first)); bad.scenario.town = -1;
  assert.throws(() => deserialize(JSON.stringify(bad)));
  const missingMonth = JSON.parse(serialize(first)); delete missingMonth.history[1].harvest;
  assert.throws(() => deserialize(JSON.stringify(missingMonth)));
});
