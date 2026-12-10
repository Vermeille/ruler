import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { buildWatershed, riverVolumesM3 } from '../src/sim/geography';
import { productionRule } from '../src/sim/rules';
import { evaporationRule, rainfallRule, runoffRule, snowfallRule, snowmeltRule, weatherRules } from '../src/sim/rules/weather';
import { deserialize, serialize } from '../src/sim/save';
import { celsius, MAPXEL_AREA_KM2, millimetres, runoffVolume } from '../src/sim/units';
import { createGame } from '../src/sim/world';

const waterCycle = [rainfallRule, snowfallRule, snowmeltRule, evaporationRule, runoffRule];

test('rain entering each catchment leaves as stored soil water, snow, evaporation or discharge at sea', () => {
  for (const seed of ['east-coast', 'snow-country', 'greenbelt']) {
    let game = createGame(seed, 18, 14);
    const watershed = buildWatershed(game.model);
    const land = game.model.cells.filter(cell => cell.biome !== 'water');
    assert.equal(watershed.headwatersFirst.length, land.length);
    const mouths = game.model.cells.filter(cell => cell.biome === 'water' && watershed.drainageAreaKm2[cell.id] > 0);
    assert.equal(mouths.reduce((sum, cell) => sum + watershed.drainageAreaKm2[cell.id], 0), land.length * MAPXEL_AREA_KM2);
    let totalOutflow = 0;
    for (let month = 1; month <= 24; month++) {
      const previous = game.model.cells;
      game = step(game, weatherRules);
      let runoffM3 = 0;
      for (const cell of game.model.cells) {
        const old = previous[cell.id];
        const inflow = old.snowpackMm + old.soilWaterMm + cell.precipitationMm;
        const accounted = cell.snowpackMm + cell.soilWaterMm + cell.evaporationMm + cell.runoffMm;
        assert.ok(Math.abs(inflow - accounted) < 1e-8, `${seed}, month ${month}, cell ${cell.id}`);
        runoffM3 += runoffVolume(cell.runoffMm);
      }
      const reached = riverVolumesM3(game.model.cells, watershed);
      const delivered = mouths.reduce((sum, cell) => sum + reached[cell.id], 0);
      assert.ok(Math.abs(runoffM3 - delivered) < 1e-6);
      totalOutflow += delivered;
    }
    assert.ok(totalOutflow > 0);
  }
});

test('freezing precipitation waits in the snowpack, then a thaw recharges the root zone', () => {
  const game = createGame('snowmelt', 12, 12);
  const field = game.model.cells.find(cell => cell.biome === 'plain')!;
  field.soilWaterMm = millimetres(20);
  field.snowpackMm = millimetres(0);
  field.precipitationMm = millimetres(55);
  field.airTemperatureC = celsius(-5);
  const frozen = step(game, waterCycle);
  const snow = frozen.model.cells[field.id];
  assert.equal(snow.snowpackMm, 55);
  assert.equal(snow.soilWaterMm, 20);
  snow.precipitationMm = millimetres(0);
  snow.airTemperatureC = celsius(2);
  const thaw = step(frozen, waterCycle).model.cells[field.id];
  assert.equal(thaw.snowpackMm, 0);
  assert.equal(thaw.soilWaterMm + thaw.evaporationMm, 75);
});

test('stored soil water buffers a rainless month; a prolonged dry spell curtails harvest and rain restores it', () => {
  const wet = createGame('soil-buffer', 12, 12), dry = structuredClone(wet);
  const id = wet.model.cells.find(cell => cell.biome === 'plain')!.id;
  for (const country of [wet, dry]) {
    const field = country.model.cells[id];
    field.airTemperatureC = celsius(18);
    field.snowpackMm = millimetres(0);
    field.soilWaterMm = millimetres(125);
    field.precipitationMm = millimetres(country === wet ? 60 : 0);
  }
  const rules = [...waterCycle, productionRule];
  let control = step(wet, rules), drought = step(dry, rules);
  assert.equal(control.model.cells[id].foodMade, drought.model.cells[id].foodMade);
  for (let month = 2; month <= 3; month++) {
    control = step(control, rules);
    drought = step(drought, rules);
  }
  assert.ok(drought.model.cells[id].soilWaterMm < control.model.cells[id].soilWaterMm);
  assert.equal(drought.model.cells[id].foodMade, 0);
  assert.ok(control.model.cells[id].foodMade > 0);
  drought.model.cells[id].precipitationMm = millimetres(120);
  assert.equal(step(drought, rules).model.cells[id].foodMade, step(control, rules).model.cells[id].foodMade);
});

test('pre-weather saves receive an opening water balance and current weather replays after a save', () => {
  const original = createGame('archived-climate', 12, 12);
  const vintage = JSON.parse(serialize(original));
  vintage.version = 4;
  for (const cell of vintage.model.cells) {
    for (const field of ['airTemperatureC', 'precipitationMm', 'soilWaterMm', 'snowpackMm', 'evaporationMm', 'runoffMm']) delete cell[field];
  }
  assert.deepEqual(deserialize(JSON.stringify(vintage)), original);
  const february = step(original);
  assert.deepEqual(step(deserialize(serialize(february))), step(february));
});
