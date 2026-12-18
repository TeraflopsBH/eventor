<script setup lang="ts">
import {onMounted,toRef} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type GuestFieldSelection,type GuestFieldBulkResult} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {useBulkGuestFields} from "./useBulkGuestFields";
const props=defineProps<{eventId:string;guests:GuestFieldSelection[];disabled:boolean}>();
const emit=defineEmits<{busy:[value:boolean];completed:[value:GuestFieldBulkResult];denied:[failure:unknown];close:[];refresh:[]}>();
const {t}=useI18n();
const {definitions,fieldId,field,draft,clearValue,busy,error,hasPending,load,save}=useBulkGuestFields({
 eventId:toRef(props,'eventId'),guests:toRef(props,'guests'),disabled:toRef(props,'disabled'),api,
 translate:key=>t(key),formatError:cause=>cause instanceof ApiError?formatApiError(cause,t):t('eventGuests.fields.failed'),
 confirm:(count,label,clear)=>window.confirm(t(clear?'eventGuests.bulkFields.confirmClear':'eventGuests.bulkFields.confirmSet',{count,label})),
 busy:value=>emit('busy',value),completed:result=>emit('completed',result),denied:cause=>emit('denied',cause),
});
onMounted(load);
</script>
<template>
 <section class="bulk-guest-fields panel" :aria-label="t('eventGuests.bulkFields.title')" :aria-busy="busy">
  <h3>{{t('eventGuests.bulkFields.title')}}</h3>
  <p>{{t('eventGuests.bulkFields.help',{count:guests.length})}}</p>
  <p v-if="error" role="alert" class="message message-error">{{error}}</p>
  <p v-if="error&&hasPending">{{t('eventGuests.bulkFields.retryHelp')}}</p>
  <button type="button" class="button button-secondary" :disabled="busy||disabled" @click="emit('refresh')">{{t('common.refresh')}}</button>
  <button type="button" class="button button-quiet" @click="emit('close')">{{t('common.close')}}</button>
  <p v-if="definitions&&!definitions.length">{{t('eventGuests.fields.empty')}}</p>
  <form v-if="definitions" @submit.prevent="save">
   <label>{{t('eventGuests.bulkFields.field')}}
    <select v-model="fieldId" :aria-label="t('eventGuests.bulkFields.field')" required :disabled="busy||disabled">
     <option value="" disabled>{{t('eventGuests.bulkFields.chooseField')}}</option>
     <option v-for="choice in definitions" :key="choice.fieldId" :value="choice.fieldId">{{choice.label}}{{choice.retired?' · '+t('eventGuests.fields.retired'):''}}</option>
    </select>
   </label>
   <template v-if="field">
    <label class="checkbox-label"><input v-model="clearValue" type="checkbox" :disabled="busy||disabled">{{t('eventGuests.bulkFields.clear')}}</label>
    <label v-if="!clearValue">{{t('eventGuests.bulkFields.value')}}
     <select v-if="field.valueType==='boolean'" v-model="draft" :aria-label="t('eventGuests.bulkFields.value')" required :disabled="busy||disabled||field.retired">
      <option value="" disabled>{{t('eventGuests.bulkFields.chooseValue')}}</option><option value="true">{{t('eventGuests.fields.yes')}}</option><option value="false">{{t('eventGuests.fields.no')}}</option>
     </select>
     <input v-else-if="field.valueType==='text'" v-model="draft" :aria-label="t('eventGuests.bulkFields.value')" type="text" required maxlength="1000" :disabled="busy||disabled||field.retired">
     <input v-else :value="draft" @input="draft=($event.target as HTMLInputElement).value" :aria-label="t('eventGuests.bulkFields.value')" type="number" step="1" required :disabled="busy||disabled||field.retired">
    </label>
    <p v-if="field.retired">{{t('eventGuests.bulkFields.retiredHelp')}}</p>
    <button class="button button-primary" type="submit" :disabled="busy||disabled||field.retired&&!clearValue">{{t('eventGuests.bulkFields.apply')}}</button>
   </template>
  </form>
 </section>
</template>
<style scoped>
.bulk-guest-fields,.bulk-guest-fields form{display:grid;gap:.7rem;min-width:0;overflow-wrap:anywhere}
.bulk-guest-fields label{min-width:0}.bulk-guest-fields textarea{width:100%;max-width:100%;box-sizing:border-box;font:inherit}
</style>
