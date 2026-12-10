import { clamp } from '../math';
import { resolveStepCache } from '../step-cache';
import type { DeepReadonly, Model, PopulationGroup, Rule, StepCache } from '../types';
import { changeToward, delta, isLand, read } from '../rules/helpers';
import { crownsPerPerson, incidents } from '../units';
import { patrolCoverage } from '../patrols';

/**
 * Contributions are shares of a resident's safety-need value removed by crime pressure.
 * At a full input, each coefficient is the number of percentage points added to that penalty.
 */
export const CRIME_PRESSURE_CALIBRATION = {
  baselinePenaltyShare: 0.11,
  penaltyAtFullPovertyShare: 0.3,
  penaltyAtFullRelativeWealthGap: 0.24,
  penaltyAtFullUnemploymentShare: 0.3,
  reliefAtFullPoliceFunding: 0.3,
  reliefAtFullWelfareFunding: 0.09,
  minimumPenaltyShare: 0.015,
  maximumPenaltyShare: 0.7,
  monthlyConvergence: 0.12,
} as const;

const POVERTY_RESERVE_REFERENCE = crownsPerPerson(24);
const LOCAL_WEALTH_GAP_REFERENCE = crownsPerPerson(40);

function groupPoverty(group: DeepReadonly<PopulationGroup>): number {
  return clamp((POVERTY_RESERVE_REFERENCE - group.wealth) / POVERTY_RESERVE_REFERENCE);
}

function localCrimePressure(
  model: DeepReadonly<Model>,
  cache: DeepReadonly<StepCache>,
  cellId: number,
  police: number,
  welfare: number,
): {
  target: number;
  wealth: number;
  neighborWealth: number;
  unemployment: number;
} {
  const groups = model.populationGroups[cellId];
  const people = cache.peopleByCell[cellId];
  const unemployment = people.adultPopulation > 0 ? 1 - people.employmentRate : 0;

  const poverty = people.population > 0
    ? groups.reduce((sum, group) => sum + group.count * groupPoverty(group), 0) / people.population
    : 0;
  const wealth = people.averageWealth;
  const neighbors = model.neighbors[cellId].filter(id => model.cells[id].biome !== 'water');
  const neighborWealth = neighbors.length > 0
    ? neighbors.reduce((sum, id) => sum + cache.peopleByCell[id].averageWealth, 0) / neighbors.length
    : wealth;
  const inequality = clamp((neighborWealth - wealth) / LOCAL_WEALTH_GAP_REFERENCE);
  const targetSafetyPenaltyShare = clamp(
    CRIME_PRESSURE_CALIBRATION.baselinePenaltyShare
      + poverty * CRIME_PRESSURE_CALIBRATION.penaltyAtFullPovertyShare
      + inequality * CRIME_PRESSURE_CALIBRATION.penaltyAtFullRelativeWealthGap
      + unemployment * CRIME_PRESSURE_CALIBRATION.penaltyAtFullUnemploymentShare
      - police * CRIME_PRESSURE_CALIBRATION.reliefAtFullPoliceFunding
      - welfare * CRIME_PRESSURE_CALIBRATION.reliefAtFullWelfareFunding,
    CRIME_PRESSURE_CALIBRATION.minimumPenaltyShare,
    CRIME_PRESSURE_CALIBRATION.maximumPenaltyShare,
  );

  return { target: targetSafetyPenaltyShare, wealth, neighborWealth, unemployment };
}

function vulnerableResident(groups: DeepReadonly<PopulationGroup[]>) {
  let best: DeepReadonly<PopulationGroup> | undefined, highest = -1;
  for (const group of groups) {
    const pressure = groupPoverty(group) + Number(group.lifeStage === 'adult' && !group.employed);
    if (pressure > highest || (pressure === highest && best && group.id < best.id)) {
      best = group;
      highest = pressure;
    }
  }
  return best;
}

/** Crime pressure is a safety-need penalty share, not a crime count, probability, or rate. */
// [I] CRIME-METRIC1
// [I] CRIME-CALIBRATION1
// [I] CRIME-POVERTY1
// [I] CRIME-UNEMPLOYMENT1
// [I] CRIME-INEQUALITY1
// [I] CRIME-POLICE1
// [I] CRIME-WELFARE1
// [I] CRIME-ADJUST1
export const populationCrimeRule: Rule = {
  id: 'population.crime',
  direction: 'people-to-mapxel',
  phase: 'behavior',
  description: 'Resident circumstances set the share of safety-need value lost to crime pressure; police and welfare reduce that penalty.',
  run({ model, cache }) {
    const peopleCache = resolveStepCache(model, cache);
    return model.cells.flatMap(cell => {
      if (cell.biome === 'water' || peopleCache.peopleByCell[cell.id].population <= 0) return [];
      const pressure = localCrimePressure(model, peopleCache, cell.id, patrolCoverage(cell.patrolHours, peopleCache.peopleByCell[cell.id].population),
        model.policy.spending.welfare * model.budget.funding);
      const shouldExplain = Math.abs(pressure.target - cell.crime) > 0.06
        && model.tick % 3 === 0;
      const representative = shouldExplain && vulnerableResident(model.populationGroups[cell.id]);
      const evidence = shouldExplain
        ? {
            title: `${cell.name}: crime pressure ${pressure.target > cell.crime ? 'rises' : 'recedes'}`,
            detail: `Resident circumstances imply a ${(pressure.target * 100).toFixed(0)}% safety-need penalty from crime pressure. At the start of the month, reserves averaged ₡${pressure.wealth.toFixed(1)} per resident locally and ₡${pressure.neighborWealth.toFixed(1)} in neighboring places. ${(pressure.unemployment * 100).toFixed(0)}% of working-age residents were unemployed.`,
            cells: [cell.id],
            reads: [read(cell, 'patrolHours', 'Paid officer-hours on patrol this month'), ...(representative ? [
              { cell: cell.id, group: representative.id, field: 'wealth' as const, label: 'At-risk group reserves' },
              { cell: cell.id, group: representative.id, field: 'employed' as const, label: 'At-risk group employment' },
            ] : [])],
            parents: model.budget.funding > 0 ? ['policy:spending:welfare'] : [],
          }
        : undefined;
      return [changeToward(cell, 'crime', pressure.target, CRIME_PRESSURE_CALIBRATION.monthlyConvergence, evidence)];
    });
  },
};

