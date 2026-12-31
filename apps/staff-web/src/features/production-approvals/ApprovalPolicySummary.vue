<script setup lang="ts">
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import type {ProductionApprovalPolicyDocument} from '../../../../../packages/contracts/production-approvals.js';
import {en,bs} from './messages';
defineProps<{document:ProductionApprovalPolicyDocument|null}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?bs:en);
</script>
<template>
 <ol v-if="document?.format===2||document?.format===3" class="stage-summary" :aria-label="m.stageOrder">
  <li v-for="stage in document.stages" :key="stage.stageId"><h4>{{stage.name}}</h4><p>{{m.quorum}}: {{stage.quorum}}</p><ul><li v-for="reviewer in stage.reviewers" :key="reviewer.membershipId">{{reviewer.name}}</li></ul></li>
 </ol>
 <template v-else><ul><li v-for="reviewer in document?.reviewers??[]" :key="reviewer.membershipId">{{reviewer.name}}</li></ul><p>{{m.quorum}}: {{document?.quorum??m.none}}</p></template>
 <section v-if="document?.format===3"><h4>{{m.conditionsTitle}}</h4><p>{{m.conditionsHelp}}</p><ol><li v-for="condition in document.conditions" :key="condition.conditionId">{{m[condition.fact]}} · {{m[condition.operator]}} {{condition.threshold}}</li></ol></section>
</template>
<style scoped>.stage-summary{padding-inline-start:1.5rem;min-width:0;overflow-wrap:anywhere}.stage-summary>li{margin-block:.75rem}.stage-summary h4,.stage-summary p{margin-block:.35rem}</style>
