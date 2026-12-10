import { crownsPerPatrolHour } from './units';

/** Existing public procurement pays local workers 72% and suppliers outside the cell the remainder. */
export const LOCAL_SERVICE_PAY_SHARE = 0.72;
/** Scenario assumptions, including wages, equipment and supplies. */
export const PATROL_COST_PER_HOUR = crownsPerPatrolHour(0.5);
export const PATROL_PAY_PER_HOUR = crownsPerPatrolHour(PATROL_COST_PER_HOUR * LOCAL_SERVICE_PAY_SHARE);

/** Two officer-hours per resident-month correspond to the existing full service allocation. */
export function patrolCoverage(hours: number, residents: number): number {
  return residents > 0 ? Math.min(1, hours * PATROL_COST_PER_HOUR / residents) : 0;
}