// Scenario calibration: at maximum ambient crime pressure, 20 theft attempts per 1,000 resident-months.
const ATTEMPTS_PER_RESIDENT_MONTH_AT_FULL_PRESSURE = 0.02;
function incidentCount(expected: number, draw: number) {
  const whole = Math.floor(expected);
  return whole + Number(draw < expected - whole);
}

// [I] CRIME-ATTEMPTS1
export const theftAttemptsRule: Rule = {
  id: 'crime.theft-attempts', direction: 'people-to-mapxel', phase: 'fiscal',
  description: 'Local hardship and the number of residents exposed determine how many thefts are attempted.',
  run({ model, cache, random }) {
    const people = resolveStepCache(model, cache);
    return model.cells.filter(isLand).flatMap(cell => {
      const population = people.peopleByCell[cell.id].population;
      const pressure = localCrimePressure(model, people, cell.id, 0, 0);
      const expected = population * pressure.target * ATTEMPTS_PER_RESIDENT_MONTH_AT_FULL_PRESSURE;
      const attempts = incidentCount(expected, random(cell.id, 'theft-attempts'));
      if (!attempts) return [];
      const resident = vulnerableResident(model.populationGroups[cell.id]);
      return [delta(cell, 'theftAttempts', incidents(attempts), {
        title: `Theft attempts in ${cell.name}`,
        detail: `${attempts} thefts were attempted among ${Math.round(population)} residents. Local circumstances implied ${expected.toFixed(2)} expected attempts this month.`,
        cells: [cell.id], reads: resident ? [{ cell: cell.id, group: resident.id, field: 'wealth', label: 'Resident reserves (crowns/person)' },
          { cell: cell.id, group: resident.id, field: 'employed', label: 'Resident employment' }] : [],
      })];
    });
  },
};

// [I] CRIME-INTERCEPT1
export const localTheftsRule: Rule = {
  id: 'crime.local-thefts', direction: 'mapxel-to-mapxel', phase: 'patrol',
  description: 'Patrol coverage determines how many recorded theft attempts officers intercept.',
  run({ model, random }) {
    return model.cells.filter(cell => cell.theftAttempts > 0).map(cell => {
      const attempts = cell.theftAttempts;
      // At full service, half of attempted thefts are within reach of an officer.
      const prevented = incidentCount(attempts * 0.5 * patrolCoverage(cell.patrolHours, cell.population), random(cell.id, 'within-patrol-reach'));
      const evidence = { title: `Theft report from ${cell.name}`,
        detail: `There were ${attempts} attempted thefts. Officers intercepted ${prevented} during ${cell.patrolHours.toFixed(1)} hours on patrol. ${attempts - prevented} thefts were completed.`,
        cells: [cell.id], reads: [read(cell, 'theftAttempts', 'Recorded attempts this month'), read(cell, 'patrolHours', 'Paid officer-hours on patrol this month')] };
      return delta(cell, 'theftsPrevented', incidents(prevented), evidence);
    });
  },
};

// [I] CRIME-OBSERVATION1
export const observedSafetyRule: Rule = {
  id: 'crime.observed-safety', direction: 'mapxel-to-mapxel', phase: 'society',
  description: 'Local safety expectations adjust to thefts completed per resident this month.',
  run({ model, cache }) {
    const people = resolveStepCache(model, cache).peopleByCell;
    return model.cells.filter(isLand).map(cell => {
      const residents = people[cell.id].population;
      const completed = cell.theftAttempts - cell.theftsPrevented;
      const target = residents > 0 ? clamp(completed / (residents * ATTEMPTS_PER_RESIDENT_MONTH_AT_FULL_PRESSURE)) : 0;
      const evidence = cell.theftAttempts > 0 ? { title: `Residents assess safety in ${cell.name}`,
        detail: `${completed} thefts were completed among ${Math.round(residents)} residents this month.`,
        cells: [cell.id], reads: [read(cell, 'theftAttempts', 'Thefts attempted this month'),
          read(cell, 'theftsPrevented', 'Thefts intercepted this month')] } : undefined;
      return changeToward(cell, 'crime', target, CRIME_PRESSURE_CALIBRATION.monthlyConvergence, evidence);
    });
  },
};
