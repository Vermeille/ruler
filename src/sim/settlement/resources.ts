import { constrainMapxelFieldValue, mapxelFieldSpec, TAX_RECEIPTS } from '../map-fields';
import { movingCashClaim } from '../population/domestic-moves';
import { recordGrainShipment } from '../grain-routes';
import type { Account, DeepReadonly, Effect, Game, Model, MutableField, Phase, WaterSource } from '../types';
import {
  crowns,
  foodPrice,
  foodTradeCost,
  foodMassKg,
  materialPrice,
  materialTradeCost,
  materialUnits,
  personMonths,
} from '../units';

export type Resource = 'cash' | 'food' | 'materials';
type ResourceSource = Resource | WaterSource;

export type ResourceSettlementPlan = {
  demands: Map<string, number>;
};

function accountBalance(
  model: DeepReadonly<Model>,
  account: Account,
  resource: ResourceSource,
): number {
  if (account === 'external' || account === 'treasury') {
    if (resource !== 'cash') {
      throw new Error('Public and external accounts only hold cash.');
    }
    return account === 'treasury' ? model.treasury : model.externalCash;
  }

  const cell = model.cells[account];
  if (!cell || cell.biome === 'water') {
    throw new Error(`Invalid account ${account}`);
  }
  return cell[resource];
}

function moveResource(
  model: Model,
  account: Account,
  resource: Resource,
  amount: number,
): void {
  if (account === 'external') {
    model.externalCash = crowns(model.externalCash + amount);
    return;
  }
  if (account === 'treasury') {
    model.treasury = crowns(model.treasury + amount);
    return;
  }

  const cell = model.cells[account];
  switch (resource) {
    case 'cash':
      cell.cash = crowns(cell.cash + amount);
      break;
    case 'food':
      cell.food = personMonths(cell.food + amount);
      break;
    case 'materials':
      cell.materials = materialUnits(cell.materials + amount);
      break;
  }
}

function demandKey(account: Account, resource: ResourceSource): string {
  return `${account}/${resource}`;
}

function addDemand(
  demands: Map<string, number>,
  snapshot: DeepReadonly<Model>,
  account: Account,
  resource: ResourceSource,
  amount: number,
): void {
  accountBalance(snapshot, account, resource);
  const key = demandKey(account, resource);
  demands.set(key, (demands.get(key) ?? 0) + amount);
}

function tradeCashAmount(
  effect: Extract<Effect, { kind: 'trade' }>,
  amount: number,
): ReturnType<typeof crowns> {
  return effect.resource === 'food'
    ? foodTradeCost(personMonths(amount), foodPrice(effect.price))
    : materialTradeCost(materialUnits(amount), materialPrice(effect.price));
}

function validateEffectAmount(effect: Effect): void {
  if (!('amount' in effect)) return;
  if (!Number.isFinite(effect.amount) || (effect.kind !== 'delta' && effect.amount < 0)) {
    throw new Error('Invalid effect amount.');
  }
}

function validateBudgetEffect(
  effect: Extract<Effect, { kind: 'budget' }>,
  budgetEffectCount: number,
): void {
  const invalidBudget = Object.values(effect.value).some(value => !Number.isFinite(value) || value < 0);
  if (
    budgetEffectCount > 1
    || !Number.isFinite(effect.debtDelta)
    || effect.debtDelta < 0
    || invalidBudget
    || effect.value.funding > 1
  ) {
    throw new Error('Invalid or conflicting fiscal effects.');
  }
}

