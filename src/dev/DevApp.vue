<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { MUTABLE_FIELDS, type Effect, type Game, type Metric } from '../sim/types';
import { step } from '../sim/engine';
import { traceMonth, type PhaseTrace, type StepTrace } from '../sim/trace';
import { archetypeAt } from '../sim/population/archetypes';
import { approvalOf, educationOf, employmentOf, populationOf, wellbeingOf } from '../sim/population/selectors';
import { createGame } from '../sim/world';
import RuleLens from './RuleLens.vue';
import { formatSimValue, formatWaterTransfer, waterFieldNames } from '../ui/sim-units';
import { formatMonth } from '../ui/format';
import { effectTouchesTile } from './rule-analysis';
import RecordedChain from './RecordedChain.vue';
import './devtools.css';

const SUMMARY_METRICS: { key: Metric; label: string; percent?: boolean }[] = [
  { key: 'approval', label: 'Approval', percent: true },
  { key: 'happiness', label: 'Happiness', percent: true },
  { key: 'foodSecurity', label: 'Food security', percent: true },
  { key: 'employment', label: 'Employment', percent: true },
  { key: 'crime', label: 'Safety penalty from crime pressure', percent: true },
  { key: 'pollution', label: 'Pollution', percent: true },
  { key: 'wealth', label: 'Wealth' },
  { key: 'output', label: 'Output' },
];

const props = defineProps<{ initialGame?: Game; initialCell?: number; initialGroup?: number; initialCause?: string }>();
const emit = defineEmits<{ returnToMap: [] }>();
const seed = ref(props.initialGame?.model.seed ?? 'dev-lab');
const width = ref(props.initialGame?.model.width ?? 18);
const height = ref(props.initialGame?.model.height ?? 14);
const mandate = ref(props.initialGame?.model.mandate ?? 48);
const game = shallowRef(props.initialGame ?? createGame(seed.value, width.value, height.value, mandate.value));
const view = ref<'records' | 'rules'>(props.initialGame ? 'records' : 'rules');
const selectedPhaseIndex = ref(0);
const inspectedRuleId = ref('');
const selectedRuleId = ref('all');
const selectedEffectIndex = ref(0);
const effectFilter = ref('');
const localEffectsOnly = ref(props.initialCell !== undefined);
const selectedCellId = ref(props.initialCell ?? firstLandCellId());
const selectedGroupId = ref(props.initialGroup ?? 0);
const navigationNote = ref('');
type RulePoint = { game: Game; phaseIndex: number; ruleId: string; cell: number };
const futureLink = shallowRef<{ ahead: number; origin: RulePoint }>();
const returnPoint = shallowRef<RulePoint>();

const trace = shallowRef<StepTrace>({ result: game.value, phases: [] });
const tracing = ref(false);
const traceError = ref('');
let requestedRule = '';
function yieldToControls() { return new Promise<void>(resolve => setTimeout(resolve, 0)); }
watch([game, view], async ([start, tab], _previous, onCleanup) => {
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  trace.value = { result: start, phases: [] };
  tracing.value = tab === 'rules' && !start.ended;
  traceError.value = '';
  if (!tracing.value) { requestedRule = ''; return; }
  await yieldToControls();
  if (cancelled) return;
  try {
    const month = traceMonth(start), phases: PhaseTrace[] = [];
    let sliceStart = performance.now(), frame = month.next();
    while (!frame.done) {
      phases.push(frame.value);
      if (performance.now() - sliceStart > 12) {
        await yieldToControls();
        if (cancelled) return;
        sliceStart = performance.now();
      }
      frame = month.next();
    }
    trace.value = { result: frame.value, phases };
    if (requestedRule) selectRequestedRule();
  } catch (error) {
    if (!cancelled) traceError.value = error instanceof Error ? error.message : String(error);
  } finally { if (!cancelled) tracing.value = false; }
}, { immediate: true, flush: 'sync' });
const currentPhase = computed(() => trace.value.phases[selectedPhaseIndex.value]);
const activeRuleId = computed(() => {
  const phase = currentPhase.value;
  if (!phase) return '';
  return phase.rules.some(rule => rule.id === inspectedRuleId.value)
    ? inspectedRuleId.value
    : phase.rules[0]?.id ?? '';
});
const activeRule = computed(() => (
  currentPhase.value?.rules.find(rule => rule.id === activeRuleId.value)
));
const landCells = computed(() => game.value.model.cells.filter(cell => cell.biome !== 'water'));
const localGroups = computed(() => [...(currentPhase.value?.after.populationGroups[selectedCellId.value] ?? [])]
  .sort((a, b) => b.count - a.count || a.id - b.id));
