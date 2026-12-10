<script setup lang="ts">
import { t } from '../i18n';
import { computed, ref, watch } from 'vue';
import { forecastBudget } from '../sim/policy';
import type { Action, Game, Scope } from '../sim/types';
import { MONTHLY_STAPLE_KG } from '../sim/units';
import { formatDecimal, formatMoney } from '../ui/format';
import DecimalInput from './DecimalInput.vue';

const props = defineProps<{ game: Game; selected: Set<number> }>();
const emit = defineEmits<{ preview: [input: Action | Action[]]; pauseEditing: [] }>();

const policy = computed(() => props.game.model.policy);
const forecast = computed(() => forecastBudget(props.game.model));
const income = ref(0);
const business = ref(0);
const police = ref(0);
watch(
  () => [props.game.model.seed, policy.value.incomeTax, policy.value.businessTax, policy.value.spending.police] as const,
  ([, incomeRate, businessRate, policeRate]) => {
    income.value = incomeRate * 100;
    business.value = businessRate * 100;
    police.value = policeRate;
  },
  { immediate: true },
);

const draft = computed(() => {
  const actions: Action[] = [];
  if (Math.abs(income.value / 100 - policy.value.incomeTax) > 1e-9) {
    actions.push({ type: 'tax', tax: 'incomeTax', rate: income.value / 100 });
  }
  if (Math.abs(business.value / 100 - policy.value.businessTax) > 1e-9) {
    actions.push({ type: 'tax', tax: 'businessTax', rate: business.value / 100 });
  }
  if (police.value !== policy.value.spending.police) {
    actions.push({ type: 'spending', service: 'police', amount: police.value });
  }
  return actions;
});

const place = ref<string>('selected');
const scope = computed<Scope>(() => {
  if (place.value === 'national') return { kind: 'national' };
  if (place.value === 'selected') return { kind: 'cells', ids: [...props.selected].sort((a, b) => a - b) };
  return { kind: 'region', id: Number(place.value) };
});
const hasPlace = computed(() => place.value !== 'selected' || props.selected.size > 0);
const grant = ref(0.5);
const roadCost = ref(1000);
const taxRateText = (rate: number) => formatDecimal(rate / 100, { style: 'percent', maximumFractionDigits: 2 });
const laws = [
  { id: 'foodPriceControls', name: 'Grain price ceiling', description: () => t('Cap the posted price of a {1} kg monthly grain ration at ₡1.', MONTHLY_STAPLE_KG) },
  { id: 'freeMovement', name: 'Freedom of movement', description: () => t('Let households move to a neighboring settlement.') },
] as const;
</script>

