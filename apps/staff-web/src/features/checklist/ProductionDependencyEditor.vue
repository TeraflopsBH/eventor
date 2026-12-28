<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {dependencyEn,dependencyBs} from './dependency-messages';
import {formatPlanInstant} from './production-plan-time';
import type {ProductionDependencyAnalysis,ProductionDependencyDocument,ProductionDependencyLink} from '../../../../../packages/contracts/production-dependencies.js';
const props=defineProps<{tasks:{taskId:string;label:string}[];analysis:ProductionDependencyAnalysis|null;canApply:boolean;editable:boolean;disabled:boolean;timezone:string}>();
const document=defineModel<ProductionDependencyDocument>({required:true});
const emit=defineEmits<{preview:[];apply:[];preparing:[boolean]}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?dependencyBs:dependencyEn);
const predecessor=ref(''),successor=ref(''),kind=ref<ProductionDependencyLink['kind']>('finish_start'),lag=ref(0),ack=ref(false);
const label=(id:string)=>props.tasks.find(t=>t.taskId===id)?.label??id;
const date=(value:string|null)=>formatPlanInstant(value,locale.value,props.timezone);
function seconds(value:string){try{const n=BigInt(value),abs=n<0n?-n:n,fraction=String(abs%1000000n).padStart(6,'0').replace(/0+$/,'');return(n<0n?'−':'')+String(abs/1000000n)+(fraction?(locale.value==='bs-BA'?',':'.')+fraction:'');}catch{return '—';}}
function add(){if(props.disabled||!props.editable||!predecessor.value||!successor.value||predecessor.value===successor.value||!Number.isInteger(lag.value)||Math.abs(lag.value)>2678400||document.value.links.length>=600)return;
 document.value={schemaVersion:1,links:[...document.value.links,{id:crypto.randomUUID(),predecessorTaskId:predecessor.value,successorTaskId:successor.value,kind:kind.value,lagSeconds:lag.value}]};clear();ack.value=false;
}
function remove(id:string){if(props.disabled||!props.editable)return;document.value={schemaVersion:1,links:document.value.links.filter(l=>l.id!==id)};}
const preparing=computed(()=>!!predecessor.value||!!successor.value||kind.value!=='finish_start'||lag.value!==0);
watch(preparing,value=>emit('preparing',value));
onBeforeUnmount(()=>emit('preparing',false));
function clear(){predecessor.value='';successor.value='';kind.value='finish_start';lag.value=0;}
watch(()=>props.analysis,()=>{ack.value=false;});
</script>
<template>
 <section class="dependencies" data-production-dependencies>
  <h4>{{m.dependencies}}</h4><p>{{m.dependencyIntro}}</p><p v-if="!document.links.length">{{m.noLinks}}</p>
  <ul class="links"><li v-for="link in document.links" :key="link.id"><strong>{{label(link.predecessorTaskId)}} → {{label(link.successorTaskId)}}</strong><p>{{m[link.kind]}} · {{m.lag}}: {{link.lagSeconds}}</p><button v-if="editable" type="button" class="button button-quiet" :disabled="disabled" @click="remove(link.id)">{{m.removeLink}} — {{label(link.predecessorTaskId)}} → {{label(link.successorTaskId)}}</button></li></ul>
  <fieldset v-if="editable" :disabled="disabled||document.links.length>=600"><legend>{{m.addLink}}</legend>
   <label>{{m.predecessor}}<select v-model="predecessor" :aria-label="m.predecessor"><option value="">—</option><option v-for="t in tasks" :key="t.taskId" :value="t.taskId">{{t.label}}</option></select></label>
   <label>{{m.successor}}<select v-model="successor" :aria-label="m.successor"><option value="">—</option><option v-for="t in tasks.filter(t=>t.taskId!==predecessor)" :key="t.taskId" :value="t.taskId">{{t.label}}</option></select></label>
   <label>{{m.kind}}<select v-model="kind" :aria-label="m.kind"><option v-for="k in ['finish_start','start_start','finish_finish'] as const" :key="k" :value="k">{{m[k]}}</option></select></label>
   <label>{{m.lag}}<input v-model.number="lag" type="number" step="1" min="-2678400" max="2678400" :aria-label="m.lag"></label>
   <button type="button" class="button button-quiet" :disabled="!predecessor||!successor||!Number.isInteger(lag)||Math.abs(lag)>2678400" @click="add">{{m.addLink}}</button>
   <button type="button" class="button button-quiet" :disabled="!preparing" @click="clear">{{m.clearPreparation}}</button>
  </fieldset>
  <button v-if="editable" type="button" class="button button-quiet" :disabled="disabled||preparing" @click="emit('preview')">{{m.preview}}</button>
  <section v-if="analysis" data-production-analysis :aria-label="m.analysis"><h4>{{m.analysis}}</h4><p>{{m.assumptions}}</p><p>{{m.horizon}}: {{date(analysis.horizonEndsAt)}}</p><p role="status">{{analysis.feasible?m.feasible:m.conflicting}}</p>
   <ul><li v-for="(d,index) in analysis.diagnostics" :key="index"><p>{{m[d.code]}}</p><p v-if="d.code==='cycle'">{{d.blockedTaskIds.map(label).join(' · ')}}</p><p v-if="d.code==='temporal_conflict'">{{label(d.predecessorTaskId)}} → {{label(d.successorTaskId)}} · {{m.shift}}: {{seconds(d.requiredShiftMicroseconds)}} {{m.seconds}}</p></li></ul>
   <details v-if="analysis.nodes.length"><summary>{{m.nodeTimes}}</summary><ul><li v-for="node in analysis.nodes" :key="node.taskId"><strong>{{label(node.taskId)}}</strong><p>{{m.earliest}}: {{date(node.earliestStartsAt)}}</p><p>{{m.latest}}: {{date(node.latestStartsAt)}}</p><p>{{m.slack}}: {{seconds(node.slackMicroseconds)}} {{m.seconds}} <strong v-if="node.critical">· {{m.critical}}</strong></p></li></ul></details>
   <section v-if="analysis.advisoryChanges.length" data-production-advice><h5>{{m.advice}}</h5><ol><li v-for="change in analysis.advisoryChanges" :key="change.taskId"><strong>{{label(change.taskId)}}</strong><p>{{m.before}}: {{date(change.beforeStartsAt)}} — {{date(change.beforeEndsAt)}}</p><p>{{m.after}}: {{date(change.suggestedStartsAt)}} — {{date(change.suggestedEndsAt)}}</p></li></ol>
    <template v-if="editable&&canApply"><p>{{m.applyHelp}}</p><label class="check"><input v-model="ack" type="checkbox" :disabled="disabled">{{m.adviceAck}}</label><button type="button" class="button button-primary" :disabled="disabled||!ack" @click="emit('apply')">{{m.apply}}</button></template>
   </section>
  </section>
 </section>
</template>
<style scoped>
.dependencies,fieldset{display:grid;gap:.7rem;min-width:0}.dependencies{border-inline-start:2px solid var(--accent);padding-inline-start:.8rem}.links{list-style:none;padding:0}li{overflow-wrap:anywhere;margin-bottom:.7rem}fieldset{padding:.7rem;border:1px solid #b7c8c1;border-radius:.5rem}label{display:grid;gap:.3rem}input,select,button{font:inherit;min-height:2.6rem;max-width:100%;box-sizing:border-box}input,select{padding:.4rem;width:100%}.check{display:flex;gap:.6rem;align-items:start}.check input{width:auto;min-height:1.3rem;flex:none}button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}button:disabled{opacity:.6}
</style>