/** Plan all phase-start resource claims before any effect mutates the model. */
export function planResourceSettlement(
  snapshot: DeepReadonly<Model>,
  effects: readonly Effect[],
  phase?: Phase,
): ResourceSettlementPlan {
  const demands = new Map<string, number>();
  const domesticPayments = new Set<number>();
  let budgetEffectCount = 0;
  let repaymentDemand = 0;

  for (const effect of effects) {
    validateEffectAmount(effect);
    switch (effect.kind) {
      case 'population-state': {
        const receipt = effect.grainDelivery;
        if (!receipt) break;
        const kg = foodMassKg(receipt.amount);
        const bought = effect.change.grainEatenKgPerPerson ?? effect.change.grainStockKgPerPerson;
        const matches = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b)
          && Math.abs(a - b) <= 1e-8 * Math.max(1, Math.abs(a), Math.abs(b));
        if (phase !== 'trade' || snapshot.society !== 'agrarian' || receipt.to !== effect.cell
          || !snapshot.neighbors[receipt.from]?.includes(receipt.to) || receipt.from === receipt.to
          || !(kg > 0 && receipt.paid > 0 && receipt.freightPaid >= 0 && receipt.freightPaid <= receipt.paid)
          || bought === undefined || !matches(kg, effect.amount * bought)
          || !matches(receipt.paid, effect.amount * (effect.change.grainSpendingPerPerson ?? 0))
          || !matches(receipt.paid, -effect.amount * (effect.change.wealth ?? 0))) {
          throw new Error('Invalid grain delivery receipt.');
        }
        break;
      }
      case 'delta': {
        const cell = snapshot.cells[effect.cell];
        const spec = mapxelFieldSpec(effect.field);
        if (!spec?.delta || !cell || cell.biome === 'water') {
          throw new Error('Invalid delta; this field must use its dedicated effect.');
        }
        if (spec.water === 'precipitation' && phase !== 'weather') {
          throw new Error('Monthly precipitation must be established in the weather phase.');
        }
        if (effect.amount < 0 && spec.resource) {
          addDemand(demands, snapshot, effect.cell, spec.resource, -effect.amount);
        }
        break;
      }
      case 'water-transfer': {
        const from = mapxelFieldSpec(effect.from)?.water;
        const to = mapxelFieldSpec(effect.to)?.water;
        if ((from !== 'store' && from !== 'precipitation') || (to !== 'store' && to !== 'outflow')
          || effect.from === effect.to || !Number.isInteger(effect.cell)) {
          throw new Error('Invalid water transfer source or destination.');
        }
        // The rain gauge records a monthly boundary input. Its depth enters storage once.
        if (from === 'precipitation' && phase !== 'precipitation') {
          throw new Error('Monthly precipitation can only be distributed in the precipitation phase.');
        }
        addDemand(demands, snapshot, effect.cell, effect.from, effect.amount);
        break;
      }
      case 'transfer':
        if (effect.resource !== 'cash' && effect.resource !== 'food' && effect.resource !== 'materials') {
          throw new Error('Invalid account transfer resource.');
        }
        if ('domesticMove' in effect && effect.domesticMove !== undefined) {
          const index = effect.domesticMove, move = snapshot.domesticMoves[index];
          if (phase !== 'migrationAccounts' || effect.resource !== 'cash' || !Number.isSafeInteger(index)
            || !move || move.from !== effect.from || move.to !== effect.to || move.cashPaid > 0
            || domesticPayments.has(index) || effect.amount !== movingCashClaim(move)) {
            throw new Error('Invalid or duplicate domestic move payment.');
          }
          domesticPayments.add(index);
        }
        if ('service' in effect && effect.service !== undefined
          && (effect.resource !== 'cash' || effect.from !== 'treasury' || typeof effect.to !== 'number'
            || phase !== 'fiscal' || !mapxelFieldSpec(effect.service)?.payrollPerUnit)) {
          throw new Error('Invalid public service payroll.');
        }
        if ('tax' in effect && effect.tax !== undefined
          && (effect.resource !== 'cash' || typeof effect.from !== 'number' || effect.to !== 'treasury'
            || phase !== 'taxation' || !Object.hasOwn(TAX_RECEIPTS, effect.tax))) {
          throw new Error('Invalid tax receipt.');
        }
        accountBalance(snapshot, effect.to, effect.resource);
        addDemand(demands, snapshot, effect.from, effect.resource, effect.amount);
        break;
      case 'repayDebt':
        addDemand(demands, snapshot, 'treasury', 'cash', effect.amount);
        repaymentDemand += effect.amount;
        break;
      case 'trade':
        if (effect.resource !== 'food' && effect.resource !== 'materials') throw new Error('Invalid trade resource.');
        if (!Number.isFinite(effect.price) || effect.price <= 0) {
          throw new Error('Invalid trade price.');
        }
        addDemand(demands, snapshot, effect.from, effect.resource, effect.amount);
        addDemand(demands, snapshot, effect.to, 'cash', tradeCashAmount(effect, effect.amount));
        break;
      case 'budget':
        budgetEffectCount += 1;
        validateBudgetEffect(effect, budgetEffectCount);
        break;
    }
  }

  if (repaymentDemand > snapshot.debt + 1e-6) {
    throw new Error('Debt repayment exceeds outstanding principal.');
  }

  return { demands };
}