const selectedGroup = computed(() => localGroups.value.find(group => group.id === selectedGroupId.value)
  ?? localGroups.value[0]);
const selectedArchetype = computed(() => selectedGroup.value && currentPhase.value
  ? archetypeAt(currentPhase.value.after.seed, selectedGroup.value.archetype,
    currentPhase.value.after.archetypeModelVersion) : undefined);
const archetypePresence = computed(() => {
  const model = currentPhase.value?.after;
  const id = selectedGroup.value?.archetype;
  if (!model || id === undefined) return undefined;
  let population = 0;
  let cells = 0;
  let adults = 0;
  let employed = 0;
  for (const groups of model.populationGroups) {
    const present = groups.filter(group => group.archetype === id);
    if (present.length) cells += 1;
    population += present.reduce((sum, group) => sum + group.count, 0);
    adults += present.reduce((sum, group) => sum + (group.lifeStage === 'adult' ? group.count : 0), 0);
    employed += present.reduce((sum, group) => sum + (group.employed ? group.count : 0), 0);
  }
  return { population, cells, employment: adults > 0 ? employed / adults : 0 };
});
const localOccupations = computed(() => {
  const counts = new Map<string, number>();
  for (const group of localGroups.value) {
    const key = group.occupation ?? group.lifeStage;
    counts.set(key, (counts.get(key) ?? 0) + group.count);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
});
const populationComparison = computed(() => {
  const model = currentPhase.value?.after;
  const cell = model?.cells[selectedCellId.value];
  if (!model || !cell) return [];
  return [
    ['Population', cell.population, populationOf(model, cell.id)],
    ['Employment', cell.employment, employmentOf(model, cell.id)],
    ['Education', cell.education, educationOf(model, cell.id)],
    ['Wellbeing', cell.happiness, wellbeingOf(model, cell.id)],
    ['Approval', cell.approval, approvalOf(model, cell.id)],
  ] as const;
});

function firstLandCellId(): number {
  return game.value?.model.cells.find(cell => cell.biome !== 'water')?.id
    ?? createGame('dev-lab', 18, 14, 48).model.cells.find(cell => cell.biome !== 'water')!.id;
}

function effectTarget(effect: Effect): string {
  switch (effect.kind) {
    case 'delta':
      return `cell ${effect.cell} · ${effect.field}`;
    case 'water-transfer':
      return `cell ${effect.cell} · ${waterFieldNames[effect.from]} → ${waterFieldNames[effect.to]}`;
    case 'transfer':
      return `${effect.from} → ${effect.to} · ${effect.resource === 'cash' && effect.tax ? `${effect.tax} tax` : effect.resource === 'cash' && effect.service ? 'patrol pay' : effect.resource}`;
    case 'repayDebt':
      return 'treasury → external · debt principal';
    case 'trade':
      return `${effect.from} → ${effect.to} · ${effect.resource}`;
    case 'budget':
      return 'public budget';
    case 'event':
      return `event · ${effect.key}`;
    case 'population-transfer':
      return `group ${effect.group} · ${effect.from} → ${effect.to}`;
    case 'population-transition':
    case 'population-state':
      return `group ${effect.group} · cell ${effect.cell}`;
    case 'population-delta':
      return `cell ${effect.cell} · ${effect.cause}`;
  }
}

function effectAmount(effect: Effect, amount = 'amount' in effect ? effect.amount : 0): string {
  switch (effect.kind) {
    case 'delta':
      return formatSimValue(effect.field, amount);
    case 'water-transfer':
      return formatWaterTransfer(amount);
    case 'transfer':
    case 'trade':
      return formatSimValue(effect.resource, amount);
    case 'repayDebt':
      return formatSimValue('cash', amount);
    case 'budget':
      return `debt ${formatSimValue('cash', effect.debtDelta)}`;
    case 'event':
      return 'trigger';
    case 'population-transfer':
    case 'population-transition':
    case 'population-state':
    case 'population-delta':
      return formatSimValue('count', amount);
  }
}

function effectEvidence(effect: Effect): string {
  return 'evidence' in effect && effect.evidence ? effect.evidence.title : '';
}

const allEffects = computed(() => {
  const phase = currentPhase.value;
  if (!phase) return [];

  return phase.rules.flatMap(rule => {
    if (selectedRuleId.value !== 'all' && selectedRuleId.value !== rule.id) return [];
    return rule.effects.map((effect, index) => ({
      id: `${rule.id}:${index}`,
      rule: rule.id,
      effect,
      allocated: rule.allocated[index],
      recipients: rule.recipients.get(index),
      target: effectTarget(effect),
    }));
  });
});

const filteredEffects = computed(() => {
  const query = effectFilter.value.trim().toLowerCase();
  return allEffects.value.filter(row => (!localEffectsOnly.value || effectTouchesTile(row.effect, selectedCellId.value))
    && (!query || `${row.rule} ${row.effect.kind} ${row.target} ${effectEvidence(row.effect)}`.toLowerCase().includes(query)));
});

const effectPage = ref(0);
const effectPageSize = 100;
const visibleEffects = computed(() => filteredEffects.value.slice(effectPage.value * effectPageSize, (effectPage.value + 1) * effectPageSize));
const selectedEffect = computed(() => visibleEffects.value[selectedEffectIndex.value]);
function pageEffects(delta: number) { effectPage.value += delta; selectedEffectIndex.value = 0; }

watch(currentPhase, phase => {
  if (!phase) return;
  if (!phase?.rules.some(rule => rule.id === inspectedRuleId.value)) {
    inspectedRuleId.value = phase?.rules[0]?.id ?? '';
  }
  selectedRuleId.value = 'all';
  selectedEffectIndex.value = 0;
  effectFilter.value = '';
  if (phase && !phase.rules.length) selectedRuleId.value = '';
});

watch(filteredEffects, () => {
  effectPage.value = 0;
  selectedEffectIndex.value = 0;
});

function changedCellCount(phase: PhaseTrace): number {
  let changed = 0;
  for (let index = 0; index < phase.before.cells.length; index += 1) {
    const before = phase.before.cells[index];
    const after = phase.after.cells[index];
    if (MUTABLE_FIELDS.some(field => Math.abs(before[field] - after[field]) > 1e-10)) {
      changed += 1;
    }
  }
  return changed;
}

function phaseEffectCount(phase: PhaseTrace): number {
  return phase.rules.reduce((sum, rule) => sum + rule.effects.length, 0);
}

function inspectRule(ruleId: string): void {
  inspectedRuleId.value = ruleId;
  navigationNote.value = '';
}

function inspectAndFilterRule(ruleId: string): void {
  inspectedRuleId.value = ruleId;
  selectedRuleId.value = ruleId;
  navigationNote.value = '';
}

function navigateToRule(target: {
  ruleId: string;
  phase: string;
  via: string;
  monthsAhead?: number;
}): void {
  const phaseIndex = trace.value.phases.findIndex(phase => phase.phase === target.phase);
  if (phaseIndex < 0) {
    navigationNote.value = `Could not find phase ${target.phase} in the current month.`;
    return;
  }

  futureLink.value = target.monthsAhead ? { ahead: target.monthsAhead, origin: {
    game: game.value, phaseIndex: selectedPhaseIndex.value, ruleId: activeRuleId.value, cell: selectedCellId.value,
  } } : undefined;
  selectedPhaseIndex.value = phaseIndex;
  inspectedRuleId.value = target.ruleId;
  selectedRuleId.value = 'all';
  navigationNote.value = `Followed ${target.via} → ${target.ruleId}, showing current month.`;
}
function openFutureRead(): void {
  const link = futureLink.value;
  if (!link || game.value.ended) return;
  let next = trace.value.result;
  for (let month = 1; month < link.ahead; month++) next = step(next);
  returnPoint.value = link.origin;
  futureLink.value = undefined;
  game.value = next;
  navigationNote.value = `Showing the traced read in ${formatMonth(next.model.tick + 1)}.`;
}
function returnToRead(): void {
  const point = returnPoint.value;
  if (!point) return;
  game.value = point.game;
  selectedPhaseIndex.value = point.phaseIndex;
  inspectedRuleId.value = point.ruleId;
  selectedCellId.value = point.cell;
  futureLink.value = returnPoint.value = undefined;
  navigationNote.value = '';
}

function selectRequestedRule(): void {
  const id = requestedRule;
  requestedRule = '';
  const phase = trace.value.phases.find(item => item.rules.some(rule => rule.id === id));
  if (phase) navigateToRule({ ruleId: id, phase: phase.phase, via: 'record or catalog' });
}
function openRule(id: string): void {
  if (game.value.ended) return;
  requestedRule = id;
  view.value = 'rules';
  if (!tracing.value) selectRequestedRule();
}

const cellChanges = computed(() => {
  const phase = currentPhase.value;
  if (!phase) return [];

  const before = phase.before.cells[selectedCellId.value];
  const after = phase.after.cells[selectedCellId.value];
  if (!before || !after) return [];

  return MUTABLE_FIELDS.flatMap(field => {
    const delta = after[field] - before[field];
    if (Math.abs(delta) <= 1e-10) return [];
    return [{ field, before: before[field], after: after[field], delta }];
  }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
});

function reset(): void {
  futureLink.value = returnPoint.value = undefined;
  game.value = createGame(seed.value.trim(), width.value, height.value, mandate.value);
  selectedPhaseIndex.value = 0;
  navigationNote.value = '';
  selectedCellId.value = firstLandCellId();
}

function commitMonth(): void {
  if (game.value.ended || !trace.value.phases.length) return;
  futureLink.value = returnPoint.value = undefined;
  game.value = trace.value.result;
  selectedPhaseIndex.value = 0;
  navigationNote.value = '';
  if (game.value.model.cells[selectedCellId.value]?.biome === 'water') {
    selectedCellId.value = firstLandCellId();
  }
}

function setPhase(index: number): void {
  selectedPhaseIndex.value = index;
  navigationNote.value = '';
}

function previousPhase(): void {
  selectedPhaseIndex.value = Math.max(0, selectedPhaseIndex.value - 1);
  navigationNote.value = '';
}

function nextPhase(): void {
  selectedPhaseIndex.value = Math.min(trace.value.phases.length - 1, selectedPhaseIndex.value + 1);
  navigationNote.value = '';
}

function signed(value: number): string {
  if (Math.abs(value) < 1e-12) return '0';
  return `${value > 0 ? '+' : ''}${value.toFixed(Math.abs(value) < 0.01 ? 5 : 3)}`;
}

function formatMetric(value: number, percent = false): string {
  if (percent) return `${(value * 100).toFixed(2)}%`;
  if (Math.abs(value) >= 10_000) return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
  return value.toFixed(2);
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
</script>

<template>
  <div class="dev-shell" lang="en">
    <header class="dev-header">
      <div>
        <span class="dev-kicker">COMMONWEALTH / SIMULATION WORKBENCH</span>
        <h1>See the engine think.</h1>
        <p>Follow each rule from the data it reads, through its local sensitivities and effects, into the later phases it changes.</p>
      </div>
      <button v-if="initialGame" class="dev-button" @click="emit('returnToMap')">← Return to map</button>
      <a v-else class="dev-player-link" href="/">← Player UI</a>
    </header>

    <nav class="dev-controls" aria-label="Inspector view">
      <button class="dev-button" :aria-pressed="view === 'records'" @click="view = 'records'">Recorded chains</button>
      <button class="dev-button" :aria-pressed="view === 'rules'" :disabled="game.ended" @click="view = 'rules'">Rule interactions</button>
    </nav>
    <RecordedChain v-if="view === 'records'" :game="game" :cell="initialCell" :initial-cause="initialCause"
      @inspect="openRule" @advance="game = step(game)" />
    <section v-if="view === 'rules'" class="dev-controls" aria-label="Simulation setup">
      <label>
        Seed
        <input v-model="seed" aria-label="Developer seed" />
      </label>
      <label>
        Width
        <input v-model.number="width" aria-label="Developer world width" type="number" min="12" max="80" />
      </label>
      <label>
        Height
        <input v-model.number="height" aria-label="Developer world height" type="number" min="12" max="80" />
      </label>
      <label>
        Mandate
        <input v-model.number="mandate" aria-label="Developer mandate" type="number" min="1" max="240" />
      </label>
      <button class="dev-button" @click="reset">Reset world</button>
      <button class="dev-button primary" :disabled="game.ended || !trace.phases.length" @click="commitMonth">
        Commit month {{ game.model.tick + 1 }}
      </button>
      <div class="dev-state-badge">
        <strong>tick {{ game.model.tick }}</strong>
        <span>{{ game.model.width }}×{{ game.model.height }} · {{ game.model.cells.length }} cells</span>
      </div>
    </section>
    <p v-if="tracing" class="dev-note" role="status">Tracing the phases of {{ formatMonth(game.model.tick + 1) }}…</p>
    <p v-if="traceError" class="dev-note" role="alert">{{ traceError }}</p>

    <main v-if="view === 'rules'" class="dev-layout">
      <aside class="dev-phases">
        <div class="dev-panel-heading">
          <span>Execution</span>
          <strong>Month {{ game.model.tick + 1 }}</strong>
        </div>
        <button
          v-for="(phase, index) in trace.phases"
          :key="phase.phase"
          class="phase-button"
          :class="{ active: index === selectedPhaseIndex }"
          @click="setPhase(index)"
        >
          <span class="phase-index">{{ String(index + 1).padStart(2, '0') }}</span>
          <span class="phase-copy">
            <strong>{{ phase.phase }}</strong>
            <small>{{ phase.rules.length }} {{ phase.rules.length === 1 ? 'rule' : 'rules' }} · {{ phaseEffectCount(phase) }} effects · {{ changedCellCount(phase) }} cells</small>
          </span>
        </button>
      </aside>

      <section v-if="currentPhase" class="dev-main-panel">
        <div class="phase-title-row">
          <div>
            <span class="dev-kicker">MONTH {{ game.model.tick + 1 }} · PHASE {{ selectedPhaseIndex + 1 }} / {{ trace.phases.length }}</span>
            <h2>{{ currentPhase.phase }}</h2>
            <p>All rules below read the same immutable snapshot. Their effects settle together before the next phase can read the result.</p>
            <p v-if="navigationNote" class="dev-note">{{ navigationNote }}</p>
            <button v-if="futureLink && navigationNote" class="dev-button" @click="openFutureRead">Inspect this read in {{ formatMonth(game.model.tick + 1 + futureLink.ahead) }}</button>
            <button v-if="returnPoint" class="dev-button" @click="returnToRead">Return to {{ formatMonth(returnPoint.game.model.tick + 1) }} · {{ returnPoint.ruleId }}</button>
          </div>
          <div class="phase-nav">
            <button class="dev-icon-button" :disabled="selectedPhaseIndex === 0" @click="previousPhase">←</button>
            <button class="dev-icon-button" :disabled="selectedPhaseIndex === trace.phases.length - 1" @click="nextPhase">→</button>
          </div>
        </div>

        <section class="dev-section" aria-label="Rules in this phase">
          <div class="dev-section-heading">
            <div>
              <span class="dev-kicker">RULES IN THIS PHASE</span>
              <h3>{{ currentPhase.rules.length }} {{ currentPhase.rules.length === 1 ? 'rule' : 'rules' }}</h3>
            </div>
            <p class="dev-note">Choose which rule becomes the central node in the causal graph.</p>
          </div>

          <div class="rule-tabs" role="tablist" aria-label="Rule to inspect">
            <button
              v-for="rule in currentPhase.rules"
              :key="rule.id"
              :class="{ active: activeRuleId === rule.id }"
              @click="inspectRule(rule.id)"
            >
              {{ rule.id }} <span>{{ rule.effects.length }} effects</span>
            </button>
          </div>

          <div v-if="activeRule" class="rule-descriptions">
            <article>
              <code>{{ activeRule.id }}</code>
              <p>{{ activeRule.description }}</p>
            </article>
          </div>
        </section>

        <RuleLens
          v-if="activeRuleId"
          :game="game"
          :phase="currentPhase"
          :rule-id="activeRuleId"
          :selected-cell="selectedCellId"
          :start-group="selectedCellId === initialCell ? initialGroup : undefined"
          :start-local="initialCell !== undefined"
          @select-cell="selectedCellId = $event; localEffectsOnly = true"
          @navigate-rule="navigateToRule"
        />

        <div class="dev-summary-grid">
          <article v-for="metric in SUMMARY_METRICS" :key="metric.key" class="summary-card">
            <span>{{ metric.label }}</span>
            <strong>{{ formatMetric(currentPhase.afterSummary[metric.key], metric.percent) }}</strong>
            <small :class="{ positive: currentPhase.afterSummary[metric.key] - currentPhase.beforeSummary[metric.key] > 0, negative: currentPhase.afterSummary[metric.key] - currentPhase.beforeSummary[metric.key] < 0 }">
              {{ signed(currentPhase.afterSummary[metric.key] - currentPhase.beforeSummary[metric.key]) }}
            </small>
          </article>
        </div>

        <section class="dev-section">
          <div class="dev-section-heading">
            <div>
              <span class="dev-kicker">RAW RULES</span>
              <h3>Forensic view</h3>
            </div>
            <div class="phase-side-stats">
              <span>{{ currentPhase.causesAdded }} causes</span>
              <span>{{ currentPhase.articlesAdded }} articles</span>
            </div>
          </div>

          <div class="rule-tabs" role="tablist" aria-label="Rule filter">
            <button :class="{ active: selectedRuleId === 'all' }" @click="selectedRuleId = 'all'">All rules</button>
            <button
              v-for="rule in currentPhase.rules"
              :key="rule.id"
              :class="{ active: selectedRuleId === rule.id }"
              @click="inspectAndFilterRule(rule.id)"
            >
              {{ rule.id }} <span>{{ rule.effects.length }}</span>
            </button>
          </div>

          <div class="rule-descriptions">
            <article v-for="rule in currentPhase.rules" :key="rule.id">
              <code>{{ rule.id }}</code>
              <p>{{ rule.description }}</p>
            </article>
          </div>
        </section>

        <section class="dev-section effect-section">
          <div class="dev-section-heading">
            <div>
              <span class="dev-kicker">RAW PROPOSALS</span>
              <h3>{{ filteredEffects.length }} effects before settlement</h3>
            </div>
            <label><input v-model="localEffectsOnly" type="checkbox" /> Selected tile only</label>
            <input v-model="effectFilter" class="effect-filter" aria-label="Filter effects" placeholder="Filter rule, kind, cell, field…" />
          </div>

          <div class="effect-workspace">
            <div class="effect-list" role="listbox" aria-label="Simulation effects">
              <button
                v-for="(row, index) in visibleEffects"
                :key="row.id"
                class="effect-row"
                :class="{ active: index === selectedEffectIndex }"
                @click="selectedEffectIndex = index"
              >
                <code>{{ row.effect.kind }}</code>
                <span class="effect-target">{{ row.target }}</span>
                <span class="effect-amount">{{ effectAmount(row.effect) }}</span>
                <small>{{ row.rule }}</small>
              </button>
              <p v-if="!visibleEffects.length" class="dev-note">No effects match this filter.</p>
            </div>

            <div class="effect-detail">
              <template v-if="selectedEffect">
                <span class="dev-kicker">RAW EFFECT</span>
                <h4>{{ selectedEffect.rule }}</h4>
                <p v-if="effectEvidence(selectedEffect.effect)" class="effect-evidence">{{ effectEvidence(selectedEffect.effect) }}</p>
                <dl v-if="'amount' in selectedEffect.effect" class="allocation-detail" aria-label="Settlement allocation">
                  <div><dt>Proposed</dt><dd>{{ effectAmount(selectedEffect.effect) }}</dd></div>
                  <div><dt>Allocated</dt><dd>{{ effectAmount(selectedEffect.effect, selectedEffect.allocated) }}</dd></div>
                  <div v-if="selectedEffect.effect.kind === 'delta'"><dt>Tile after all rules in this phase</dt>
                    <dd>{{ formatSimValue(selectedEffect.effect.field, currentPhase.after.cells[selectedEffect.effect.cell][selectedEffect.effect.field]) }}</dd></div>
                  <template v-if="selectedEffect.effect.kind === 'water-transfer'">
                    <div v-if="selectedEffect.effect.from !== 'precipitationMm'"><dt>{{ waterFieldNames[selectedEffect.effect.from] }} after this phase</dt>
                      <dd>{{ formatSimValue(selectedEffect.effect.from, currentPhase.after.cells[selectedEffect.effect.cell][selectedEffect.effect.from]) }}</dd></div>
                    <div><dt>{{ waterFieldNames[selectedEffect.effect.to] }} after this phase</dt>
                      <dd>{{ formatSimValue(selectedEffect.effect.to, currentPhase.after.cells[selectedEffect.effect.cell][selectedEffect.effect.to]) }}</dd></div>
                  </template>
                  <div v-if="selectedEffect.recipients"><dt>Receiving groups</dt><dd>{{ selectedEffect.recipients.join(', ') }}</dd></div>
                </dl>
                <pre>{{ json(selectedEffect.effect) }}</pre>
              </template>
              <p v-else class="dev-note">Select an effect to inspect its exact payload.</p>
            </div>
          </div>
          <nav v-if="filteredEffects.length > effectPageSize" class="phase-nav" aria-label="Proposal pages">
            <button class="dev-button" :disabled="effectPage === 0" @click="pageEffects(-1)">Previous proposals</button>
            <span>{{ effectPage * effectPageSize + 1 }}–{{ Math.min((effectPage + 1) * effectPageSize, filteredEffects.length) }} / {{ filteredEffects.length }}</span>
            <button class="dev-button" :disabled="(effectPage + 1) * effectPageSize >= filteredEffects.length" @click="pageEffects(1)">More proposals</button>
          </nav>
        </section>
      </section>

      <aside v-if="currentPhase" class="dev-cell-panel">
        <div class="dev-panel-heading">
          <span>Cell inspector</span>
          <strong>{{ currentPhase.after.cells[selectedCellId]?.name }}</strong>
        </div>
        <label class="cell-select-label">
          Mapxel
          <select v-model.number="selectedCellId" aria-label="Inspect mapxel">
            <option v-for="cell in landCells" :key="cell.id" :value="cell.id">
              #{{ cell.id }} · {{ cell.name }}
            </option>
          </select>
        </label>

        <div class="cell-meta" v-if="currentPhase.after.cells[selectedCellId]">
          <span>Region {{ currentPhase.after.cells[selectedCellId].region }}</span>
          <span>{{ currentPhase.after.cells[selectedCellId].biome }}</span>
          <span>({{ currentPhase.after.cells[selectedCellId].x }}, {{ currentPhase.after.cells[selectedCellId].y }})</span>
        </div>

        <div class="cell-changes">
          <div class="cell-change-header">
            <span>Changed field</span><span>before</span><span>after</span><span>Δ</span>
          </div>
          <div v-for="change in cellChanges" :key="change.field" class="cell-change-row">
            <code>{{ change.field }}</code>
            <span>{{ formatSimValue(change.field, change.before) }}</span>
            <span>{{ formatSimValue(change.field, change.after) }}</span>
            <strong :class="{ positive: change.delta > 0, negative: change.delta < 0 }">{{ signed(change.delta) }}</strong>
          </div>
          <p v-if="!cellChanges.length" class="dev-note">This phase did not change the selected mapxel.</p>
        </div>

        <section class="population-box">
          <span class="dev-kicker">SHADOW POPULATION · {{ localGroups.length }} GROUPS</span>
          <div class="population-comparison" v-for="[label, legacy, derived] in populationComparison" :key="label">
            <span>{{ label }}</span><span>{{ formatMetric(legacy, label !== 'Population') }}</span>
            <strong>{{ formatMetric(derived, label !== 'Population') }}</strong>
          </div>
          <p class="dev-note">Mapxel value / group-derived value</p>
          <div class="population-comparison" v-for="[occupation, count] in localOccupations" :key="occupation">
            <span>{{ occupation }}</span><strong>{{ count.toFixed(1) }} people</strong>
          </div>
          <label class="cell-select-label" v-if="selectedGroup">
            Population group
            <select v-model.number="selectedGroupId" aria-label="Inspect population group">
              <option v-for="group in localGroups" :key="group.id" :value="group.id">
                #{{ group.id }} · archetype {{ group.archetype }} · {{ group.count.toFixed(1) }} people
              </option>
            </select>
          </label>
          <dl v-if="selectedGroup" class="population-detail">
            <div><dt>Stage / age</dt><dd>{{ selectedGroup.lifeStage }} · {{ selectedGroup.age.toFixed(1) }}</dd></div>
            <div><dt>Work</dt><dd>{{ selectedGroup.employed ? 'employed' : 'not employed' }} · {{ selectedGroup.occupation ?? 'none' }}</dd></div>
            <div><dt>Education</dt><dd>{{ formatMetric(selectedGroup.education, true) }}</dd></div>
            <div><dt>Gross earnings</dt><dd>{{ formatSimValue('income', selectedGroup.income) }}</dd></div>
            <div><dt>Current / accustomed savings</dt><dd>{{ formatSimValue('wealth', selectedGroup.wealth) }} / {{ formatSimValue('usualReserves', selectedGroup.usualReserves) }}</dd></div>
            <div><dt>Perceived reserve loss</dt><dd>{{ formatSimValue('financialStrain', selectedGroup.financialStrain) }}</dd></div>
            <div><dt>Health</dt><dd>{{ formatMetric(selectedGroup.health, true) }}</dd></div>
            <div><dt>Wellbeing / approval</dt><dd>{{ formatMetric(selectedGroup.wellbeing, true) }} / {{ formatMetric(selectedGroup.approval, true) }}</dd></div>
            <div v-if="selectedArchetype"><dt>Mobility / attachment</dt><dd>{{ formatMetric(selectedArchetype.traits.mobility, true) }} / {{ formatMetric(selectedArchetype.traits.communityAttachment, true) }}</dd></div>
            <div v-if="selectedArchetype"><dt>Adaptability</dt><dd>{{ formatMetric(selectedArchetype.traits.adaptability, true) }}</dd></div>
            <div v-if="selectedArchetype"><dt>Environmentalism: baseline / current</dt><dd>{{ formatMetric(selectedArchetype.values.environmentalism, true) }} / {{ formatMetric(selectedGroup.attitudes.environmentalism, true) }}</dd></div>
            <div v-if="archetypePresence"><dt>Archetype nationally</dt><dd>{{ archetypePresence.population.toFixed(1) }} in {{ archetypePresence.cells }} mapxels</dd></div>
            <div v-if="archetypePresence"><dt>Archetype adult employment</dt><dd>{{ formatMetric(archetypePresence.employment, true) }}</dd></div>
          </dl>
        </section>

        <section class="account-box">
          <span class="dev-kicker">PUBLIC ACCOUNTS</span>
          <dl>
            <div><dt>Treasury</dt><dd>{{ currentPhase.after.treasury.toFixed(2) }}</dd></div>
            <div><dt>Debt</dt><dd>{{ currentPhase.after.debt.toFixed(2) }}</dd></div>
            <div><dt>Revenue</dt><dd>{{ currentPhase.after.budget.revenue.toFixed(2) }}</dd></div>
            <div><dt>Spending</dt><dd>{{ currentPhase.after.budget.spending.toFixed(2) }}</dd></div>
            <div><dt>Funding</dt><dd>{{ (currentPhase.after.budget.funding * 100).toFixed(1) }}%</dd></div>
          </dl>
        </section>
      </aside>
    </main>

    <footer class="dev-footer">
      <span>Access this workbench with <code>?dev=1</code>.</span>
      <span>Sensitivity is local to this exact seed, tick, rule inputs, and random stream.</span>
    </footer>
  </div>
</template>
