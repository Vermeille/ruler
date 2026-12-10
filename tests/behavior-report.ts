import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  type BehaviorMapMetric,
  type BehaviorLocalMetric,
  type BehaviorRun,
  localBehaviorDeltas,
} from './behavior-harness';
import { SUMMARY_METRIC_UNIT_TAGS } from '../src/sim/types';
import { UNIT_DISPLAY_NAMES, type UnitTag } from '../src/sim/units';

export type BehaviorReportScope = Readonly<{
  cellIds: readonly number[];
  label: string;
  metrics: readonly BehaviorLocalMetric[];
}>;
export type BehaviorReportEntry = Readonly<{ name: string; run: BehaviorRun; scope: BehaviorReportScope }>;

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]!));

const fmt = (value: number) => {
  if (!Number.isFinite(value)) return '—';
  const magnitude = Math.abs(value);
  if (magnitude >= 1e6) return value.toExponential(2);
  if (magnitude >= 1000) return value.toFixed(0);
  if (magnitude >= 10) return value.toFixed(2);
  return value.toPrecision(3);
};

const LOCAL_UNIT_TAGS = {
  approval: SUMMARY_METRIC_UNIT_TAGS.approval,
  happiness: SUMMARY_METRIC_UNIT_TAGS.happiness,
  crime: SUMMARY_METRIC_UNIT_TAGS.crime,
  foodSecurity: SUMMARY_METRIC_UNIT_TAGS.foodSecurity,
  population: SUMMARY_METRIC_UNIT_TAGS.population,
  wealth: SUMMARY_METRIC_UNIT_TAGS.wealth,
  employment: SUMMARY_METRIC_UNIT_TAGS.employment,
  pollution: SUMMARY_METRIC_UNIT_TAGS.pollution,
  output: SUMMARY_METRIC_UNIT_TAGS.output,
  health: SUMMARY_METRIC_UNIT_TAGS.health,
  education: SUMMARY_METRIC_UNIT_TAGS.education,
  price: SUMMARY_METRIC_UNIT_TAGS.price,
  food: SUMMARY_METRIC_UNIT_TAGS.food,
  starvationDeaths: SUMMARY_METRIC_UNIT_TAGS.starvationDeaths,
  residentHealth: 'index',
  infrastructure: 'index',
} as const satisfies Record<BehaviorLocalMetric, UnitTag>;
const MAP_UNIT_TAGS = LOCAL_UNIT_TAGS satisfies Record<BehaviorMapMetric, UnitTag>;

function metricLabel(metric: BehaviorLocalMetric): string {
  if (metric === 'health') return 'health access';
  if (metric === 'crime') return 'safety-need penalty from crime pressure';
  if (metric === 'residentHealth') return 'resident health';
  if (metric === 'foodSecurity') return 'food security';
  if (metric === 'starvationDeaths') return 'starvation deaths';
  if (metric === 'happiness') return 'wellbeing';
  return metric.replace(/[A-Z]/g, letter => ` ${letter.toLowerCase()}`);
}

function localDeltas(entry: BehaviorReportEntry, metric: BehaviorLocalMetric): number[] {
  return localBehaviorDeltas(entry.run, entry.scope.cellIds, metric);
}

