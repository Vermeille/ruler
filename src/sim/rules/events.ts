import type { Effect, Mapxel, Rule } from '../types';
import { isLand, read } from './helpers';

type EventField = 'crime' | 'pollution' | 'foodSecurity' | 'waterStress' | 'happiness' | 'health';
type EventThreshold = Readonly<{
  property: string;
  field: EventField;
  label: string;
  direction: 'above' | 'below';
  warning: number;
  critical: number;
}>;

export const EVENT_THRESHOLDS = {
  repeatAfterMonths: 6,
  monitors: [
    { property: 'society.crime', field: 'crime', label: 'Safety penalty from crime pressure', direction: 'above', warning: 0.35, critical: 0.5 },
    { property: 'environment.pollution', field: 'pollution', label: 'Pollution', direction: 'above', warning: 0.3, critical: 0.5 },
    { property: 'economy.foodSecurity', field: 'foodSecurity', label: 'Food access', direction: 'below', warning: 0.85, critical: 0.6 },
    { property: 'environment.waterStress', field: 'waterStress', label: 'Water stress', direction: 'above', warning: 0.3, critical: 0.6 },
    { property: 'society.happiness', field: 'happiness', label: 'Wellbeing', direction: 'below', warning: 0.55, critical: 0.35 },
    { property: 'health.access', field: 'health', label: 'Health access', direction: 'below', warning: 0.5, critical: 0.3 },
  ] satisfies readonly EventThreshold[],
} as const;

function triggeredLevel(
  monitor: EventThreshold,
  value: number,
): { level: 'WARNING' | 'CRITICAL'; threshold: number } | undefined {
  if (monitor.direction === 'above') {
    if (value >= monitor.critical) return { level: 'CRITICAL', threshold: monitor.critical };
    if (value >= monitor.warning) return { level: 'WARNING', threshold: monitor.warning };
  } else {
    if (value <= monitor.critical) return { level: 'CRITICAL', threshold: monitor.critical };
    if (value <= monitor.warning) return { level: 'WARNING', threshold: monitor.warning };
  }
  return undefined;
}

function thresholdKey(cell: Mapxel, property: string, level: string): string {
  return `threshold:${cell.id}:${property}:${level}`;
}

/** Structured alerts are deterministic observations; they never alter simulation state. */
// [I] EVENT-THRESHOLDS1
// [I] EVENT-CRIME1
// [I] EVENT-POLLUTION1
// [I] EVENT-FOOD1
// [I] EVENT-WATER1
// [I] EVENT-WELLBEING1
// [I] EVENT-HEALTH1
export const eventRule: Rule = {
  id: 'stories.events',
  direction: 'mapxel-to-mapxel',
  phase: 'events',
  description: 'Deterministic property thresholds create structured alerts without changing world state.',
  run({ model, lastEvents }) {
    const effects: Effect[] = [];
    for (const cell of model.cells) {
      if (!isLand(cell)) continue;

      for (const monitor of EVENT_THRESHOLDS.monitors) {
        const value = cell[monitor.field];
        const trigger = triggeredLevel(monitor, value);
        if (!trigger) continue;

        const key = thresholdKey(cell, monitor.property, trigger.level);
        const lastTriggered = lastEvents[key] ?? -EVENT_THRESHOLDS.repeatAfterMonths;
        if (model.tick - lastTriggered < EVENT_THRESHOLDS.repeatAfterMonths) continue;

        const thresholdPercent = Math.round(trigger.threshold * 100);
        const valuePercent = Math.round(value * 100);
        const relation = monitor.direction === 'above' ? 'above' : 'below';
        const message = `${monitor.label} in ${cell.name} is ${relation} ${thresholdPercent}% (${valuePercent}% measured).`;
        effects.push({
          kind: 'event',
          key,
          event: {
            place: cell.name,
            property: monitor.property,
            value,
            level: trigger.level,
            message,
          },
          evidence: {
            title: message,
            detail: `${monitor.property} crossed its ${trigger.level.toLowerCase()} alert threshold of ${trigger.threshold}.`,
            cells: [cell.id],
            reads: [read(cell, monitor.field, monitor.label)],
          },
        });
      }
    }
    return effects;
  },
};
