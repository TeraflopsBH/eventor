<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { api, ApiError } from '../../api';
import EmailRichEditor from './EmailRichEditor.vue';
import { stableEmailValue } from './email-editor-codec';
import type { EmailBlock, EmailDocument, EmailHeaderInline, EmailInline, EmailRender } from '../../../../../packages/contracts/email-document.js';
import type { EmailPublicationMode, EmailStudioAction, EmailStudioCommand, EmailStudioContext, EmailStudioDetail, EmailStudioList,
  EmailStudioPolicyCommand, EmailStudioReview, EmailStudioSelfTestCommand, EmailStudioSelfTestHistory, EmailStudioSelfTestReview } from '../../../../../packages/contracts/email-studio.js';
const props = defineProps<{ organizationId: string }>();
const { locale } = useI18n();
const tr = (en: string, bs: string) => locale.value === 'bs-BA' ? bs : en;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
type EditorHandle = { clearPrivateView(): void };
type Pending = { kind: 'revision'; id: string; body: EmailStudioCommand; key: string }
  | { kind: 'policy'; body: EmailStudioPolicyCommand; key: string }
  | { kind: 'test'; templateId: string; id: string; body: EmailStudioSelfTestCommand; key: string }
  | { kind: 'cancel'; id: string; body: { commandId: string; input: { reviewed: true; reason: string } }; key: string };
