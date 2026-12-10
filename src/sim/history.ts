import { measureHarvest } from './harvest-mandate';
import { totalCouncilAccounts } from './foundations';
import { summarize } from './math';
import type { Game, History, StepCache } from './types';
import { foodMassKg, kilograms, MONTHLY_STAPLE_KG, people } from './units';

/** Snapshot settled measurements. Observers cannot change the world or its next step. */
export function recordMonth(game: Pick<Game, 'model' | 'scenario' | 'foodShipments'>, startingPeople?: StepCache): History {
  const entry: History = { tick: game.model.tick, summary: summarize(game.model) };
  if (game.model.society === 'agrarian' && startingPeople) {
    let harvested = 0, eaten = 0, missed = 0, births = 0;
    for (const cell of game.model.cells) {
      harvested += foodMassKg(cell.foodMade);
      eaten += foodMassKg(cell.foodUsed);
      missed += Math.max(0, startingPeople.peopleByCell[cell.id].population * MONTHLY_STAPLE_KG - foodMassKg(cell.foodUsed));
      if (game.model.tick % 12 === 0) for (const group of game.model.populationGroups[cell.id]) {
        if (group.age === 0 && group.lifeStage === 'child') births += group.count;
      }
    }
    entry.grain = { harvestedKg: kilograms(harvested), eatenKg: kilograms(eaten), missedKg: kilograms(missed),
      carriedKg: kilograms(game.foodShipments.reduce((sum, load) => sum + foodMassKg(load.amount), 0)), births: people(births) };
  }
  if (game.model.society === 'foundations' && game.model.tick > 0) entry.council = totalCouncilAccounts(game.model.cells);
  if (game.scenario) entry.harvest = measureHarvest(game, game.scenario, startingPeople);
  return entry;
}
