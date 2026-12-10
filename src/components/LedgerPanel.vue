<script setup lang="ts">
import { t } from '../i18n';
import { computed } from 'vue';
import type { Game } from '../sim/types';
import { formatMonth, label } from '../ui/format';

import { articleBody, articleTitle } from '../ui/panel-text';

const props = defineProps<{
  game: Game;
  feedFilter: string;
}>();

const emit = defineEmits<{
  'update:feedFilter': [value: string];
  causes: [ids: string[]];
  locate: [cell: number];
}>();

const filters = ['all', 'dispatch', 'economy', 'politics', 'culture', 'briefing'] as const;
const articles = computed(() => props.game.articles.filter(
  article => props.feedFilter === 'all' || article.category === props.feedFilter,
));

function updateFilter(event: Event): void {
  emit('update:feedFilter', (event.target as HTMLSelectElement).value);
}
</script>

<template>
  <div class="ledger-heading">
    <div><span class="eyebrow">{{ t("INDEPENDENT VOICES. A SHARED STORY.") }}</span><h2>{{ t("The Commonwealth Ledger") }}</h2><p>{{ t("Reports from the places behind the numbers.") }}</p></div>
    <select id="feed-filter" :aria-label="t('Filter news')" :value="feedFilter" @change="updateFilter">
      <option v-for="value in filters" :key="value" :value="value">{{ t(value === 'all' ? 'All stories' : label(value)) }}</option>
    </select>
  </div>

  <div class="news-grid">
    <article v-for="article in articles.slice(0, 60)" :key="article.id" class="news-card">
      <div class="article-meta"><span class="category" :class="article.tone">{{ t(article.category) }}</span><time>{{ formatMonth(article.tick) }}</time></div>
      <h3>{{ articleTitle(article, game) }}</h3>
      <p>{{ articleBody(article) }}</p>
      <div class="byline">{{ t(article.voice) }}</div>
      <div class="news-actions">
        <button v-if="article.causeIds.length" class="text-button" @click="emit('causes', article.causeIds)">{{ t("Follow the causes ↗") }}</button>
        <span v-else class="muted">{{ t("Your story is just beginning.") }}</span>
        <button v-if="article.cell !== undefined" class="text-button" @click="emit('locate', article.cell)">{{ t("Locate on map ⌖") }}</button>
      </div>
    </article>
    <p v-if="!articles.length" class="empty">{{ t("No reports in this section yet. Advance the country a few months.") }}</p>
  </div>

  <p class="small muted">
    {{ t("Dispatches use predefined text grounded in simulation events. Voices are fictional.") }}
    <template v-if="articles.length > 60"> {{ t("Showing the 60 latest of {1} reports; the complete archive is retained in your save.", [(articles.length)]) }}</template>
  </p>
</template>
