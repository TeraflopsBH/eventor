<script setup lang="ts">
import {useI18n} from "vue-i18n";
import type {BookingDateBlock} from "../../api";
import {formatDateTime} from "../../i18n/format";
defineProps<{blocks:BookingDateBlock[]}>();
const {t,locale}=useI18n();
function date(value:string,zone:string){try{return formatDateTime(value,locale.value,zone);}catch{return value;}}
</script>
<template>
 <ol class="date-intervals"><li v-for="(block,index) in blocks" :key="index">
  <strong>{{block.label}}</strong><p>{{block.timezoneName}}<template v-if="block.quantity!==null"> · {{t('bookingDate.quantity',{quantity:block.quantity})}}</template></p>
  <p>{{t('bookingDate.original')}}: {{date(block.originalStartsAt,block.timezoneName)}} – {{date(block.originalEndsAt,block.timezoneName)}}</p>
  <p v-if="block.proposedStartsAt&&block.proposedEndsAt">{{t('bookingDate.proposed')}}: {{date(block.proposedStartsAt,block.timezoneName)}} – {{date(block.proposedEndsAt,block.timezoneName)}}</p>
  <p v-if="typeof block.available==='boolean'">{{t(block.available?'bookingDate.available':'bookingDate.unavailable')}}</p>
 </li></ol>
</template>
<style scoped>
.date-intervals{padding-inline-start:1.4rem;overflow-wrap:anywhere;}li+li{margin-top:1rem;}p{margin:.25rem 0;}
</style>