function sparkline(entry: BehaviorReportEntry, metric: BehaviorLocalMetric, values: readonly number[]): string {
  const width = 220, height = 52, pad = 4;
  const max = Math.max(1e-12, ...values.map(Math.abs));
  const x = (index: number) => pad + index * (width - 2 * pad) / Math.max(1, values.length - 1);
  const y = (value: number) => height / 2 - value / max * (height / 2 - pad);
  const points = values.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  const unit = UNIT_DISPLAY_NAMES[LOCAL_UNIT_TAGS[metric]];
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" role="img" aria-label="Monthly local change in ${escapeHtml(metricLabel(metric))} for ${escapeHtml(entry.scope.label)}, ${escapeHtml(unit)}">
    <line x1="0" y1="${height / 2}" x2="${width}" y2="${height / 2}" class="zero"/>
    <polyline points="${points}" fill="none" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

function trajectoryChart(entry: BehaviorReportEntry, metric: BehaviorLocalMetric): string {
  const unit = UNIT_DISPLAY_NAMES[LOCAL_UNIT_TAGS[metric]];
  const label = metricLabel(metric);
  const deltas = localDeltas(entry, metric);
  let min = Math.min(0, ...deltas), max = Math.max(0, ...deltas);
  if (min === max) {
    min = -1e-12;
    max = 1e-12;
  }
  const span = Math.max(1e-12, max - min);
  const width = 560, height = 150, px = 34, py = 18;
  const x = (index: number) => px + index * (width - 2 * px) / Math.max(1, deltas.length - 1);
  const y = (value: number) => height - py - (value - min) / span * (height - 2 * py);
  const points = deltas.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  return `<div class="trajectory"><div class="chart-title">Δ ${escapeHtml(label)} <span class="unit">(${escapeHtml(unit)})</span></div>
    <svg viewBox="0 0 ${width} ${height}">
      <line x1="${px}" y1="${y(0)}" x2="${width - px}" y2="${y(0)}" class="zero"/>
      <polyline class="local-delta" points="${points}" fill="none"/>
      <text x="4" y="${py + 4}">${fmt(max)}</text><text x="4" y="${height - py}">${fmt(min)}</text>
      <text x="${px}" y="${height - 2}">month 1</text>
      <text x="${width - px}" y="${height - 2}" text-anchor="end">month ${deltas.length}</text>
    </svg></div>`;
}

function heatColor(value: number, max: number): string {
  if (max <= 1e-12) return 'rgb(241 245 249)';
  const strength = Math.min(1, Math.abs(value) / max);
  const fade = Math.round(245 - strength * 125);
  return value >= 0 ? `rgb(${fade} 245 ${fade})` : `rgb(245 ${fade} ${fade})`;
}

function map(entry: BehaviorReportEntry, field: BehaviorMapMetric, month: number): string {
  const unit = UNIT_DISPLAY_NAMES[MAP_UNIT_TAGS[field]];
  const label = metricLabel(field);
  const index = month - 1;
  const baseline = entry.run.baseline[index].map;
  const perturbed = entry.run.perturbed[index].map;
  const deltas = baseline.map((cell, i) => perturbed[i][field] - cell[field]);
  const max = Math.max(1e-12, ...deltas.map(Math.abs));
  const width = Math.max(...baseline.map(cell => cell.x)) + 1;
  const height = Math.max(...baseline.map(cell => cell.y)) + 1;
  const cells = baseline.map((cell, i) => {
    const delta = deltas[i];
    const fill = cell.biome === 'water' ? 'rgb(219 234 254)' : heatColor(delta, max);
    const affected = entry.scope.cellIds.includes(cell.id);
    return `<rect x="${cell.x}" y="${cell.y}" width=".94" height=".94" fill="${fill}"${affected ? ' stroke="#111827" stroke-width=".025"' : ''}>
      <title>${escapeHtml(cell.biome)} · Δ ${escapeHtml(label)} ${fmt(delta)} ${escapeHtml(unit)}</title></rect>`;
  }).join('');
  return `<div class="map-card"><div><b>Month ${month}</b> · max |Δ ${escapeHtml(label)}| ${fmt(max)} ${escapeHtml(unit)}</div>
    <svg class="map" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet">${cells}</svg></div>`;
}

function responseTable(entry: BehaviorReportEntry): string {
  return entry.scope.metrics.map(metric => {
    const unit = UNIT_DISPLAY_NAMES[LOCAL_UNIT_TAGS[metric]];
    const deltas = localDeltas(entry, metric);
    const peak = Math.max(...deltas.map(Math.abs));
    const peakMonth = peak === 0 ? null : deltas.findIndex(delta => Math.abs(delta) === peak) + 1;
    const checkpoints = [0, 2, 5, 11].map(index => deltas[index]);
    return `<tr><td><b>${escapeHtml(metricLabel(metric))}</b> <span class="unit">(${escapeHtml(unit)})</span></td>
      ${checkpoints.map(value => `<td>${fmt(value)} ${escapeHtml(unit)}</td>`).join('')}
      <td>${peakMonth === null ? 'No measurable change' : `${fmt(deltas[peakMonth - 1])} ${escapeHtml(unit)} · month ${peakMonth}`}</td>
      <td>${sparkline(entry, metric, deltas)}</td></tr>`;
  }).join('');
}

function triggeredEvents(frames: BehaviorRun['baseline']): string {
  const events = frames.flatMap(frame => frame.events.map(event => ({ month: frame.month, ...event })));
  if (events.length === 0) return '<p class="empty-state">No events were triggered.</p>';
  return `<div class="table-wrap"><table><thead><tr><th>Month</th><th>Level</th><th>Place</th><th>Property</th><th>Value</th><th>Message</th></tr></thead><tbody>
    ${events.map(event => `<tr><td>${event.month}</td><td><span class="importance ${event.level.toLowerCase()}">${event.level}</span></td>
      <td>${escapeHtml(event.place)}</td><td>${escapeHtml(event.property)}</td><td>${fmt(event.value)}</td><td>${escapeHtml(event.message)}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function eventComparison(entry: BehaviorReportEntry): string {
  return `<h3>Threshold events</h3><p class="scope-note">Events are deterministic property-threshold alerts. They record observations and do not change simulation state.</p>
    <div class="event-columns"><div><h4>Control</h4>${triggeredEvents(entry.run.baseline)}</div>
    <div><h4>This nudge</h4>${triggeredEvents(entry.run.perturbed)}</div></div>`;
}

function section(entry: BehaviorReportEntry, index: number): string {
  const chartMetrics = entry.scope.metrics.filter(metric => localDeltas(entry, metric).some(delta => delta !== 0));
  const mapFields = entry.scope.metrics.filter(field => entry.run.baseline.some((frame, frameIndex) => {
    const perturbed = entry.run.perturbed[frameIndex];
    return entry.scope.cellIds.some(cellId =>
      Math.abs(perturbed.map[cellId][field] - frame.map[cellId][field]) > 1e-12);
  }));
  return `<section id="behavior-report-${index}" class="report-entry" data-behavior-report ${index === 0 ? '' : 'hidden'}>
    <h2>${escapeHtml(entry.name)}</h2>
    <p class="scope-note">Local impact · ${escapeHtml(entry.scope.label)}. State metrics are population-weighted within the affected cells; local totals add across those cells. All changes are perturbed minus baseline.</p>
    <div class="charts">${chartMetrics.map(metric => trajectoryChart(entry, metric)).join('')}</div>
    <h3>Local response profile</h3><div class="table-wrap"><table><thead><tr><th>Metric and unit</th><th>Month 1 Δ</th><th>Month 3 Δ</th><th>Month 6 Δ</th><th>Month 12 Δ</th><th>Largest monthly Δ</th><th>Monthly Δ trace</th></tr></thead>
    <tbody>${responseTable(entry)}</tbody></table></div>
    ${eventComparison(entry)}
    ${mapFields.length ? `<h3>Spatial propagation</h3>${mapFields.map(field => `<h4>Δ ${escapeHtml(metricLabel(field))} (${escapeHtml(UNIT_DISPLAY_NAMES[MAP_UNIT_TAGS[field]])})</h4><div class="maps">${[1,3,6,12].map(month => map(entry, field, month)).join('')}</div>`).join('')}` : ''}
  </section>`;
}

export function writeBehaviorReport(entries: readonly BehaviorReportEntry[], path = 'test-results/behavior-report.html'): void {
  const navigation = entries.map((entry, index) => `<button type="button" class="report-link" data-report-target="${index}"
    aria-controls="behavior-report-${index}" aria-pressed="${index === 0}">${escapeHtml(entry.name)}</button>`).join('');
  const reportContent = entries.length
    ? entries.map(section).join('')
    : '<p class="empty-state">No behavior reports were recorded.</p>';
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Commonwealth behavior report</title><style>
:root{font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#172033;background:#f6f7f9}body{margin:0}.app-shell{display:grid;grid-template-columns:260px minmax(0,1fr);min-height:100vh}
.report-sidebar{position:sticky;top:0;align-self:start;height:100vh;overflow:auto;padding:24px 14px;background:#fff;border-right:1px solid #dde2ea;box-sizing:border-box}.sidebar-heading{margin:0 0 18px;padding:0 10px;font-size:18px}.report-nav{display:grid;gap:5px}.report-link{width:100%;padding:11px 12px;border:0;border-radius:7px;background:transparent;color:#344054;text-align:left;font:inherit;line-height:1.35;cursor:pointer}.report-link:hover{background:#f3f5f8}.report-link[aria-pressed="true"]{background:#eaf0f8;color:#173e72;font-weight:650;box-shadow:inset 3px 0 #3b6fa5}
.report-content{width:100%;max-width:1480px;margin:0 auto;padding:30px 38px 64px;box-sizing:border-box}.report-header{margin-bottom:28px;padding-bottom:16px;border-bottom:1px solid #d9dee8}.report-header h1{font-size:30px;margin:0 0 6px}.report-entry h2{margin:0 0 22px;padding:0;font-size:24px;border:0}.empty-state{color:#667085}.sub{color:#667085}.unit{color:#667085;font-size:12px;font-weight:400}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(390px,1fr));gap:14px}.trajectory,.map-card{background:white;border:1px solid #dde2ea;border-radius:10px;padding:12px}
.trajectory svg{width:100%;height:auto}.trajectory polyline{stroke-width:2.5;vector-effect:non-scaling-stroke}.local-delta{stroke:#2563eb}.axis,.zero{stroke:#d8dee8;stroke-width:1}.trajectory text{font-size:10px;fill:#667085}.chart-title{font-weight:650}.scope-note{color:#475467;margin:0 0 18px}
.table-wrap{overflow:auto;background:white;border:1px solid #dde2ea;border-radius:10px}table{border-collapse:collapse;width:100%}th,td{padding:10px 12px;border-bottom:1px solid #edf0f4;text-align:left;white-space:nowrap}th{font-size:12px;text-transform:uppercase;color:#667085}.spark{width:220px;height:52px}.spark polyline{stroke:#475569;stroke-width:2}
.pill{font-size:12px;padding:3px 8px;border-radius:99px;background:#e9edf3}.damped{background:#dcfce7}.amplifying{background:#fee2e2}.oscillating{background:#fef3c7}.persistent{background:#dbeafe}
.event-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-bottom:28px}.importance{display:inline-block;padding:3px 8px;border-radius:99px;font-size:12px}.importance.info{background:#e9edf3}.importance.warning{background:#fef3c7}.importance.critical{background:#fee2e2}.event-columns h4{margin-bottom:8px}
.maps{display:grid;grid-template-columns:repeat(4,minmax(180px,1fr));gap:12px}.map{width:100%;max-height:250px;image-rendering:auto}.map-card>div{font-size:12px;color:#667085;margin-bottom:7px}
@media(max-width:800px){.app-shell{grid-template-columns:1fr}.report-sidebar{position:relative;height:auto;border-right:0;border-bottom:1px solid #dde2ea;padding:16px}.sidebar-heading{margin-bottom:10px}.report-nav{display:flex;gap:6px;overflow-x:auto;padding-bottom:4px}.report-link{flex:0 0 auto;width:auto;max-width:260px}.report-content{padding:22px 18px 40px}.maps{grid-template-columns:repeat(2,minmax(0,1fr))}.charts,.event-columns{grid-template-columns:1fr}}
</style></head><body><div class="app-shell">
<aside class="report-sidebar"><h2 class="sidebar-heading">Reports</h2><nav class="report-nav" aria-label="Behavior reports">${navigation}</nav></aside>
<main id="report-content" class="report-content"><header class="report-header"><h1>Behavior perturbation reports</h1><p class="sub">12-month finite-difference probes against one deterministic control simulation. Each report measures its affected cell or region. State metrics are population-weighted within that scope; totals add across its cells. Charts and tables show perturbed minus baseline changes with units. Spatial maps outline the cells changed by the test.</p></header>
${reportContent}</main></div>
<script>
const reportButtons = Array.from(document.querySelectorAll('[data-report-target]'));
const reportSections = Array.from(document.querySelectorAll('[data-behavior-report]'));
for (const button of reportButtons) {
  button.addEventListener('click', () => {
    const target = button.getAttribute('data-report-target');
    for (const section of reportSections) section.hidden = section.id !== 'behavior-report-' + target;
    for (const item of reportButtons) item.setAttribute('aria-pressed', String(item === button));
  });
}
</script></body></html>`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, html);
}