function demandScale(
  snapshot: DeepReadonly<Model>,
  plan: ResourceSettlementPlan,
  account: Account,
  resource: ResourceSource,
): number {
  const available = accountBalance(snapshot, account, resource);
  const requested = plan.demands.get(demandKey(account, resource)) ?? 0;
  return requested > 0 ? Math.min(1, Math.max(0, available) / requested) : 1;
}

function addFieldDelta(deltas: Map<string, number>, cell: number, field: MutableField, amount: number): void {
  const key = `${cell}:${field}`;
  deltas.set(key, (deltas.get(key) ?? 0) + amount);
}

/** Settle one non-population, non-event effect. Returns its realized magnitude. */
export function settleResourceEffect(
  game: Game,
  snapshot: DeepReadonly<Model>,
  plan: ResourceSettlementPlan,
  deltas: Map<string, number>,
  effect: Effect,
): number {
  switch (effect.kind) {
    case 'delta': {
      let actual: number = effect.amount;
      const resource = mapxelFieldSpec(effect.field)?.resource;
      if (actual < 0 && resource) {
        actual *= demandScale(snapshot, plan, effect.cell, resource);
      }
      addFieldDelta(deltas, effect.cell, effect.field, actual);
      return actual;
    }
    case 'water-transfer': {
      const actual = effect.amount * demandScale(snapshot, plan, effect.cell, effect.from);
      if (effect.from !== 'precipitationMm') addFieldDelta(deltas, effect.cell, effect.from, -actual);
      addFieldDelta(deltas, effect.cell, effect.to, actual);
      return actual;
    }
    case 'transfer': {
      const actual = effect.amount * demandScale(snapshot, plan, effect.from, effect.resource);
      moveResource(game.model, effect.from, effect.resource, -actual);
      moveResource(game.model, effect.to, effect.resource, actual);
      if (effect.resource === 'cash' && effect.service && typeof effect.to === 'number') {
        addFieldDelta(deltas, effect.to, effect.service, actual / mapxelFieldSpec(effect.service)!.payrollPerUnit!);
      }
      if (effect.resource === 'cash' && effect.tax && typeof effect.from === 'number') {
        addFieldDelta(deltas, effect.from, TAX_RECEIPTS[effect.tax], actual);
        game.model.budget.revenue = crowns(game.model.budget.revenue + actual);
      }
      if (effect.resource === 'cash' && effect.domesticMove !== undefined) {
        game.model.domesticMoves[effect.domesticMove].cashPaid = crowns(actual);
      }
      return actual;
    }
    case 'repayDebt': {
      const actual = effect.amount * demandScale(snapshot, plan, 'treasury', 'cash');
      moveResource(game.model, 'treasury', 'cash', -actual);
      moveResource(game.model, 'external', 'cash', actual);
      game.model.debt = crowns(game.model.debt - actual);
      return actual;
    }
    case 'trade': {
      const sellerScale = demandScale(snapshot, plan, effect.from, effect.resource);
      const buyerScale = demandScale(snapshot, plan, effect.to, 'cash');
      const actual = effect.amount * Math.min(sellerScale, buyerScale);
      const cash = tradeCashAmount(effect, actual);
      moveResource(game.model, effect.from, effect.resource, -actual);
      moveResource(game.model, effect.to, effect.resource, actual);
      moveResource(game.model, effect.to, 'cash', -cash);
      moveResource(game.model, effect.from, 'cash', cash);
      if (effect.resource === 'food') {
        recordGrainShipment(game, effect.from, effect.to, personMonths(actual), cash);
      }
      return actual;
    }
    case 'budget':
      game.model.budget = { ...effect.value };
      game.model.debt = crowns(game.model.debt + effect.debtDelta);
      return 0;
    case 'event':
    case 'population-transfer':
    case 'population-transition':
    case 'population-state':
    case 'population-delta':
      return 0;
  }
}

export function applyAccumulatedDeltas(game: Game, deltas: Map<string, number>): void {
  for (const [key, amount] of deltas) {
    const [cellId, field] = key.split(':') as [string, MutableField];
    const cell = game.model.cells[Number(cellId)];
    // Dynamic settlement is the single runtime escape hatch: field/effect compatibility
    // is checked before settlement, and the registry reapplies bounds here.
    (cell as unknown as Record<MutableField, number>)[field] = constrainMapxelFieldValue(
      field,
      cell[field] + amount,
    );
  }
}
