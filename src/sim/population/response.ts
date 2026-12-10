import type { DeepReadonly, Effect, Evidence, Mapxel, Model, PopulationGroup, PopulationStateField, Rule, StepCache } from '../types';

type Group = DeepReadonly<PopulationGroup>;
export type Place = DeepReadonly<Mapxel>;
export type Reaction = (group: Group, place: Place, model: DeepReadonly<Model>, cache?: DeepReadonly<StepCache>) => number;
export type ResponseEvidence = (group: Group, place: Place, change: number, model: DeepReadonly<Model>) => Evidence | undefined;

/** Every cohort experiences the same monthly step. Each rule changes one named field. */
export function cohortResponse(
  id: string, direction: Rule['direction'], phase: Rule['phase'], description: string,
  field: PopulationStateField, change: Reaction, evidence?: ResponseEvidence,
): Rule {
  return {
    id, direction, phase, description,
    run({ model, cache }) {
      const effects: Effect[] = [];
      for (const place of model.cells) {
        for (const group of model.populationGroups[place.id]) {
          const value = change(group, place, model, cache);
          if (Math.abs(value) <= 1e-12) continue;
          effects.push({
            kind: 'population-state', cell: place.id, group: group.id, amount: group.count,
            change: { [field]: value }, evidence: evidence?.(group, place, value, model),
          });
        }
      }
      return effects;
    },
  };
}
