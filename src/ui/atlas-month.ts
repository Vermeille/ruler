import { t } from '../i18n';
import { cropWaterAvailability } from '../sim/rules/weather';
import type { Game } from '../sim/types';
import { foodMassKg } from '../sim/units';
import { formatNumber, formatRationCoverage } from './format';

export type AtlasSection = 'Land & water' | 'Harvest & trade';

export interface AtlasNote {
  cell: number;
  section: AtlasSection;
  title: string;
  detail: string;
}

export interface AtlasMonth {
  tick: number;
  note?: AtlasNote;
  transition?: { previous: Game; current: Game; startedAt: number; durationMs: number };
}

type Change = {
  cell: number;
  kind: 'soil' | 'snow' | 'harvest' | 'rations';
  before: number;
  after: number;
  score: number;
};

/** Choose one observed development, with thresholds for changes worth interrupting the overview. */
export function atlasNote(previous: Game, current: Game): AtlasNote | undefined {
  const firstMonth = previous.model.tick === 0;
  let best: Change | undefined;
  let firstHarvest = { cell: 0, kg: 0 };

  function consider(cell: number, kind: Change['kind'], before: number, after: number, score: number): void {
    if (!best || score > best.score) best = { cell, kind, before, after, score };
  }

  for (const cell of current.model.cells) {
    if (cell.biome === 'water') continue;
    const before = previous.model.cells[cell.id];
    const harvestKg = foodMassKg(cell.foodMade);
    const previousHarvestKg = foodMassKg(before.foodMade);
    if (firstMonth && harvestKg > firstHarvest.kg) firstHarvest = { cell: cell.id, kg: harvestKg };

    const cropWaterChange = Math.abs(cropWaterAvailability(cell) - cropWaterAvailability(before));
    if (cropWaterChange >= 0.2 && (harvestKg > 0 || previousHarvestKg > 0)) {
      consider(cell.id, 'soil', before.soilWaterMm, cell.soilWaterMm, cropWaterChange);
    }

    const snowChange = Math.abs(cell.snowpackMm - before.snowpackMm);
    if (snowChange >= 20) {
      consider(cell.id, 'snow', before.snowpackMm, cell.snowpackMm, Math.min(0.65, snowChange / 100));
    }

    // Opening harvest and ration figures are defaults. The first observations arrive at settlement.
    if (firstMonth) continue;
    const harvestChange = Math.abs(harvestKg - previousHarvestKg);
    if (harvestChange >= 500) {
      const share = harvestChange / Math.max(harvestKg, previousHarvestKg);
      if (share >= 0.25) consider(cell.id, 'harvest', previousHarvestKg, harvestKg, share * 0.65);
    }

    const rationChange = Math.abs(cell.foodSecurity - before.foodSecurity);
    if (cell.population > 0 && before.population > 0 && rationChange >= 0.15) {
      consider(cell.id, 'rations', before.foodSecurity, cell.foodSecurity, rationChange * 1.15);
    }
  }

  if (!best) return firstHarvest.kg > 0 ? {
    cell: firstHarvest.cell,
    section: 'Harvest & trade',
    get title() { return t('First recorded harvest'); },
    get detail() { return t('{1} kg of grain', formatNumber(firstHarvest.kg)); },
  } : undefined;

  const { cell, kind, before, after } = best;
  const increased = after > before;
  // The atlas keeps this note until the next month, so render its text in the active locale.
  const change = () => `${formatNumber(before)} → ${formatNumber(after)}`;
  switch (kind) {
    case 'soil': return {
      cell, section: 'Land & water',
      get title() { return increased ? t('Fields gained moisture') : t('Fields dried out'); },
      get detail() { return t('{1} mm of root-zone water', change()); },
    };
    case 'snow': return {
      cell, section: 'Land & water',
      get title() { return increased ? t('Snowpack grew') : t('Snowpack shrank'); },
      get detail() { return t('{1} mm snow water equivalent', change()); },
    };
    case 'harvest': return {
      cell, section: 'Harvest & trade',
      get title() { return increased ? t('Harvest rose') : t('Harvest fell'); },
      get detail() { return t('{1} kg of grain', change()); },
    };
    case 'rations': return {
      cell, section: 'Harvest & trade',
      get title() { return increased ? t('Meals improved') : t('Meals fell short'); },
      get detail() { return t('{1} → {2} of food needs met', formatRationCoverage(before), formatRationCoverage(after)); },
    };
  }
}
