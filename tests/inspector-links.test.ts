import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeRuleInfluence, analyzeRuleInputInfluence } from '../src/dev/rule-influence';
import { analyzeRule, buildDownstream } from '../src/dev/rule-analysis';
import { financialStrainRule } from '../src/sim/population/household-budget';
import { evaporationRule, rainfallRule } from '../src/sim/rules/weather';
import { traceStep } from '../src/sim/trace';
import { celsius, millimetres } from '../src/sim/units';
import { createGame } from '../src/sim/world';
import type { Rule } from '../src/sim/types';
import { formatRuleOutput } from '../src/ui/sim-units';

test('a water proposal, its settled footprint, and its journal record refer to the same mapxel and volume', () => {
  const game = createGame('shared-water-inspector', 12, 12, 1);
  const cell = game.model.cells.find(place => place.biome === 'plain')!;
  cell.soilWaterMm = millimetres(10);
  cell.airTemperatureC = celsius(2);
  const drain: Rule = {
    id: 'fixture.drain', direction: 'mapxel-to-mapxel', phase: 'evaporation', description: 'Surface drainage on one tile',
    run: () => [{ kind: 'water-transfer', cell: cell.id, from: 'soilWaterMm', to: 'runoffMm', amount: millimetres(10),
      evidence: { title: 'Water enters the stream', detail: 'The drain requested 10 mm.', cells: [cell.id] } }],
  };
  const preview = traceStep(game, [evaporationRule, drain]);
  const phase = preview.phases[0], key = 'water.soilWaterMm.evaporationMm';
  const trace = phase.rules.find(rule => rule.id === evaporationRule.id)!;
  const index = trace.effects.findIndex(effect => 'cell' in effect && effect.cell === cell.id);
  assert.equal(trace.allocated[index], 5);
  assert.equal(formatRuleOutput(key, trace.allocated[index]), '5 mm (20,000 m³)');
  const design = analyzeRule(game, phase, evaporationRule.id, false, cell.id)!;
  assert.equal(design.outputs.find(output => output.key === key)?.maximum, 10);
  const footprint = design.footprintCells.find(tile => tile.id === cell.id)!;
  assert.equal(footprint.outputScores[key], 5 / Math.max(...trace.allocated));
  const links = analyzeRuleInfluence(game, phase, evaporationRule.id, key, preview, 0, cell.id);
  assert.deepEqual(links.writtenPaths.map(path => path.path).sort(),
    [`cells.${cell.id}.evaporationMm`, `cells.${cell.id}.soilWaterMm`]);
  const event = preview.result.causes.find(cause => cause.rule === drain.id)!;
  assert.equal(event.magnitude, 5);
  assert.match(event.detail, /5\.00 mm \(20,000 m³/);
  assert.equal(preview.result.provenance[`${cell.id}:runoffMm`], event.id);
  assert.equal(preview.result.provenance[`${cell.id}:soilWaterMm`], event.id);
});

test('the rainfall graph writes to soil while the measured monthly precipitation stays available to observers', () => {
  const game = createGame('precipitation-observer', 12, 12, 1);
  const cell = game.model.cells.find(place => place.biome === 'plain')!;
  cell.airTemperatureC = celsius(8);
  cell.precipitationMm = millimetres(25);
  const preview = traceStep(game, [rainfallRule]);
  const links = analyzeRuleInfluence(game, preview.phases[0], rainfallRule.id,
    'water.precipitationMm.soilWaterMm', preview, 0, cell.id);
  assert.deepEqual(links.writtenPaths.map(path => path.path), [`cells.${cell.id}.soilWaterMm`]);
  assert.equal(preview.result.model.cells[cell.id].precipitationMm, 25);
});

test('a group savings write connects to reserve appraisal with its field, group identity and phase delay', () => {
  const game = createGame('inspector-households', 12, 12, 8);
  for (const cell of game.model.cells) {
    if (!cell.population) continue;
    const adult = game.model.populationGroups[cell.id].find(group => group.employed)!;
    game.model.populationGroups[cell.id] = [{ ...adult, count: cell.population, usualReserves: 30, wealth: 15 }];
  }
  const preview = traceStep(game);
  const budget = preview.phases.find(phase => phase.phase === 'householdBudget')!;
  const output = analyzeRuleInfluence(game, budget, 'households.saving', 'population.state.wealth', preview);
  assert.ok(output.writtenPaths.length);
  assert.ok(output.writtenPaths.every(write => /^populationGroups\.\d+\.g\d+\.wealth$/.test(write.path)));
  const appraisal = output.consumers.find(link => link.ruleId === 'psychology.reserve-loss' && link.monthsAhead === 0);
  assert.ok(appraisal && appraisal.paths.every(path => path.path.endsWith('.wealth')));
  assert.ok(!output.consumers.some(link => link.ruleId === 'population.aging'));
  const input = analyzeRuleInputInfluence(game, preview.phases.find(phase => phase.phase === 'appraisal')!,
    'psychology.reserve-loss', 'population.wealth', preview);
  assert.ok(input.producers.some(link => link.ruleId === 'households.saving' && link.month === 'this month'));
  assert.ok(!input.producers.some(link => link.ruleId === 'memory.usual-reserves'));
});

test('a tile without a proposal has no local output, and a quarterly decision can read the prior strain on a longer horizon', () => {
  const game = createGame('philosophy-migration', 12, 12, 8);
  const [distressed, buffered] = game.model.cells.filter(cell => cell.population > 0);
  for (const cell of game.model.cells) for (const group of game.model.populationGroups[cell.id]) {
    group.financialStrain = cell.id === distressed.id ? 0.4 : 0;
    group.usualReserves = cell.id === distressed.id ? group.wealth : 0;
  }
  const preview = traceStep(game);
  const phase = preview.phases.find(item => item.phase === 'behavior')!;
  const rule = 'wellbeing.financial-strain';
  const local = analyzeRule(game, phase, rule, false, distressed.id)!;
  assert.ok(local.outputs.some(output => output.key === 'population.state.wellbeing'));
  assert.ok(local.responsivePaths['population.financialStrain'].every(path => path.startsWith(`model:populationGroups.${distressed.id}.`)));
  assert.deepEqual(analyzeRule(game, phase, rule, false, buffered.id)!.outputs, []);
  const nearby = analyzeRuleInfluence(game, phase, rule, 'population.state.wellbeing', preview, 1, distressed.id);
  const later = analyzeRuleInfluence(game, phase, rule, 'population.state.wellbeing', preview, 3, distressed.id);
  assert.ok(!nearby.consumers.some(link => link.ruleId === 'population.migration'));
  assert.ok(later.consumers.some(link => link.ruleId === 'population.migration' && link.monthsAhead === 2));
  assert.ok(later.writtenPaths.every(path => path.path.startsWith(`populationGroups.${distressed.id}.`)));
});

test('a shared exposure follows its recipients when the entire cohort moves with the same identity', () => {
  const game = createGame('moving-exposure', 12, 12, 1);
  const origin = game.model.cells.find(cell => game.model.neighbors[cell.id].length)!;
  const dest = game.model.neighbors[origin.id][0], resident = game.model.populationGroups[origin.id][0];
  resident.health = 0.5;
  const template = { direction: 'mapxel-to-people', phase: 'experience', description: 'Measured cohort response' } as const;
  const exposure: Rule = { ...template, id: 'fixture.exposure', run: () => [{ kind: 'population-state', cell: origin.id, group: resident.id, amount: resident.count, change: { health: -0.1 } }] };
  const transfer: Rule = { ...template, id: 'fixture.move', run: () => [{ kind: 'population-transfer', from: origin.id, to: dest, group: resident.id, amount: resident.count }] };
  const preview = traceStep(game, [exposure, transfer]);
  assert.equal(preview.result.model.populationGroups[dest].find(group => group.id === resident.id)?.health, 0.4);
  const links = analyzeRuleInfluence(game, preview.phases[0], exposure.id, 'population.state.health', preview);
  assert.deepEqual(links.writtenPaths.map(item => item.path), [`populationGroups.${dest}.g${resident.id}.health`]);
});

test('disabling one appraisal gives the settled per-cohort strain and the population-weighted local result', () => {
  const game = createGame('household-counterfactual', 12, 12, 1);
  const cell = game.model.cells.find(place => place.population > 0)!;
  const source = game.model.populationGroups[cell.id];
  const worker = source.find(group => group.employed)!;
  const child = source.find(group => group.lifeStage === 'child')!;
  game.model.populationGroups[cell.id] = [
    { ...worker, count: cell.population * 0.25, wealth: 5, usualReserves: 30, financialStrain: 0 },
    { ...child, count: cell.population * 0.75, wealth: 60, usualReserves: 30, financialStrain: 0 },
  ];
  const preview = traceStep(game);
  const phase = preview.phases.find(item => item.phase === 'appraisal')!;
  const groups = phase.after.populationGroups[cell.id];
  const mean = groups.reduce((sum, group) => sum + group.count * group.financialStrain, 0) / cell.population;
  const actual = groups.find(group => group.id === worker.id)!.financialStrain;
  const withAndWithout = (group?: number) => buildDownstream(game, financialStrainRule, preview, cell.id, group)
    .find(stage => stage.phase === 'appraisal')!.impacts;
  const local = withAndWithout();
  const cohort = withAndWithout(worker.id);
  assert.ok(actual > mean && mean > 0);
  assert.equal(local.find(item => item.paired?.field === 'financialStrain')!.paired!.enabled, mean);
  assert.deepEqual(cohort.find(item => item.paired?.field === 'financialStrain')!.paired,
    { field: 'financialStrain', enabled: actual, disabled: 0 });
  assert.ok(!cohort.some(item => item.paired?.field === 'wealth'));
  assert.equal(game.model.populationGroups[cell.id][0].financialStrain, 0);
  assert.equal(game.model.tick, 0);
});
