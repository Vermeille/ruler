import type { Game } from '../sim/types';
import { t } from '../i18n';
import { policyActionText } from './panel-text';
import { scopeCells } from '../sim/policy';
import { formatMonth, formatNumber, formatRationCoverage } from './format';

/** Report physical outcomes over the mandate, including shortages that have since passed. */
export function harvestReport(game: Game): string[] {
  const district = game.scenario;
  if (!district) return [];
  const opening = game.history[0].harvest!;
  const last = game.history[game.history.length - 1].harvest!;
  let shortfallKg = 0, importsKg = 0, cropKg = 0;
  let worst: { cell: number; fraction: number; tick: number } | undefined;
  for (const { tick, harvest } of game.history) {
    if (!harvest || !tick) continue;
    shortfallKg += Math.max(0, harvest.requiredKg - harvest.eatenKg);
    importsKg += harvest.importedKg;
    cropKg += harvest.harvestedKg;
    if (harvest.leastFed && (!worst || harvest.leastFed.fraction < worst.fraction)) worst = { ...harvest.leastFed, tick };
  }
  const lines = [
    t(
      'The {1} district opened with {2} kg in its granaries and closed with {3} kg. Farmers harvested {4} kg over the mandate and {5} kg arrived from beyond the district.',
      game.model.cells[district.town].name, formatNumber(opening.storedKg), formatNumber(last.storedKg), formatNumber(cropKg), formatNumber(importsKg),
    ),
    t('Grain missing from residents’ rations totaled {1} kg over {2} months.', formatNumber(shortfallKg), formatNumber(game.model.tick)),
  ];
  if (worst && worst.fraction < 1 - 1e-10) {
    lines.push(t(
      'The lowest monthly ration was in {1} in {2}. Residents there received {3} of their staple requirement.',
      game.model.cells[worst.cell].name, formatMonth(worst.tick), formatRationCoverage(worst.fraction),
    ));
  } else if (worst) lines.push(t('Every inhabited part of the district received its full ration each month.'));
  const inside = new Set(district.cells);
  let roadSpending = 0;
  let lastGrant: Game['actionLog'][number] | undefined;
  for (const decision of game.actionLog) {
    const action = decision.action;
    if (!('scope' in action) || !scopeCells(game.model, action.scope).some(cell => inside.has(cell))) continue;
    if (action.type === 'invest' && action.project === 'transport') roadSpending += action.amount;
    if (action.type === 'subsidy' && action.sector === 'agriculture') lastGrant = decision;
  }
  if (roadSpending > 0) lines.push(t('The government spent ₡{1} on transport projects serving the district, including their approaches.', formatNumber(roadSpending)));
  if (lastGrant) lines.push(t(
    'The latest farm grant decision affecting the district was recorded in {1}. {2}.',
    formatMonth(lastGrant.tick), policyActionText(lastGrant.action, game.model),
  ));
  return lines;
}
