<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { rulesFor } from '../sim/rules';
import type { Cause, Game } from '../sim/types';
import { formatSimValue, observationLabel } from '../ui/sim-units';
import { formatMonth } from '../ui/format';

const props = defineProps<{ game: Game; cell?: number; initialCause?: string }>();
const emit = defineEmits<{ inspect: [rule: string]; advance: [] }>();
const focus = ref(props.initialCause ?? '');
const search = ref('');
const catalogChoice = ref('');
const national = ref(false);
const page = ref(0);
const pageSize = 75;
const trail = ref<string[]>([]);
const parentLimit = ref(16), childLimit = ref(16);
const rules = computed(() => [...rulesFor(props.game.model)].sort((a, b) => a.id.localeCompare(b.id)));
const registry = computed(() => new Set(rules.value.map(rule => rule.id)));
const formerRules: Record<string, string> = {
  'population.experience': 'In this saved month one rule handled several household experiences. The current rule catalog lists each need separately.',
  'population.internal-attitudes': 'In this saved month one rule adjusted both solidarity and traditionalism. The current rule catalog lists each attitude separately.',
};
const index = computed(() => {
  const byId = new Map<string, Cause>(), children = new Map<string, Cause[]>();
  for (const cause of props.game.causes) {
    byId.set(cause.id, cause);
    for (const parent of cause.parents) {
      const later = children.get(parent);
      if (later) later.push(cause);
      else children.set(parent, [cause]);
    }
  }
  return { byId, children };
});
const matches = computed(() => {
  const query = search.value.toLowerCase().trim();
  return props.game.causes.filter(cause => (national.value || props.cell === undefined || cause.cells.includes(props.cell))
    && (!query || cause.title.toLowerCase().includes(query) || cause.rule.includes(query) || cause.id.toLowerCase().includes(query))).reverse();
});
const pageCount = computed(() => Math.ceil(matches.value.length / pageSize));
const visibleRecords = computed(() => matches.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
const active = computed(() => index.value.byId.get(focus.value) ?? visibleRecords.value[0]);
const parents = computed(() => active.value?.parents.flatMap(id => index.value.byId.get(id) ?? []) ?? []);
const children = computed(() => index.value.children.get(active.value?.id ?? '') ?? []);
function select(id: string) { focus.value = id; trail.value = []; }
function follow(id: string) {
  if (active.value) trail.value.push(active.value.id);
  focus.value = id;
}
function goBack() { focus.value = trail.value.pop() ?? ''; }
function changePage(delta: number) {
  page.value += delta;
  select('');
}
watch([search, national, () => props.cell], () => { page.value = 0; select(''); });
watch(() => active.value?.id, () => { parentLimit.value = 16; childLimit.value = 16; });

</script>

<template>
  <section class="recorded" aria-label="Recorded causal chains">
    <header>
      <div><h2>Recorded causal chains</h2><p>{{ game.model.seed }} · {{ formatMonth(game.model.tick) }}<template v-if="cell !== undefined"> · {{ game.model.cells[cell].name }}</template></p></div>
      <button v-if="!game.ended" class="dev-button" @click="emit('advance')">Advance inspector one month</button>
    </header>
    <div class="chain-controls">
      <label>Find a recorded consequence<input v-model="search" type="search" placeholder="Rule or event" /></label>
      <label v-if="cell !== undefined"><input v-model="national" type="checkbox" /> Whole country</label>
      <label>Inspect a simulation rule<select aria-label="Inspect a simulation rule" v-model="catalogChoice" :disabled="game.ended" @change="emit('inspect', catalogChoice)">
        <option value="" disabled>Choose a rule…</option>
        <option v-for="rule in rules" :key="rule.id" :value="rule.id">{{ rule.id }} · {{ rule.phase }}</option>
      </select></label>
    </div>
    <label v-if="matches.length" class="record-select">Recorded consequence
      <select aria-label="Recorded consequence" :value="active?.id" @change="select(($event.target as HTMLSelectElement).value)">
        <option v-if="active && !visibleRecords.some(c => c.id === active?.id)" :value="active.id">{{ formatMonth(active.tick) }} · {{ active.title }}</option>
        <option v-for="cause in visibleRecords" :key="cause.id" :value="cause.id">{{ formatMonth(cause.tick) }} · {{ cause.title }}</option>
      </select>
    </label>
    <p v-else>No recorded consequence matches this place and search.</p>
    <nav v-if="pageCount > 1" class="journal-pages" aria-label="Journal pages">
      <button class="dev-button" :disabled="page === 0" @click="changePage(-1)">Newer records</button>
      <span>{{ page * pageSize + 1 }}–{{ Math.min((page + 1) * pageSize, matches.length) }} of {{ matches.length }}</span>
      <button class="dev-button" :disabled="page + 1 >= pageCount" @click="changePage(1)">Older records</button>
    </nav>
    <button v-if="trail.length" class="dev-button chain-back" @click="goBack">← Back to {{ index.byId.get(trail[trail.length - 1])?.title }}</button>
    <div v-if="active" class="chain-graph" aria-label="Recorded dependencies">
      <section><h3>Contributors · {{ parents.length }}</h3>
        <p v-if="!parents.length">The journal records no earlier contributor.</p>
        <div class="chain-nodes">
          <button v-for="parent in parents.slice(0, parentLimit)" :key="parent.id" class="chain-node" @click="follow(parent.id)">
            <small>{{ formatMonth(parent.tick) }} · {{ parent.rule }}</small>{{ parent.title }} <span aria-hidden="true">→</span>
          </button>
          <button v-if="parents.length > parentLimit" class="dev-button" @click="parentLimit += 16">Show more contributors</button>
        </div>
      </section>
      <article class="chain-focus" aria-live="polite">
        <small>{{ formatMonth(active.tick) }} · {{ active.rule }}</small>
        <h3>{{ active.title }}</h3><p>{{ active.detail }}</p>
        <dl v-if="active.observations.length"><div v-for="(read, i) in active.observations" :key="i">
          <dt>{{ observationLabel(read) }}<small v-if="read.cell !== undefined">{{ game.model.cells[read.cell].name }}<template v-if="read.group !== undefined"> · group #{{ read.group }}</template></small></dt><dd>{{ formatSimValue(read.field, read.value) }}</dd>
        </div></dl>
        <button v-if="registry.has(active.rule) && !game.ended" class="dev-button" @click="emit('inspect', active.rule)">Preview this rule for {{ formatMonth(game.model.tick + 1) }} →</button>
        <p v-else-if="formerRules[active.rule]">{{ formerRules[active.rule] }}</p>
      </article>
      <section><h3>Later consequences · {{ children.length }}</h3>
        <p v-if="!children.length">No later record cites this change yet.</p>
        <div class="chain-nodes">
          <button v-for="child in children.slice(0, childLimit)" :key="child.id" class="chain-node" @click="follow(child.id)">
            <small>{{ formatMonth(child.tick) }} · {{ child.rule }}</small>{{ child.title }} <span aria-hidden="true">→</span>
          </button>
          <button v-if="children.length > childLimit" class="dev-button" @click="childLimit += 16">Show more consequences</button>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.recorded { max-width: 1400px; margin: 0 auto; padding: 1.4rem; color: #e2e8e2; }
.recorded header, .chain-controls { display: flex; gap: 1rem; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.recorded h2 { font-size: 1.4rem; margin: 0; }.recorded p { color: #a7b6ac; }
.chain-controls { justify-content: flex-start; margin: 1rem 0; }
.recorded label { display: flex; align-items: center; gap: .5rem; color: #b8c6c1; font-size: .82rem; }
.recorded input, .recorded select { min-width: 0; max-width: 100%; color: #e8eee8; background: #192323; border: 1px solid #465653; padding: .5rem; }
.record-select { margin-bottom: 1.2rem; }
.journal-pages { display: flex; align-items: center; gap: .75rem; margin-bottom: .85rem; font-size: .82rem; }
.chain-back { margin-bottom: .85rem; }
.chain-graph { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.3fr) minmax(0,1fr); align-items: start; gap: 1.4rem; }
.chain-graph h3 { margin: 0 0 .75rem; }.chain-nodes { display: grid; gap: .5rem; max-height: 360px; overflow: auto; }
.chain-node, .chain-focus { text-align: left; padding: .8rem; border: 1px solid #496161; background: #182527; color: #e4eee6; border-radius: .35rem; }
.chain-node:hover, .chain-node:focus-visible { border-color: #8ed3c5; }.chain-node span { color: #8ed3c5; }
.chain-graph small { display: block; color: #abc2bd; font: .71rem/1.5 monospace; overflow-wrap: anywhere; }
.chain-focus { border-color: #81bdaf; }.chain-focus h3 { margin-top: .55rem; }
.chain-focus dl > div { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; border-top: 1px solid #344d4a; padding: .3rem 0; }
.chain-focus dd { font-variant-numeric: tabular-nums; margin: 0; }
@media(max-width:800px){.chain-graph { grid-template-columns: 1fr; }.chain-focus { grid-row: 1; }.record-select { flex-wrap: wrap; }}
</style>
