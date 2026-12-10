import { SECTORS, type DeepReadonly, type Model, type PopulationGroup, type Sector } from '../types';
import { crowns, people, type Crowns, type People } from '../units';

/** Residents and money that actually changed place this month. Keep both directions on a road. */
export function domesticMovementAt(model: DeepReadonly<Model>, cell: number) {
  const routes = new Map<string, { from: number; to: number; residents: People; due: Crowns; paid: Crowns }>();
  let arrived = 0, left = 0, received = 0, sent = 0;
  for (const move of model.domesticMoves) {
    if (move.from !== cell && move.to !== cell) continue;
    if (move.to === cell) { arrived += move.count; received += move.cashPaid; }
    else { left += move.count; sent += move.cashPaid; }
    const key = `${move.from}:${move.to}`;
    const route = routes.get(key) ?? { from: move.from, to: move.to, residents: people(0), due: crowns(0), paid: crowns(0) };
    route.residents = people(route.residents + move.count);
    route.due = crowns(route.due + move.count * move.cashPerPerson);
    route.paid = crowns(route.paid + move.cashPaid);
    routes.set(key, route);
  }
  return { arrived: people(arrived), left: people(left), received: crowns(received), sent: crowns(sent), routes: [...routes.values()] };
}

export function populationOf(model: DeepReadonly<Model>, cell: number): number {
  let total = 0;
  for (const group of model.populationGroups[cell]) total += group.count;
  return total;
}

function weighted(model: DeepReadonly<Model>, cell: number, value: (group: DeepReadonly<PopulationGroup>) => number): number {
  let total = 0;
  let sum = 0;
  for (const group of model.populationGroups[cell]) {
    total += group.count;
    sum += group.count * value(group);
  }
  return total > 0 ? sum / total : 0;
}

export const approvalOf = (model: DeepReadonly<Model>, cell: number) => weighted(model, cell, group => group.approval);
export const wellbeingOf = (model: DeepReadonly<Model>, cell: number) => weighted(model, cell, group => group.wellbeing);
export const educationOf = (model: DeepReadonly<Model>, cell: number) => weighted(model, cell, group => group.education);
export const healthOf = (model: DeepReadonly<Model>, cell: number) => weighted(model, cell, group => group.health);
export const averageWealthOf = (model: DeepReadonly<Model>, cell: number) => weighted(model, cell, group => group.wealth);
export const childrenShareOf = (model: DeepReadonly<Model>, cell: number) => weighted(model, cell, group => Number(group.lifeStage === 'child'));
export const seniorShareOf = (model: DeepReadonly<Model>, cell: number) => weighted(model, cell, group => Number(group.lifeStage === 'senior'));

export function employmentOf(model: DeepReadonly<Model>, cell: number): number {
  let adults = 0;
  let employed = 0;
  for (const group of model.populationGroups[cell]) {
    if (group.lifeStage !== 'adult') continue;
    adults += group.count;
    if (group.employed) employed += group.count;
  }
  return adults > 0 ? employed / adults : 0;
}

/** Employed adult occupational composition. This is the source of truth behind legacy mapxel sector shares. */
export function occupationSharesOf(model: DeepReadonly<Model>, cell: number): Record<Sector, number> {
  const totals: Record<Sector, number> = {
    agriculture: 0,
    manufacturing: 0,
    services: 0,
    sports: 0,
  };
  let workers = 0;
  for (const group of model.populationGroups[cell]) {
    if (group.lifeStage !== 'adult' || !group.employed || group.occupation === null) continue;
    workers += group.count;
    totals[group.occupation] += group.count;
  }
  if (workers <= 0) {
    return Object.fromEntries(SECTORS.map(sector => [sector, model.cells[cell][sector]])) as Record<Sector, number>;
  }
  for (const sector of SECTORS) totals[sector] /= workers;
  return totals;
}

export function occupationShareOf(model: DeepReadonly<Model>, cell: number, sector: Sector): number {
  return occupationSharesOf(model, cell)[sector];
}
