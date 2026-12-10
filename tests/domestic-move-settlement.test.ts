import assert from 'node:assert/strict';
import test from 'node:test';
import { commitEffects, step } from '../src/sim/engine';
import { domesticMoveKey } from '../src/sim/population/domestic-moves';
import { migrationCashRule } from '../src/sim/population/migration';
import { deserialize, serialize } from '../src/sim/save';
import type { Effect, Game, Phase, Rule } from '../src/sim/types';
import { crowns, people } from '../src/sim/units';
import { createGame } from '../src/sim/world';

function town() {
  const game = createGame('alder-42', 18, 14, 12);
  const origin = game.model.cells.find(cell => game.model.populationGroups[cell.id].length >= 2
    && game.model.neighbors[cell.id].length >= 2)!;
  const [first, second] = game.model.neighbors[origin.id];
  const groups = game.model.populationGroups[origin.id].slice(0, 2);
  groups[0].count = 10;
  groups[1].count = 490;
  game.model.populationGroups[origin.id] = groups;
  origin.population = people(500);
  origin.cash = crowns(5_000);
  return { game, from: origin.id, first, second, group: groups[0].id, otherGroup: groups[1].id };
}

function fixedRule(id: string, phase: Phase, effect: Effect): Rule {
  return { id, phase, direction: effect.kind.startsWith('population-') ? 'mapxel-to-people' : 'people-to-mapxel',
    description: 'Fixed claim in a settlement experiment.', run: () => [effect] };
}

function relocation(id: string, from: number, to: number, group: number, count: number): Rule {
  return fixedRule(id, 'migration', { kind: 'population-transfer', from, to, group, amount: count });
}

const cashTotal = (game: Game) => game.model.treasury + game.model.externalCash + game.model.cells.reduce((sum, cell) => sum + cell.cash, 0);

test('running only relocation accounting during a real decision quarter moves zero crowns', () => {
  const start = createGame('alder-42', 18, 14);
  const before = step(step(start, []), []);
  const after = step(before, [migrationCashRule]);
  assert.equal(after.model.tick, 3);
  assert.deepEqual(after.model.domesticMoves, []);
  assert.deepEqual(after.model.cells.map(cell => cell.cash), before.model.cells.map(cell => cell.cash));
  assert.equal(after.causes.length, before.causes.length);
});

test('five of 500 residents carry ₡50 from a pool of ₡5,000; payment and movement can be independently observed', () => {
  const { game, from, first, group } = town();
  const five = relocation('fixture.move-five', from, first, group, 5);
  const moved = step(game, [five]);
  const settled = step(game, [five, migrationCashRule]);
  const receipt = { from, to: first, group, count: 5, cashPerPerson: 10, cashPaid: 50 };
  assert.deepEqual(moved.model.domesticMoves, [{ ...receipt, cashPaid: 0 }]);
  assert.deepEqual(settled.model.domesticMoves, [receipt]);
  assert.equal(settled.model.cells[from].population, 495);
  assert.equal(settled.model.cells[first].population - game.model.cells[first].population, 5);
  assert.equal(settled.model.cells[from].cash, 4_950);
  assert.equal(settled.model.cells[first].cash - game.model.cells[first].cash, 50);
  assert.ok(Math.abs(cashTotal(game) - cashTotal(settled)) < 0.001);
  const next = step(moved, [migrationCashRule]);
  assert.deepEqual(next.model.domesticMoves, []);
  assert.equal(next.model.cells[from].cash, 5_000);
  assert.throws(() => step(game, [{ ...five, phase: 'border' }, migrationCashRule]), /before the migrationAccounts/);
  assert.throws(() => step(game, [{ ...five, phase: 'migrationAccounts' }, migrationCashRule]), /before the migrationAccounts/);
});

test('movers use cash and headcount at departure-phase opening, after prior losses and before simultaneous outgoings', () => {
  const { game, from, first, group, otherGroup } = town();
  const previousLoss = fixedRule('fixture.previous-loss', 'deprivation', {
    kind: 'population-delta', cause: 'death', cell: from, group: otherGroup, amount: 100,
  });
  const simultaneousBill = fixedRule('fixture.local-bill', 'migration', {
    kind: 'transfer', resource: 'cash', from, to: 'external', amount: crowns(1_000),
  });
  const settled = step(game, [previousLoss, simultaneousBill, relocation('fixture.move', from, first, group, 5), migrationCashRule]);
  assert.deepEqual(settled.model.domesticMoves, [{ from, to: first, group, count: 5, cashPerPerson: 12.5, cashPaid: 62.5 }]);
  assert.equal(settled.model.cells[from].population, 395);
  assert.equal(settled.model.cells[from].cash, 3_937.5);
});

