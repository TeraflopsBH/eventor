<script setup lang="ts">
import {computed} from 'vue';
import {useI18n} from 'vue-i18n';
import type {ProductionApprovalSubject} from '../../../../../packages/contracts/production-approvals.js';
import {formatPlanInstant} from '../checklist/production-plan-time';
import {en,bs} from './messages';
const props=defineProps<{subject:ProductionApprovalSubject}>(),{locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?bs:en);
const revision=computed(()=>props.subject.revision),source=computed(()=>revision.value?.source),zone=computed(()=>revision.value?.timezone??'UTC');
const date=(v:string|null,z=zone.value)=>formatPlanInstant(v,locale.value,z);
const name=(id:string)=>source.value?.placedTasks.find(t=>t.taskId===id)?.label??m.value.none;
</script>
<template><section v-if="revision&&source" class="approval-subject" data-approval-subject>
 <h3>{{m.subject}} · {{m.version}} {{revision.version}}</h3><p>{{revision.recordedByName}} · {{date(revision.recordedAt)}} · {{revision.reason}}</p>
 <p>{{m.timezone}}: {{zone}} · {{m.unplanned}}: {{source.unplannedCount}}</p>
 <h4>{{m.windows}}</h4><ol><li v-for="w in revision.windows" :key="w.taskId"><strong>{{name(w.taskId)}}</strong><p>{{date(w.startsAt)}} — {{date(w.endsAt)}}</p></li></ol>
 <h4>{{m.dependencies}}</h4><p v-if="!subject.dependencyDocument.links.length">{{m.none}}</p><ul><li v-for="link in subject.dependencyDocument.links" :key="link.id">{{name(link.predecessorTaskId)}} — {{m[link.kind]}} — {{name(link.successorTaskId)}} · {{m.lag}}: {{link.lagSeconds}}</li></ul>
 <details><summary>{{m.sources}}</summary><p>{{m.schedule}}: {{date(source.context.schedule?.startsAt??null)}} — {{date(source.context.schedule?.endsAt??null)}} · {{m.version}} {{source.context.scheduleRevision}}</p>
  <h4>{{m.sessions}}</h4><ul><li v-for="s in source.context.sessions" :key="s.id">{{s.title}} · {{date(s.startsAt,s.timezone)}} — {{date(s.endsAt,s.timezone)}} · {{s.timezone}} · {{s.cancelled}}</li></ul>
  <h4>{{m.bookings}}</h4><ul><li v-for="b in source.context.bookingReferences" :key="b.id">{{b.bookingId}} · {{b.kind}} · {{b.status}}</li></ul>
  <h4>{{m.spatial}}</h4><ul><li v-for="s in source.context.spatialReferences" :key="s.bindingId">{{s.snapshotId}} · {{s.objectId}} · {{s.mode}} · {{s.sourceHash}}</li></ul>
  <h4>{{m.native}}</h4><ul><li v-for="n in source.context.nativeReferences" :key="n.id">{{m.version}} {{n.version}} · {{n.sourceRevisionId}} · {{n.capacityConfirmationId}} · {{n.sealed}} / {{n.withdrawn}}</li></ul>
 </details>
</section></template>
<style scoped>.approval-subject{border-inline-start:3px solid var(--accent);padding-inline-start:.8rem;overflow-wrap:anywhere}li p{margin-block:.3rem}ul,ol{padding-inline-start:1.4rem}</style>
