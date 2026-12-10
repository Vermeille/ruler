import type { DeepReadonly, DomesticMove, Effect, Model } from '../types';
import { crowns, crownsPerPerson, people } from '../units';

export const domesticMoveKey = (tick: number, entry: number) => `move:${tick}:${entry}`;
export const movingCashClaim = (move: DeepReadonly<DomesticMove>) => crowns(move.count * move.cashPerPerson);

export function recordDomesticMove(model: Model, snapshot: DeepReadonly<Model>,
  effect: Extract<Effect, { kind: 'population-transfer' }>, actual: number): number {
  const origin = snapshot.cells[effect.from];
  const perPerson = origin.population > 0 ? Math.max(0, origin.cash) / origin.population : 0;
  return model.domesticMoves.push({
    from: effect.from, to: effect.to, group: effect.group, count: people(actual),
    cashPerPerson: crownsPerPerson(perPerson), cashPaid: crowns(0),
  }) - 1;
}
