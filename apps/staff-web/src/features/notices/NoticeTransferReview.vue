<script setup lang="ts">
import {onMounted,ref} from "vue";
import {useI18n} from "vue-i18n";
import type {BookingDisruptionNotice} from "../../api";
import {formatDateTime} from "../../i18n/format";
defineProps<{id:string;title:string;notice:Omit<BookingDisruptionNotice,"noticeId">;context:{label:string;value:string}[];help:string;busy:boolean;attempted:boolean}>();
defineEmits<{confirm:[];edit:[]}>();
const {t,locale}=useI18n();const heading=ref<HTMLElement|null>(null);
onMounted(()=>heading.value?.focus());
</script>
<template>
 <section class="notice-transfer-review" :aria-labelledby="id">
  <h5 :id="id" ref="heading" tabindex="-1">{{title}}</h5>
  <dl><template v-for="(item,index) in context" :key="index"><dt>{{item.label}}</dt><dd>{{item.value}}</dd></template></dl>
  <h6>{{notice.noticeCode}}</h6><p class="public-summary">{{notice.publicSummary}}</p>
  <p>{{t("bookingDisruption.category")}}: {{notice.reasonCategory}}</p>
  <p>{{t("eventDisruptionInbox.issuedAt")}}: {{formatDateTime(notice.issuedAt,locale)}}</p>
  <p v-if="notice.affectedFrom">{{t("eventDisruptionInbox.from")}}: {{formatDateTime(notice.affectedFrom,locale)}}</p>
  <p v-if="notice.affectedUntil">{{t("eventDisruptionInbox.until")}}: {{formatDateTime(notice.affectedUntil,locale)}}</p>
  <p>{{help}}</p>
  <div class="toolbar"><button type="button" class="button button-primary" :disabled="busy" @click="$emit('confirm')">{{t(attempted?"partnerNotice.retry":"partnerNotice.confirm")}}</button><button v-if="!attempted" type="button" class="button button-secondary" :disabled="busy" @click="$emit('edit')">{{t("common.edit")}}</button></div>
 </section>
</template>
<style scoped>
.notice-transfer-review {display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem;min-width:0;padding:1rem;border:1px solid var(--border);border-radius:9px;overflow-wrap:anywhere;}
dl {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:.6rem;margin:0;}dd {margin:0;min-width:0;}dt {color:var(--muted);}.public-summary {white-space:pre-wrap;}.toolbar {display:flex;flex-wrap:wrap;gap:.6rem;}h5:focus {outline:2px solid var(--accent);outline-offset:3px;}h6 {margin:0;font:inherit;font-weight:600;}
@media(max-width:600px){dl {grid-template-columns:minmax(0,1fr);}dd {margin-bottom:.5rem;}}
</style>
