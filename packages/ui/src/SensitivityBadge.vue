<script setup lang="ts">
import { computed } from 'vue';
import type { SensitivityLevel } from '@lifeos/contracts';
import { sensitivityMeta } from './sensitivity';

const props = defineProps<{ level: SensitivityLevel }>();

const meta = computed(() => sensitivityMeta[props.level]);
</script>

<template>
  <span
    class="lifeos-sensitivity-badge"
    :data-tone="meta.tone"
    :title="meta.description"
    :aria-label="`敏感等级：${meta.label}`"
  >
    {{ meta.shortLabel }}
  </span>
</template>