const context = ref<EmailStudioContext | null>(null), library = ref<EmailStudioList>({ items: [], total: 0, offset: 0 });
const history = ref<EmailStudioSelfTestHistory>({ items: [], total: 0, offset: 0 }), detail = ref<EmailStudioDetail | null>(null);
const source = ref<EmailDocument>(blank()), title = ref(''), templateId = ref<string>(crypto.randomUUID()), headVersion = ref(0), editing = ref(true);
const bodyEditor = ref<EditorHandle | null>(null), subjectEditor = ref<EditorHandle | null>(null), preheaderEditor = ref<EditorHandle | null>(null), plainEditor = ref<EditorHandle | null>(null);
const validity = ref({ body: true, subject: true, preheader: true, plain: true }), editorEpoch = ref(0), busy = ref(false), cleared = ref(false);
const snapshot = ref(stableEmailValue({ title: title.value, source: source.value })), autosave = ref(true), saving = ref(false), pending = ref<Pending | null>(null);
const review = ref<EmailStudioReview | null>(null), retiring = ref(false), reviewAck = ref(false), reason = ref(''), preview = ref<EmailRender | null>(null);
const selfReview = ref<EmailStudioSelfTestReview | null>(null), selfAck = ref(false), uncertainAck = ref(false), selfReason = ref('');
const policyMode = ref<EmailPublicationMode>('single_operator'), policyAck = ref(false), policyReason = ref('');
const message = ref(''), receipt = ref<{ recordedAt?: string; action?: string; status?: string; mode?: string } | null>(null), receiptElement = ref<HTMLElement | null>(null), conflict = ref<EmailStudioDetail | null>(null);
let generation = 0, timer: ReturnType<typeof setTimeout> | undefined;
const dirty = computed(() => stableEmailValue({ title: title.value, source: source.value }) !== snapshot.value);
const locked = computed(() => busy.value || pending.value !== null || cleared.value);
const validEditors = computed(() => Object.values(validity.value).every(Boolean));
const fields = computed(() => (context.value?.catalogue ?? []).map(field => ({ key: field.key, label: ({
  'organization.name': tr('Organization name','Naziv organizacije'), 'booking.reference': tr('Booking reference','Oznaka rezervacije'),
  'booking.title': tr('Booking title','Naziv rezervacije'), 'booking.startsAt': tr('Booking start','Početak rezervacije'),
  'booking.endsAt': tr('Booking end','Kraj rezervacije'), 'booking.timezone': tr('Booking timezone','Vremenska zona rezervacije'),
  'booking.publicVenue': tr('Public venue name','Javni naziv prostora'),
})[field.key] })));
const previewHtml = computed(() => {
  const render = selfReview.value?.render ?? review.value?.render ?? preview.value;
  if (!render) return '';
  // Display only. Canonical output/hash remains unchanged; links are inert here.
  const html = render.html.replace(/<a\b[^>]*>/g, '<span style="text-decoration:underline">').replace(/<\/a>/g, '</span>');
  return html.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; base-uri &#39;none&#39;; form-action &#39;none&#39;">');
});
const shownRender = computed(() => selfReview.value?.render ?? review.value?.render ?? preview.value);
function blank(): EmailDocument {
  return { schemaVersion: 1, purpose: 'booking_notice', mode: 'rich_email', locale: locale.value === 'bs-BA' ? 'bs-BA' : 'en', catalogueVersion: 'booking_notice_v1',
    subject: [], preheader: [], body: [{ type: 'paragraph', id: crypto.randomUUID(), align: 'start', content: [] }], plainText: { mode: 'generated' } };
}
function date(value: string): string {
  const d = new Date(value); if (!Number.isFinite(d.getTime())) return '—';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(item => [item.type,item.value]));
  return locale.value === 'bs-BA' ? `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}` : `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
function stage(value: string): string {
  return ({ draft: tr('Draft','Nacrt'), in_review: tr('In review','Na pregledu'), approved: tr('Approved','Odobreno'), published: tr('Published','Objavljeno'), retired: tr('Retired','Povučeno'),
    queued: tr('Queued','Na čekanju'), claimed: tr('Preparing','U pripremi'), submitting: tr('Submitting','Slanje u toku'), submitted: tr('Accepted by SMTP; delivery unconfirmed','SMTP prihvatio; isporuka nije potvrđena'),
    failed: tr('Failed','Neuspješno'), uncertain: tr('Uncertain; no automatic resend','Neizvjesno; nema automatskog ponovnog slanja'), cancelled: tr('Cancelled before submission','Otkazano prije slanja') } as Record<string,string>)[value] ?? value;
}
function recordedLabel(value: string): string {
  return ({ save: tr('Draft saved','Nacrt sačuvan'), submit: tr('Submitted for review','Predano na pregled'), approve: tr('Approval recorded','Odobrenje zabilježeno'),
    return: tr('Returned for changes','Vraćeno na izmjene'), publish: tr('Published','Objavljeno'), retire: tr('Retired','Povučeno'),
    single_operator: tr('Single-operator publication policy','Pravila objave jednog operatera'), independent_review: tr('Independent review policy','Pravila nezavisnog pregleda') } as Record<string,string>)[value] ?? stage(value);
}
const validReason = (value: string) => value.trim().length >= 2 && value.trim().length <= 2000 && !/[\p{Cc}\p{Cs}]/u.test(value);
function resetReviews() { review.value = null; selfReview.value = null; reviewAck.value = false; selfAck.value = false; uncertainAck.value = false; preview.value = null; }
function fill(value: EmailStudioDetail, preserveEditorHistory = false) {
  detail.value = value; templateId.value = value.templateId; headVersion.value = value.headVersion;
  source.value = clone(value.source); title.value = value.title; editing.value = value.stage === 'draft' && value.version === value.headVersion && !value.retired;
  snapshot.value = stableEmailValue({ title: title.value, source: source.value }); validity.value = { body: true, subject: true, preheader: true, plain: true };
  if (!preserveEditorHistory) editorEpoch.value++;
  resetReviews(); conflict.value = null;
}
function requestLeave(): boolean {
  return !dirty.value && !pending.value || window.confirm(pending.value
    ? tr('The original action may have completed. Leave and check its saved history later?','Izvorna radnja je možda završena. Napustiti prikaz i kasnije provjeriti sačuvanu historiju?')
    : tr('Leave without saving these local edits?','Napustiti prikaz bez čuvanja lokalnih izmjena?'));
}
function clearPrivateView() {
  generation++; cleared.value = true; clearTimeout(timer); pending.value = null; busy.value = false; saving.value = false;
  for (const editor of [bodyEditor,subjectEditor,preheaderEditor,plainEditor]) editor.value?.clearPrivateView();
  context.value = null; library.value = { items: [], total: 0, offset: 0 }; history.value = { items: [], total: 0, offset: 0 }; detail.value = null;
  source.value = blank(); title.value = ''; templateId.value = ''; headVersion.value = 0; reason.value = ''; selfReason.value = ''; policyReason.value = ''; policyAck.value = false;
  receipt.value = null; conflict.value = null; message.value = ''; resetReviews(); snapshot.value = stableEmailValue({ title: '', source: source.value });
}
defineExpose({ requestLeave, clearPrivateView });
async function perform(operation: (ticket: number) => Promise<void>) {
  if (busy.value || cleared.value) return;
  busy.value = true; message.value = ''; const ticket = generation;
  try { await operation(ticket); }
  catch (error) { if (ticket === generation && !cleared.value) message.value = error instanceof ApiError ? error.message : tr('The reply was not confirmed. Retry the original action.','Odgovor nije potvrđen. Ponovite izvornu radnju.'); }
  finally { if (ticket === generation) busy.value = false; }
}
const current = (ticket: number) => ticket === generation && !cleared.value;
async function refreshData(ticket: number) {
  const [ctx,list] = await Promise.all([api.getEmailStudioContext(props.organizationId),api.listEmailStudioTemplates(props.organizationId,library.value.offset)]);
  if (!current(ticket)) return;
  context.value = ctx.data; library.value = list.data; policyMode.value = ctx.data.policy?.mode ?? 'single_operator'; policyAck.value = false;
  if (ctx.data.canManageDelivery) { const tests = await api.listEmailStudioSelfTests(props.organizationId,history.value.offset); if (current(ticket)) history.value = tests.data; }
  else history.value = { items: [], total: 0, offset: 0 };
}
async function load() { if (locked.value) return; await perform(refreshData); }
async function select(id: string, version?: number, offset = 0, confirmed = false) {
  if (locked.value || !confirmed && !requestLeave()) return;
  await perform(async ticket => { const response = await api.getEmailStudioTemplate(props.organizationId,id,offset,version); if (current(ticket)) fill(response.data); });
}
function newDraft(copy = false, confirmed = false) {
  if (locked.value || !copy && !confirmed && !requestLeave()) return;
  const previous = source.value; detail.value = null; templateId.value = crypto.randomUUID(); headVersion.value = 0; source.value = copy ? clone(previous) : blank();
  title.value = copy ? title.value : ''; editing.value = true; editorEpoch.value++; snapshot.value = copy ? '' : stableEmailValue({ title: title.value, source: source.value });
  receipt.value = null; conflict.value = null; reason.value = ''; resetReviews();
}
function editVersion() { if (locked.value || !detail.value || detail.value.retired) return; editing.value = true; snapshot.value = ''; resetReviews(); }
async function submit(value: Pending) {
  if (busy.value || cleared.value) return;
  pending.value ??= clone(value);
  const original = pending.value;
  await perform(async ticket => {
    try {
      const response = original.kind === 'revision' ? await api.executeEmailStudioTemplate(props.organizationId,original.id,original.body,original.key)
        : original.kind === 'policy' ? await api.executeEmailStudioPolicy(props.organizationId,original.body,original.key)
        : original.kind === 'test' ? await api.queueEmailStudioSelfTest(props.organizationId,original.templateId,original.id,original.body,original.key)
        : await api.cancelEmailStudioSelfTest(props.organizationId,original.id,original.body,original.key);
      if (!current(ticket)) return;
      receipt.value = response.data; pending.value = null; resetReviews(); policyAck.value = false;
      if (original.kind === 'revision') {
        const saved = response.data as { version: number; stage: string };
        headVersion.value = saved.version; editing.value = saved.stage === 'draft'; snapshot.value = stableEmailValue({ title: title.value, source: source.value });
        const loaded = await api.getEmailStudioTemplate(props.organizationId,original.id,0,saved.version);
        if (!current(ticket)) return;
        const preserveHistory = original.body.action === 'save' && stableEmailValue(loaded.data.source) === stableEmailValue(source.value);
        fill(loaded.data,preserveHistory); reason.value = '';
      }
      await refreshData(ticket); await nextTick(); if (current(ticket)) receiptElement.value?.focus();
    } catch (error) {
      if (current(ticket) && original.kind === 'revision' && original.body.action === 'save' && error instanceof ApiError && error.status === 409) {
        try { const remote = await api.getEmailStudioTemplate(props.organizationId,original.id); if (current(ticket)) conflict.value = remote.data; } catch { /* Keep local source and the exact unresolved action. */ }
      }
      throw error;
    }
  });
}
async function save(automatic = false) {
  if (locked.value || !editing.value || !validEditors.value || title.value.trim().length < 2 || title.value.length > 250 || !dirty.value) return;
  if (!automatic && !validReason(reason.value)) return;
  saving.value = true;
  try { await submit({ kind: 'revision', id: templateId.value, key: crypto.randomUUID(), body: { commandId: crypto.randomUUID(), action: 'save', input: {
    expectedVersion: headVersion.value, title: title.value.trim(), source: clone(source.value), reason: automatic ? 'Automatic draft save from the open editor' : reason.value.trim(),
  } } }); } finally { saving.value = false; }
}
function scheduleSave() {
  clearTimeout(timer); resetReviews();
  if (autosave.value && dirty.value && editing.value && !locked.value && validEditors.value && title.value.trim().length >= 2) timer = setTimeout(() => { void save(true); },1500);
}
watch(() => stableEmailValue({ title: title.value, source: source.value }), scheduleSave);
watch([autosave,validEditors,busy], () => { if (!busy.value) { clearTimeout(timer); if (autosave.value && dirty.value && editing.value && !locked.value && validEditors.value) timer = setTimeout(() => { void save(true); },1500); } });
function setBody(value: readonly EmailBlock[] | readonly EmailInline[]) { source.value = { ...source.value, body: value as readonly EmailBlock[] }; }
function setInline(key: 'subject' | 'preheader', value: readonly EmailBlock[] | readonly EmailInline[]) { source.value = { ...source.value, [key]: value as readonly EmailHeaderInline[] }; }
function setPlain(value: readonly EmailBlock[] | readonly EmailInline[]) { source.value = { ...source.value, plainText: { mode: 'authored', content: value as readonly EmailInline[] } }; }
async function regenerate() {
  if (locked.value || !editing.value || !validEditors.value) return;
  if (source.value.plainText.mode === 'authored' && !window.confirm(tr('Replace the authored plain-text alternative with one regenerated from the rich body?','Zamijeniti uređeni obični tekst tekstom ponovo generisanim iz bogatog sadržaja?'))) return;
  await perform(async ticket => { const result = await api.regenerateEmailStudioPlainText(props.organizationId,source.value); if (current(ticket)) source.value = { ...source.value, plainText: { mode: 'authored', content: result.data.content } }; });
}
function useGenerated() {
  if (locked.value || !editing.value || !window.confirm(tr('Use automatically generated plain text instead of the authored alternative?','Koristiti automatski generisan obični tekst umjesto uređene alternative?'))) return;
  source.value = { ...source.value, plainText: { mode: 'generated' } }; validity.value.plain = true;
}
async function showPreview(profile: 'normal' | 'long' | 'missing') {
  if (locked.value || !validEditors.value) return;
  await perform(async ticket => { const response = await api.previewEmailStudioSource(props.organizationId,source.value,profile); if (current(ticket)) { resetReviews(); preview.value = response.data.render; } });
}
async function prepare(retirement = false) {
  if (locked.value || dirty.value || !detail.value || detail.value.version !== headVersion.value) return;
  await perform(async ticket => { const response = await api.reviewEmailStudioTemplate(props.organizationId,templateId.value,headVersion.value,retirement ? 'retirement' : 'content'); if (current(ticket)) { resetReviews(); review.value = response.data; retiring.value = retirement; } });
}
async function act(action: Exclude<EmailStudioAction,'save'>) {
  if (locked.value || dirty.value || !review.value || !reviewAck.value || !validReason(reason.value)) return;
  await submit({ kind: 'revision', id: templateId.value, key: crypto.randomUUID(), body: { commandId: crypto.randomUUID(), action, input: {
    expectedVersion: review.value.version, reviewFingerprint: review.value.reviewFingerprint, reviewed: true, reason: reason.value.trim(),
  } } });
}
async function configurePolicy() {
  if (locked.value || !context.value || !policyAck.value || !validReason(policyReason.value)) return;
  const selected = context.value.policyChoices.find(choice => choice.mode === policyMode.value); if (!selected) return;
  await submit({ kind: 'policy', key: crypto.randomUUID(), body: { commandId: crypto.randomUUID(), input: {
    expectedVersion: context.value.policy?.version ?? 0, mode: policyMode.value, reviewFingerprint: selected.reviewFingerprint, reviewed: true, acknowledgedPolicy: true, reason: policyReason.value.trim(),
  } } });
}
async function prepareSelfTest() {
  if (locked.value || !detail.value?.publication || !context.value?.canTestSend || dirty.value) return;
  await perform(async ticket => { const response = await api.reviewEmailStudioSelfTest(props.organizationId,templateId.value,detail.value!.publication!.version); if (current(ticket)) { resetReviews(); selfReview.value = response.data; } });
}
async function queueSelfTest() {
  const prepared = selfReview.value;
  if (locked.value || !prepared || !selfAck.value || !validReason(selfReason.value) || prepared.unacknowledgedUncertainTestIds.length > 0 && !uncertainAck.value) return;
  await submit({ kind: 'test', templateId: prepared.templateId, id: crypto.randomUUID(), key: crypto.randomUUID(), body: { commandId: crypto.randomUUID(), input: {
    publicationVersion: prepared.publicationVersion, reviewExpiresAt: prepared.reviewExpiresAt, reviewFingerprint: prepared.reviewFingerprint, reviewed: true, acknowledgedSyntheticSelfOnly: true,
    acknowledgedUncertainTestIds: [...prepared.unacknowledgedUncertainTestIds], reason: selfReason.value.trim(),
  } } });
}
async function cancel(id: string) {
  if (locked.value || !validReason(selfReason.value)) return;
  await submit({ kind: 'cancel', id, key: crypto.randomUUID(), body: { commandId: crypto.randomUUID(), input: { reviewed: true, reason: selfReason.value.trim() } } });
}
function retry(newEnvelope = false) { if (!pending.value || busy.value) return; if (newEnvelope) pending.value.key = crypto.randomUUID(); void submit(pending.value); }
async function abandonAndReload() {
  if (busy.value || !window.confirm(tr('Keep all saved history, discard this local action and reload the current state? Its original action may already be recorded.','Zadržati sačuvanu historiju, odbaciti lokalnu radnju i učitati trenutno stanje? Izvorna radnja je možda već zabilježena.'))) return;
  pending.value = null; conflict.value = null;
  if (detail.value || headVersion.value) await select(templateId.value,undefined,0,true); else newDraft(false,true);
  await load();
}
async function pageLibrary(offset: number) { if (locked.value) return; await perform(async ticket => { const result = await api.listEmailStudioTemplates(props.organizationId,offset); if (current(ticket)) library.value = result.data; }); }
async function pageTests(offset: number) { if (locked.value) return; await perform(async ticket => { const result = await api.listEmailStudioSelfTests(props.organizationId,offset); if (current(ticket)) history.value = result.data; }); }
function beforeUnload(event: BeforeUnloadEvent) { if (!cleared.value && (dirty.value || pending.value)) { event.preventDefault(); event.returnValue = ''; } }
watch(policyMode, () => { policyAck.value = false; });
watch(() => props.organizationId, clearPrivateView);
onMounted(() => { window.addEventListener('beforeunload',beforeUnload); void load(); });
onBeforeUnmount(() => { window.removeEventListener('beforeunload',beforeUnload); clearPrivateView(); });
</script>

<template>
  <section class="email-studio" data-testid="email-studio-workspace" :aria-busy="busy">
    <h2>{{tr('Templates & Branding — email','Predlošci i vizuelni identitet — email')}}</h2>
    <template v-if="!cleared">
      <p>{{tr('Create booking-notice content with synthetic fields. Save, review and publish here; separately request a content test to your own verified address.','Pripremite sadržaj obavijesti o rezervaciji sa sintetičkim poljima. Ovdje sačuvajte, pregledajte i objavite; zasebno zatražite test sadržaja na vlastitu potvrđenu adresu.')}}</p>
      <p>{{tr('Live booking/customer assignments, images/assets, brand inheritance, tables and other design modes remain unavailable in this first adapter. Existing legacy templates and delivery settings keep their current behavior.','Povezivanje sa stvarnim rezervacijama/klijentima, slike/resursi, nasljeđivanje identiteta, tabele i drugi načini dizajna nisu dostupni u ovom prvom adapteru. Postojeći predlošci i postavke slanja zadržavaju svoje ponašanje.')}}</p>
      <button class="button button-secondary" type="button" :disabled="locked" @click="load">{{tr('Refresh library and test history','Osvježi biblioteku i historiju testova')}}</button>
      <p v-if="message" role="alert">{{message}}</p>
      <p v-if="busy" role="status">{{tr('Working…','Rad je u toku…')}}</p>
      <div v-if="pending" class="panel" role="status">
        <p>{{tr('The reply is unresolved. Edits are held while you recover the original action; it will not create a new send.','Odgovor nije razriješen. Izmjene čekaju dok oporavite izvornu radnju; oporavak ne stvara novo slanje.')}}</p>
        <button class="button button-secondary" type="button" :disabled="busy" @click="retry()">{{tr('Retry original action','Ponovi izvornu radnju')}}</button>
        <button class="button button-secondary" type="button" :disabled="busy" @click="retry(true)">{{tr('Recover original saved action','Oporavi izvornu sačuvanu radnju')}}</button>
        <button class="button button-secondary" type="button" :disabled="busy" @click="abandonAndReload">{{tr('Reload current state','Učitaj trenutno stanje')}}</button>
      </div>
      <div v-if="receipt" ref="receiptElement" class="panel" role="status" tabindex="-1" data-email-studio-receipt>
        <h3>{{tr('Recorded action','Zabilježena radnja')}}</h3><p>{{recordedLabel(receipt.action ?? receipt.status ?? receipt.mode ?? '')}} · {{typeof receipt.recordedAt==='string'?date(receipt.recordedAt):''}}</p>
      </div>
      <template v-if="context">
        <details class="panel">
          <summary>{{tr('Publication policy','Pravila objave')}}</summary>
          <p>{{context.policy ? tr('Current policy version','Trenutna verzija pravila')+' '+context.policy.version : tr('No publication policy is configured. Drafts can be saved; publication requires an explicit policy.','Pravila objave nisu postavljena. Nacrti se mogu čuvati; objava zahtijeva izričita pravila.')}}</p>
          <label>{{tr('Reviewed policy','Pregledana pravila')}}<select v-model="policyMode" :aria-label="tr('Reviewed policy','Pregledana pravila')" :disabled="locked"><option value="single_operator">{{tr('Acknowledged single operator','Potvrđeni samostalni rad')}}</option><option value="independent_review">{{tr('Independent qualified reviewer','Nezavisni ovlašteni pregled')}}</option></select></label>
          <p>{{tr('Independent review requires another account with current organization management authority and a current recorded session at publication. A changed source or policy needs fresh review.','Nezavisni pregled zahtijeva drugi račun s važećim ovlaštenjem za upravljanje organizacijom i važećom zabilježenom sesijom pri objavi. Promjena sadržaja ili pravila zahtijeva novi pregled.')}}</p>
          <label><input v-model="policyAck" type="checkbox" :disabled="locked">{{tr('I explicitly reviewed this publication policy.','Izričito sam pregledao/la ova pravila objave.')}}</label>
          <label>{{tr('Policy reason','Razlog pravila')}}<input v-model="policyReason" maxlength="2000" :disabled="locked"></label>
          <button class="button button-secondary" type="button" :disabled="locked||!policyAck||!validReason(policyReason)" @click="configurePolicy">{{tr('Record publication policy','Zabilježi pravila objave')}}</button>
        </details>
        <section class="panel" :aria-label="tr('Template library','Biblioteka predložaka')">
          <h3>{{tr('Email library','Biblioteka email predložaka')}}</h3>
          <p>{{tr('Legacy templates preserved','Sačuvani postojeći predlošci')}}: {{context.legacyTemplateCount}}</p>
          <button class="button button-secondary" type="button" :disabled="locked" @click="newDraft()">{{tr('New email draft','Novi email nacrt')}}</button>
          <ul><li v-for="item in library.items" :key="item.templateId"><button class="button button-secondary" type="button" :disabled="locked" @click="select(item.templateId)">{{item.title}} · {{stage(item.stage)}} · {{item.locale}}</button></li></ul>
          <p v-if="!library.items.length">{{tr('No Studio email templates saved yet.','Još nema sačuvanih Studio email predložaka.')}}</p>
          <button class="button button-secondary" type="button" :disabled="locked||library.offset===0" @click="pageLibrary(Math.max(0,library.offset-50))">{{tr('Previous templates','Prethodni predlošci')}}</button>
          <button class="button button-secondary" type="button" :disabled="locked||library.offset+library.items.length>=library.total" @click="pageLibrary(library.offset+50)">{{tr('Next templates','Sljedeći predlošci')}}</button>
        </section>
        <section class="panel">
          <h3>{{tr('Email source','Sadržaj emaila')}}</h3>
          <p>{{tr('Saved head version','Sačuvana trenutna verzija')}}: {{headVersion}}</p>
          <p v-if="detail">{{tr('Viewing saved version','Prikazana sačuvana verzija')}}: {{detail.version}} · {{stage(detail.stage)}}</p>
          <label><input v-model="autosave" type="checkbox" :disabled="locked">{{tr('Autosave valid draft edits after a short pause','Automatski čuvaj valjane izmjene nacrta nakon kratke pauze')}}</label>
          <p role="status">{{saving?tr('Saving draft…','Čuvanje nacrta…'):dirty?tr('Local edits are not saved.','Lokalne izmjene nisu sačuvane.'):tr('Current source matches the saved version.','Trenutni sadržaj odgovara sačuvanoj verziji.')}}</p>
          <button class="button button-secondary" v-if="!editing&&detail&&!detail.retired" type="button" :disabled="locked" @click="editVersion">{{tr('Use this version as a new draft','Koristi ovu verziju za novi nacrt')}}</button>
          <button class="button button-secondary" type="button" :disabled="locked" @click="newDraft(true)">{{tr('Copy source to a separate template','Kopiraj sadržaj u zaseban predložak')}}</button>
          <label>{{tr('Template name','Naziv predloška')}}<input v-model="title" maxlength="250" :disabled="locked||!editing"></label>
          <label>{{tr('Authored email language','Jezik sadržaja emaila')}}<select :value="source.locale" :aria-label="tr('Authored email language','Jezik sadržaja emaila')" :disabled="locked||!editing" @change="source={...source,locale:($event.target as HTMLSelectElement).value as 'en'|'bs-BA'}"><option value="bs-BA">Bosanski</option><option value="en">English</option></select></label>
          <EmailRichEditor :key="'subject'+editorEpoch" ref="subjectEditor" :model-value="source.subject" kind="header" :label="tr('Subject','Predmet')" :fields="fields" :disabled="locked||!editing" @update:model-value="setInline('subject',$event)" @validity="validity.subject=$event" />
          <EmailRichEditor :key="'preheader'+editorEpoch" ref="preheaderEditor" :model-value="source.preheader" kind="header" :label="tr('Preheader','Uvodni sažetak')" :fields="fields" :disabled="locked||!editing" @update:model-value="setInline('preheader',$event)" @validity="validity.preheader=$event" />
          <EmailRichEditor :key="'body'+editorEpoch" ref="bodyEditor" :model-value="source.body" kind="body" :label="tr('Rich email body','Bogati sadržaj emaila')" :fields="fields" :disabled="locked||!editing" @update:model-value="setBody" @validity="validity.body=$event" />
          <h4>{{tr('Plain-text alternative','Alternativa u običnom tekstu')}}</h4>
          <p>{{source.plainText.mode==='generated'?tr('Generated from the rich body at rendering.','Generiše se iz bogatog sadržaja pri prikazu.'):tr('Explicitly authored; compare both alternatives before publishing.','Izričito uređena; uporedite obje alternative prije objave.')}}</p>
          <button class="button button-secondary" type="button" :disabled="locked||!editing||!validEditors" @click="regenerate">{{tr('Regenerate editable plain text','Ponovo generiši obični tekst za uređivanje')}}</button>
          <button class="button button-secondary" v-if="source.plainText.mode==='authored'" type="button" :disabled="locked||!editing" @click="useGenerated">{{tr('Use generated text','Koristi generisani tekst')}}</button>
          <EmailRichEditor v-if="source.plainText.mode==='authored'" :key="'plain'+editorEpoch" ref="plainEditor" :model-value="source.plainText.content" kind="plain" :label="tr('Authored plain text','Uređeni obični tekst')" :fields="fields" :disabled="locked||!editing" @update:model-value="setPlain" @validity="validity.plain=$event" />
          <label>{{tr('Reason for manual save or reviewed action','Razlog ručnog čuvanja ili pregledane radnje')}}<textarea v-model="reason" maxlength="2000" :disabled="locked" /></label>
          <button class="button button-secondary" type="button" :disabled="locked||!editing||!dirty||!validEditors||!validReason(reason)||title.trim().length<2" @click="save(false)">{{tr('Save draft now','Sačuvaj nacrt sada')}}</button>
          <div v-if="conflict" role="alert"><h4>{{tr('Compare current saved source','Uporedite trenutno sačuvani sadržaj')}}</h4><p>{{tr('Your local edits and original action remain intact. Reloading requires explicit confirmation.','Lokalne izmjene i izvorna radnja su zadržane. Ponovno učitavanje zahtijeva izričitu potvrdu.')}}</p><pre>{{JSON.stringify({title:conflict.title,version:conflict.headVersion,source:conflict.source},null,2)}}</pre></div>
          <div class="email-actions"><button class="button button-secondary" type="button" :disabled="locked||!validEditors" @click="showPreview('normal')">{{tr('Synthetic preview','Sintetički pregled')}}</button><button class="button button-secondary" type="button" :disabled="locked||!validEditors" @click="showPreview('long')">{{tr('Preview long values','Pregled dugih vrijednosti')}}</button><button class="button button-secondary" type="button" :disabled="locked||!validEditors" @click="showPreview('missing')">{{tr('Check missing values','Provjeri nedostajuće vrijednosti')}}</button></div>
          <button class="button button-secondary" type="button" :disabled="locked||dirty||!detail||detail.retired||detail.version!==headVersion" @click="prepare(false)">{{tr('Review saved source and policy','Pregledaj sačuvani sadržaj i pravila')}}</button>
          <button class="button button-secondary" type="button" :disabled="locked||dirty||!detail||detail.retired||detail.version!==headVersion" @click="prepare(true)">{{tr('Review retirement','Pregledaj povlačenje')}}</button>
          <div v-if="review" class="panel" data-email-publication-review>
            <h4>{{retiring?tr('Reviewed retirement','Pregledano povlačenje'):tr('Exact publication review','Tačan pregled za objavu')}}</h4>
            <p>{{tr('Version','Verzija')}} {{review.version}} · {{tr('Policy','Pravila')}} {{review.policyVersion??'—'}} · {{review.policyMode??'—'}}</p>
            <label><input v-model="reviewAck" type="checkbox" :disabled="locked">{{retiring?tr('I reviewed retirement; history and earlier external facts remain retained.','Pregledao/la sam povlačenje; historija i ranije vanjske činjenice ostaju sačuvane.'):tr('I reviewed this exact source, policy and HTML/plain-text alternatives.','Pregledao/la sam ovaj tačan sadržaj, pravila i HTML/tekstualnu alternativu.')}}</label>
            <template v-if="!retiring">
              <button class="button button-secondary" v-if="review.policyMode==='independent_review'&&detail&&['draft','in_review','approved'].includes(detail.stage)" type="button" :disabled="locked||!reviewAck||!validReason(reason)" @click="act('submit')">{{tr('Submit exact source for independent review','Predaj tačan sadržaj na nezavisni pregled')}}</button>
              <template v-if="review.policyMode==='independent_review'&&detail&&['in_review','approved'].includes(detail.stage)&&context.actorMembershipId!==detail.sourceAuthorMembershipId">
                <button class="button button-secondary" type="button" :disabled="locked||!reviewAck||!validReason(reason)" @click="act('approve')">{{tr('Record independent approval','Zabilježi nezavisno odobrenje')}}</button><button class="button button-secondary" type="button" :disabled="locked||!reviewAck||!validReason(reason)" @click="act('return')">{{tr('Return for changes','Vrati na izmjene')}}</button>
              </template>
              <button class="button button-secondary" v-if="detail&&(review.policyMode==='single_operator'&&detail.stage==='draft'||review.policyMode==='independent_review'&&detail.stage==='approved')" type="button" :disabled="locked||!reviewAck||!validReason(reason)" @click="act('publish')">{{tr('Explicitly publish reviewed email','Izričito objavi pregledani email')}}</button>
            </template>
            <button class="button button-secondary" v-else type="button" :disabled="locked||!reviewAck||!validReason(reason)" @click="act('retire')">{{tr('Retire template','Povuci predložak')}}</button>
          </div>
        </section>
        <section v-if="shownRender" class="panel" data-email-render-preview>
          <h3>{{tr('Synthetic output — links inactive in preview','Sintetički prikaz — poveznice nisu aktivne u pregledu')}}</h3><p>{{shownRender.subject}}</p><p>{{shownRender.preheader}}</p>
          <iframe :srcdoc="previewHtml" sandbox="" referrerpolicy="no-referrer" tabindex="-1" :title="tr('Synthetic email HTML preview','Sintetički HTML pregled emaila')" />
          <h4>{{tr('Actual plain-text alternative','Stvarna alternativa u običnom tekstu')}}</h4><pre>{{shownRender.text}}</pre>
          <details><summary>{{tr('Compare generated text','Uporedi generisani tekst')}}</summary><pre>{{shownRender.generatedText}}</pre><p>{{shownRender.plainTextDiffers?tr('The authored alternative differs from generated text.','Uređena alternativa se razlikuje od generisanog teksta.'):tr('The alternatives currently match.','Alternative se trenutno podudaraju.')}}</p></details>
        </section>
        <section v-if="detail" class="panel">
          <h3>{{tr('Saved version history','Historija sačuvanih verzija')}}</h3><ul><li v-for="item in detail.history" :key="item.version"><button class="button button-secondary" type="button" :disabled="locked" @click="select(detail.templateId,item.version,detail.historyOffset)">{{item.version}} · {{stage(item.stage)}} · {{date(item.recordedAt)}}</button><p>{{item.reason}}</p></li></ul>
          <button class="button button-secondary" type="button" :disabled="locked||detail.historyOffset===0" @click="select(detail.templateId,undefined,Math.max(0,detail.historyOffset-50))">{{tr('Earlier page','Prethodna stranica')}}</button><button class="button button-secondary" type="button" :disabled="locked||detail.historyOffset+detail.history.length>=detail.historyTotal" @click="select(detail.templateId,undefined,detail.historyOffset+50)">{{tr('Older versions','Starije verzije')}}</button>
          <button class="button button-secondary" type="button" :disabled="locked" @click="select(detail.templateId)">{{tr('Load current saved version','Učitaj trenutnu sačuvanu verziju')}}</button>
        </section>
        <section v-if="context.canManageDelivery" class="panel">
          <h3>{{tr('Explicit synthetic self-test','Izričiti sintetički test na vlastitu adresu')}}</h3>
          <p>{{tr('Only your current verified account address can receive this test. Publication and content tests do not enable ordinary delivery. SMTP acceptance is not proof of inbox delivery.','Ovaj test može primiti samo vaša trenutno potvrđena adresa računa. Objava i testovi sadržaja ne omogućavaju redovno slanje. SMTP prihvatanje nije dokaz isporuke u sandučić.')}}</p>
          <p v-if="!context.canTestSend">{{tr('A verified self-address, saved SMTP settings and configured host support are required.','Potrebni su potvrđena vlastita adresa, sačuvane SMTP postavke i postavljena podrška na serveru.')}}</p>
          <button class="button button-secondary" type="button" :disabled="locked||dirty||!detail?.publication||detail.retired||!context.canTestSend" @click="prepareSelfTest">{{tr('Review published self-test','Pregledaj test objavljenog sadržaja')}}</button>
          <div v-if="selfReview" data-email-self-test-review>
            <p>{{tr('Destination','Odredište')}}: {{selfReview.verifiedSelfEmail}} · {{tr('Published version','Objavljena verzija')}} {{selfReview.publicationVersion}} · {{tr('Review expires','Pregled ističe')}} {{date(selfReview.reviewExpiresAt)}}</p>
            <label><input v-model="selfAck" type="checkbox" :disabled="locked">{{tr('I reviewed this exact synthetic output and intentionally request one email to my verified address.','Pregledao/la sam ovaj tačan sintetički sadržaj i namjerno tražim jedan email na vlastitu potvrđenu adresu.')}}</label>
            <div v-if="selfReview.unacknowledgedUncertainTestIds.length"><p>{{tr('Earlier uncertain tests may already have been accepted. Their status will remain uncertain; this requests a separate new test.','Raniji neizvjesni testovi su možda već prihvaćeni. Njihov status ostaje neizvjestan; ovim se traži zaseban novi test.')}}</p><ul><li v-for="id in selfReview.unacknowledgedUncertainTestIds" :key="id">{{id}}</li></ul><label><input v-model="uncertainAck" type="checkbox" :disabled="locked">{{tr('I acknowledge every listed uncertain test before this new intentional test.','Potvrđujem svaki navedeni neizvjesni test prije ovog novog namjernog testa.')}}</label></div>
          </div>
          <label>{{tr('Reason for self-test or cancellation','Razlog testa ili otkazivanja')}}<textarea v-model="selfReason" maxlength="2000" :disabled="locked" /></label>
          <button class="button button-secondary" v-if="selfReview" type="button" :disabled="locked||!selfAck||!validReason(selfReason)||selfReview.unacknowledgedUncertainTestIds.length>0&&!uncertainAck" @click="queueSelfTest">{{tr('Request this one self-test','Zatraži ovaj jedan test')}}</button>
          <h4>{{tr('Your test history','Historija vaših testova')}}</h4>
          <p>{{tr('Times use your browser timezone. No automatic resend after possible submission.','Vrijeme koristi vremensku zonu vašeg preglednika. Nema automatskog ponovnog slanja nakon mogućeg slanja.')}}</p>
          <ul><li v-for="item in history.items" :key="item.testId"><p>{{stage(item.status)}} · {{date(item.createdAt)}} · {{tr('Published version','Objavljena verzija')}} {{item.publicationVersion}}</p><p v-if="item.failureCode">{{item.failureCode}}</p><button class="button button-secondary" v-if="['queued','claimed'].includes(item.status)" type="button" :disabled="locked||!validReason(selfReason)" @click="cancel(item.testId)">{{tr('Cancel unsubmitted test','Otkaži neposlani test')}}</button><details><summary>{{tr('Retained attempt history','Sačuvana historija pokušaja')}}</summary><ul><li v-for="event in item.history" :key="event.sequence">{{event.kind}} · {{date(event.recordedAt)}} · {{event.observedOutcome??''}}</li></ul></details></li></ul>
          <button class="button button-secondary" type="button" :disabled="locked||history.offset===0" @click="pageTests(Math.max(0,history.offset-50))">{{tr('Previous tests','Prethodni testovi')}}</button><button class="button button-secondary" type="button" :disabled="locked||history.offset+history.items.length>=history.total" @click="pageTests(history.offset+50)">{{tr('Older tests','Stariji testovi')}}</button>
        </section>
      </template>
    </template>
  </section>
</template>
<style scoped>
.email-studio{display:grid;gap:1rem;min-width:0}.email-studio .panel{display:grid;gap:.7rem;min-width:0}.email-studio label{display:grid;gap:.3rem}.email-studio label:has(input[type=checkbox]){display:flex;align-items:flex-start}.email-studio input,.email-studio textarea,.email-studio select{max-width:100%;min-width:0;box-sizing:border-box}.email-studio input[type=checkbox]{width:1rem;height:1rem;flex:0 0 auto;margin:.2rem .5rem 0 0}.email-studio button{text-align:start;white-space:normal}.email-actions{display:flex;flex-wrap:wrap;gap:.5rem}.email-studio iframe{width:100%;height:24rem;border:1px solid currentColor;box-sizing:border-box;background:white}.email-studio pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:24rem;overflow:auto}.email-studio ul{padding-inline-start:1.3rem;overflow-wrap:anywhere}.email-studio textarea{min-height:4rem}
</style>