<template>
  <div class="cabinet-layout" @focusin="emit('pauseEditing')">
    <div class="cabinet-main">
      <div class="section-intro">
        <div><h2>{{ t("Taxes and patrols") }}</h2><p>{{ t("Households keep what is left of their pay. Patrols draw on tax receipts and the treasury. When the money runs short, the council can pay for fewer hours.") }}</p></div>
      </div>
      <form class="fiscal-order policy-card" @submit.prevent="emit('preview', draft)">
        <div class="fiscal-rates">
          <label for="income-tax">{{ t("Income tax") }} <output for="income-tax">{{ taxRateText(income) }}</output>
            <input id="income-tax" v-model.number="income" name="income" type="range" min="0" max="65" />
            <small>{{ t("On residents’ gross earnings.") }}</small>
          </label>
          <label for="business-tax">{{ t("Business tax") }} <output for="business-tax">{{ taxRateText(business) }}</output>
            <input id="business-tax" v-model.number="business" name="business" type="range" min="0" max="65" />
            <small>{{ t("On local output after gross earnings are deducted.") }}</small>
          </label>
        </div>
        <label for="police-budget">{{ t("Police budget (₡ per resident per month)") }}
          <DecimalInput id="police-budget" v-model="police" :max="2" :step="0.01" />
        </label>
        <button class="primary" :disabled="game.ended || !draft.length">{{ t("Review budget →") }}</button>
      </form>

      <details class="other-orders">
        <summary>{{ t("Farm grants, roads and laws") }}</summary>
        <label for="order-area">{{ t("Where should the money go?") }}
          <select id="order-area" v-model="place">
            <option value="selected">{{ t("Selected on the map ({1})", [(selected.size)]) }}</option>
            <option value="national">{{ t("Whole country") }}</option>
            <option v-for="(region, index) in game.model.regions" :key="region" :value="String(index)">{{ region }}</option>
          </select>
        </label>
        <p v-if="!hasPlace" class="small muted">{{ t("Select a settlement on the map, or choose a region here.") }}</p>
        <div class="local-orders">
          <form class="policy-card" @submit.prevent="emit('preview', { type: 'subsidy', sector: 'agriculture', amount: grant, scope })">
            <h3>{{ t("Pay farmers a grant") }}</h3>
            <label for="farm-grant">{{ t("₡ per employed farmer per month") }}
              <DecimalInput id="farm-grant" v-model="grant" :max="3" :step="0.05" />
            </label>
            <button class="outline" :disabled="game.ended || !hasPlace">{{ t("Review farm grant →") }}</button>
            <small v-if="place === 'national' && game.model.localSubsidies.some(item => item.sector === 'agriculture')">{{ t("A national grant replaces the farm grants already set in individual places.") }}</small>
          </form>
          <form class="policy-card" @submit.prevent="emit('preview', { type: 'invest', project: 'transport', amount: roadCost, scope })">
            <h3>{{ t("Improve the roads") }}</h3>
            <label for="road-cost">{{ t("One-time cost (₡)") }}
              <input id="road-cost" v-model.number="roadCost" type="number" min="1" step="1" required />
            </label>
            <button class="outline" :disabled="game.ended || !hasPlace">{{ t("Review road project →") }}</button>
          </form>
        </div>
        <div class="law-list">
          <div v-for="law in laws" :key="law.id" class="law">
            <div><h3>{{ t(law.name) }} <span class="status-pill" :class="{ on: policy.laws[law.id] }">{{ t(policy.laws[law.id] ? 'In force' : 'Not in force') }}</span></h3>
              <p>{{ law.description() }}</p></div>
            <button class="outline" :disabled="game.ended" @click="emit('preview', { type: 'law', law: law.id, enabled: !policy.laws[law.id] })">{{ t(policy.laws[law.id] ? 'Review repeal' : 'Review enactment') }} →</button>
          </div>
        </div>
      </details>
    </div>
    <aside class="budget-note">
      <h3>{{ t("The public purse") }}</h3>
      <dl>
        <div><dt>{{ t("Treasury on hand") }}</dt><dd>{{ formatMoney(game.model.treasury) }}</dd></div>
        <div v-if="game.model.debt"><dt>{{ t("Public debt") }}</dt><dd>{{ formatMoney(game.model.debt) }}</dd></div>
        <div><dt>{{ t("Expected monthly taxes") }}</dt><dd>{{ formatMoney(forecast.revenue) }}</dd></div>
        <div><dt>{{ t("Expected monthly spending") }}</dt><dd>{{ formatMoney(forecast.spending) }}</dd></div>
        <div v-if="forecast.interest"><dt>{{ t("Monthly interest") }}</dt><dd>{{ formatMoney(forecast.interest) }}</dd></div>
        <div class="budget-total"><dt>{{ t("Expected monthly balance") }}</dt><dd :class="forecast.balance < 0 ? 'negative' : 'positive'">{{ formatMoney(forecast.balance) }}</dd></div>
      </dl>
      <p>{{ t("These estimates use the rates in force. Review a budget to see what your changes would cost.") }}</p>
    </aside>
  </div>
</template>

<style scoped>
.fiscal-order { display: grid; gap: 1.15rem; }
.fiscal-rates, .local-orders { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.25rem; }
.fiscal-order label { display: block; margin: 0; }
.fiscal-order small { color: var(--muted); }
#police-budget { max-width: 13rem; }
.fiscal-order button { justify-self: start; margin: 0; }
.other-orders { margin-top: 1.25rem; padding-top: .9rem; border-top: 1px solid var(--line); }
.other-orders > summary { font-size: .87rem; }
.other-orders > label { max-width: 22rem; }
.local-orders { margin: 1rem 0; gap: .75rem; }
@media (max-width: 620px) { .fiscal-rates, .local-orders { grid-template-columns: 1fr; } }
</style>
