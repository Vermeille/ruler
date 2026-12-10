<script setup lang="ts">
import { t } from '../i18n';
import { rulesFor } from '../sim/rules';
import type { Model } from '../sim/types';
import { label } from '../ui/format';
defineProps<{ model: Model }>();
</script>

<template>
  <div class="section-intro">
    <div><span class="eyebrow">{{ t("THE COUNTRY BENEATH THE STORIES") }}</span><h2>{{ t("Simple rules. Interconnected lives.") }}</h2><p>{{ t("Each month follows this sequence. Local conditions shape what happens next.") }}</p></div>
  </div>
  <div class="rule-grid">
    <div v-for="(rule, index) in rulesFor(model)" :key="rule.id" class="rule-card">
      <span class="rule-number">{{ String(index + 1).padStart(2, '0') }}</span>
      <div><h3>{{ t(label(rule.phase)) }}</h3><p>{{ t(rule.description) }}</p></div>
    </div>
  </div>
  <p class="small muted">{{ t("Money moves between private, treasury, and external accounts. Food is produced, eaten, traded, or spoiled. Events use seeded probabilities. Indices move gradually toward conditions implied by the rules.") }}</p>
</template>
