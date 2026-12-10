import assert from 'node:assert/strict';
import test from 'node:test';
import { step } from '../src/sim/engine';
import { traceStep } from '../src/sim/trace';
import { analyzeRuleInfluence } from '../src/dev/rule-influence';
import type { Rule } from '../src/sim/types';
import { crowns, foodPrice, personMonths } from '../src/sim/units';
import { createGame } from '../src/sim/world';
import { deriveMapActivity } from '../src/ui/map-activity';
import { inspectTile } from '../src/ui/tile-inspection';

test('a town can receive and ship equal masses and a poor buyer pays only for the grain actually delivered', () => {
  const game = createGame('food-crossroads', 12, 12);
  const middle = game.model.cells.find(cell => game.model.neighbors[cell.id].length >= 2)!;
  const [origin, destination] = game.model.neighbors[middle.id];
  middle.food = personMonths(10);
  game.model.cells[origin].food = personMonths(10);
  middle.cash = crowns(4); game.model.cells[destination].cash = crowns(4);
  const shipments: Rule = { id: 'fixture.delivery', direction: 'mapxel-to-mapxel', phase: 'trade', description: 'Two offers on adjoining roads.',
    run: () => [[origin, middle.id], [middle.id, destination]].map(([from, to]) => ({
      kind: 'trade', resource: 'food', price: foodPrice(2), from, to, amount: personMonths(10),
    })) };
  const settled = step(game, [shipments]);
  const preview = traceStep(game, [shipments]);
  const offers = preview.phases[0].rules[0];
  assert.deepEqual(offers.effects.map(effect => 'amount' in effect && effect.amount), [10, 10]);
  assert.deepEqual([...offers.allocated], [2, 2]);
  assert.deepEqual(preview.result, settled);
  assert.equal(settled.model.cells[middle.id].foodTraded, 0);
  assert.deepEqual(settled.foodShipments, [{ from: origin, to: middle.id, amount: 2 }, { from: middle.id, to: destination, amount: 2 }]);
  const flows = deriveMapActivity(settled, new Set(['trade'])).foodFlows;
  assert.deepEqual(flows.map(flow => [flow.from, flow.to]), [[origin, middle.id], [middle.id, destination]]);
  const tile = inspectTile(settled, middle.id).flatMap(section => section.readings);
  assert.equal(tile.find(value => value.label === 'Grain delivered here')?.value, 36);
  assert.equal(tile.find(value => value.label === 'Grain shipped out')?.value, 36);
  const next = step(settled, []);
  assert.deepEqual(next.foodShipments, []);
  assert.equal(next.model.cells[origin].foodTraded, 0);
  middle.cash = crowns(0);
  game.model.cells[destination].cash = crowns(0);
  const blocked = traceStep(game, [shipments]);
  assert.deepEqual([...blocked.phases[0].rules[0].allocated], [0, 0]);
  assert.deepEqual(analyzeRuleInfluence(game, blocked.phases[0], shipments.id, 'trade.food.amount', blocked).writtenPaths, []);
});
