<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { locale, t } from '../i18n';
import { formatDecimal } from '../ui/format';

const props = defineProps<{ max: number; step: number }>();
const amount = defineModel<number>({ required: true });
const field = ref<HTMLInputElement>();
const french = computed(() => locale.value === 'fr');

const displayedAmount = () => french.value
  ? formatDecimal(amount.value, { useGrouping: false, maximumFractionDigits: 20 })
  : String(amount.value);
const draft = ref(displayedAmount());

// Some browsers silently discard commas in number fields. In French, accept
// text and use the same native number constraints on its normalized value.
const validator = document.createElement('input');
validator.type = 'number';
validator.min = '0';
validator.required = true;

function normalized(value: string): string {
  return value.trim().replace(',', '.');
}

function edit(event: Event): void {
  const input = event.target as HTMLInputElement;
  draft.value = input.value;
  if (!french.value) {
    if (input.validity.valid) amount.value = input.valueAsNumber;
    return;
  }

  validator.max = String(props.max);
  validator.step = String(props.step);
  validator.value = normalized(input.value);
  if (validator.validity.valid) {
    input.setCustomValidity('');
    amount.value = validator.valueAsNumber;
  } else {
    input.setCustomValidity(t('Enter a number from 0 to {1} in increments of {2}.', formatDecimal(props.max), formatDecimal(props.step)));
  }
}

watch([french, amount], ([language, value], [previousLanguage]) => {
  const entered = normalized(draft.value);
  if (language === previousLanguage && entered && Number(entered) === value) return;
  draft.value = displayedAmount();
  field.value?.setCustomValidity('');
});
</script>

<template>
  <input ref="field" :type="french ? undefined : 'number'" inputmode="decimal" :value="draft"
    min="0" :max="max" :step="step" required @input="edit" />
</template>