test('two requests of eight share ten residents; two independent cash claims share a scarce origin account', () => {
  const { game, from, first, second, group } = town();
  const left = relocation('move.left', from, first, group, 8);
  const right = relocation('move.right', from, second, group, 8);
  const cashDemand = fixedRule('fixture.cash-claim', 'migrationAccounts', {
    kind: 'transfer', resource: 'cash', from, to: 'external', amount: crowns(9_900),
  });
  const control = step(game, [left, right, migrationCashRule]);
  const crowded = step(game, [cashDemand, right, migrationCashRule, left]);
  assert.deepEqual(crowded, step(game, [left, right, migrationCashRule, cashDemand]));
  assert.deepEqual(control.model.domesticMoves.map(move => [move.count, move.cashPaid]), [[5, 50], [5, 50]]);
  assert.deepEqual(crowded.model.domesticMoves.map(move => [move.to, move.count, move.cashPaid]), [[first, 5, 25], [second, 5, 25]]);
  assert.equal(crowded.model.cells[from].cash, 0);
  assert.equal(crowded.model.externalCash - game.model.externalCash, 4_950);
  assert.ok(Math.abs(cashTotal(crowded) - cashTotal(game)) < 0.001);
  for (const [index, move] of crowded.model.domesticMoves.entries()) {
    const cause = crowded.causes.find(cause => cause.id === crowded.provenance[domesticMoveKey(1, index)])!;
    assert.ok(cause);
    assert.equal(cause.magnitude, 5);
    assert.match(cause.detail, /Of 8 residents seeking to move, 5 arrived/);
    const transfer = crowded.causes.find(record => record.rule === migrationCashRule.id && record.parents.includes(cause.id));
    assert.ok(transfer);
    assert.equal(transfer.magnitude, 25);
    assert.match(transfer.detail, /₡50.00 claimed, ₡25.00 reached/);
    assert.equal(crowded.model.cells[move.to].cash - game.model.cells[move.to].cash, 25);
  }
});

test('a tagged cash claim identifies a single move, exact route and amount; it cannot be submitted twice', () => {
  const { game, from, first, second, group } = town();
  const moved = step(game, [relocation('fixture.move', from, first, group, 5)]);
  const claim = { kind: 'transfer', resource: 'cash', from, to: first, amount: crowns(50), domesticMove: 0 } as const;
  function settle(effects: Effect[], phase: Phase = 'migrationAccounts') {
    commitEffects(moved, structuredClone(moved.model), effects.map(effect => ({ rule: 'fixture.payment', effect })), { phase });
  }
  for (const invalid of [{ ...claim, domesticMove: 5 }, { ...claim, domesticMove: 0.5 },
    { ...claim, from: first }, { ...claim, to: second }, { ...claim, amount: crowns(51) }]) {
    assert.throws(() => settle([invalid]), /Invalid or duplicate domestic move payment/);
  }
  assert.throws(() => settle([claim, claim]), /duplicate/);
  assert.throws(() => settle([claim], 'borderAccounts'), /Invalid/);
  assert.equal(moved.model.cells[from].cash, 5_000);
  settle([claim, { kind: 'transfer', resource: 'cash', from, to: 'external', amount: crowns(9_950) }]);
  assert.equal(moved.model.domesticMoves[0].cashPaid, 25);
  assert.throws(() => settle([claim]), /duplicate/);
  assert.equal(moved.model.domesticMoves[0].cashPaid, 25);
});

test('a move still takes place if the origin has no cash left when households collect their reserves', () => {
  const { game, from, first, group } = town();
  const bill = fixedRule('fixture.exhaust-cash', 'migration', {
    kind: 'transfer', resource: 'cash', from, to: 'external', amount: crowns(5_000),
  });
  const settled = step(game, [relocation('fixture.move', from, first, group, 5), bill, migrationCashRule]);
  assert.deepEqual(settled.model.domesticMoves, [{ from, to: first, group, count: 5, cashPerPerson: 10, cashPaid: 0 }]);
  const receipt = settled.causes.find(cause => cause.rule === migrationCashRule.id);
  assert.ok(receipt && receipt.parents.includes(String(settled.provenance[domesticMoveKey(1, 0)])));
  assert.match(receipt.detail, /₡50.00 claimed, ₡0.00 reached/);
  assert.equal(settled.model.cells[first].cash, game.model.cells[first].cash);
});

test('save and replay preserve actual payment, reject corrupt receipts and accept v6 saves without a move journal', () => {
  const { game, from, first, group } = town();
  const bill = fixedRule('fixture.bill', 'migrationAccounts', {
    kind: 'transfer', resource: 'cash', from, to: 'external', amount: crowns(9_950),
  });
  const moved = step(game, [relocation('fixture.move', from, first, group, 5), bill, migrationCashRule]);
  const loaded = deserialize(serialize(moved));
  assert.deepEqual(loaded, moved);
  assert.equal(loaded.model.domesticMoves[0].cashPaid, 25);
  assert.deepEqual(step(loaded), step(moved));
  const vintage = JSON.parse(serialize(moved));
  vintage.version = 6;
  delete vintage.model.domesticMoves;
  const withoutRecords = deserialize(JSON.stringify(vintage));
  assert.deepEqual(withoutRecords.model.domesticMoves, []);
  assert.equal(withoutRecords.model.domesticMovesKnown, false);
  assert.notEqual(step(withoutRecords, []).model.domesticMovesKnown, false);
  for (const invalid of [{ cashPaid: 50.01 }, { count: 0 }, { cashPerPerson: -1 }, { to: from },
    { from: -1 }, { group: moved.model.nextPopulationGroupId }]) {
    const raw = JSON.parse(serialize(moved));
    Object.assign(raw.model.domesticMoves[0], invalid);
    assert.throws(() => deserialize(JSON.stringify(raw)), /corrupted/);
  }
});
