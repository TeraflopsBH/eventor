<script setup lang="ts">
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import type {ProductionApprovalConditionEvaluation} from '../../../../../packages/contracts/production-approvals.js';
import {en,bs} from './messages';
defineProps<{evaluation:ProductionApprovalConditionEvaluation;title:string;synthetic?:boolean}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?bs:en);
</script>
<template><section class="condition-evaluation" :aria-label="title" data-condition-evaluation><h4>{{title}}</h4><p v-if="synthetic">{{m.syntheticOnly}}</p><p role="status">{{evaluation.allSatisfied?m.allConditionsPass:m.conditionsFail}}</p><ol><li v-for="condition in evaluation.conditions" :key="condition.conditionId">{{m[condition.fact]}} · {{m[condition.operator]}} {{condition.threshold}} · {{m.conditionActual}}: {{condition.actual}} · {{condition.satisfied?m.conditionMet:m.conditionNotMet}}</li></ol></section></template>
<style scoped>.condition-evaluation{min-width:0;overflow-wrap:anywhere}ol{padding-inline-start:1.5rem}li{margin-block:.4rem}</style>
