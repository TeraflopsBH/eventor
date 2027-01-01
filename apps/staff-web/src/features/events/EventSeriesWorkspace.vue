<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { api, ApiError } from '../../api';
import { formatDateTime } from '../../i18n/format';
import type { EventSeriesConfiguration, EventSeriesOverride, EventSeriesPreview, EventSeriesDetail,
  EventSeriesList, EventSeriesCommand, EventSeriesReceipt } from '../../../../../packages/contracts/event-series.js';
const props = defineProps<{ organizationId: string; defaultTimezone: string }>();
const emit = defineEmits<{ close: []; completed: []; openEvent: [eventId: string] }>();
const { locale } = useI18n();
const tr = (en: string, bs: string) => locale.value === 'bs-BA' ? bs : en;
const clone = <T,>(value:T):T => JSON.parse(JSON.stringify(value)) as T;
const date = (value:string) => formatDateTime(value,locale.value,form.timezoneName||undefined);
const blank = () => ({ title: '', timezoneName: props.defaultTimezone || '', startsAtLocal: '', frequency: 'weekly' as 'daily' | 'weekly', interval: '1', count: '3', durationSeconds: '3600' });
const form = reactive(blank()), selection = reactive<Record<number, string>>({});
const overrides = ref<EventSeriesOverride[]>([]), exclusions = ref<number[]>([]);
const edit = reactive({ ordinal: 0, startsAtLocal: '', title: '', durationSeconds: '3600' });
const seriesId = ref<string>(crypto.randomUUID()), detail = ref<EventSeriesDetail | null>(null);
const list = ref<EventSeriesList | null>(null), offset = ref(0), calendar = ref<EventSeriesPreview | null>(null), review = ref<EventSeriesPreview | null>(null);
const receipt = ref<EventSeriesReceipt | null>(null), acknowledged = ref(false), reason = ref(''), error = ref(''), busy = ref(false);
const pending = ref<{ body: EventSeriesCommand; key: string } | null>(null), reviewHeading = ref<HTMLElement | null>(null);
let generation = 0, active = true;
const frozen = computed(() => busy.value || pending.value !== null);
const prefix = computed(() => 'series-' + seriesId.value);
const editingExisting = computed(() => detail.value !== null);
const unsaved = computed(() => !detail.value && (form.title.trim()!==''||form.startsAtLocal!==''||overrides.value.length>0||exclusions.value.length>0));
function stamp() { return { organization: props.organizationId, generation: ++generation }; }
const current = (value: ReturnType<typeof stamp>) => active && value.organization === props.organizationId && value.generation === generation;
const failure = (value: unknown) => value instanceof Error ? value.message : tr('The request failed. Retry the same submission.', 'Zahtjev nije uspio. Ponovite isti zahtjev.');
function clearChoices() { for (const key of Object.keys(selection)) delete selection[Number(key)]; }
function clearPrivateView() {
  generation++; list.value = null; detail.value = null; calendar.value = null; review.value = null; receipt.value = null;
  pending.value = null; acknowledged.value = false; reason.value = ''; error.value = ''; busy.value = false;
  overrides.value = []; exclusions.value = []; clearChoices(); Object.assign(form, blank()); edit.ordinal = 0;
}
function report(value:unknown){if(value instanceof ApiError&&[401,403].includes(value.status))clearPrivateView();error.value=failure(value);}
function requestLeave() {
  if (frozen.value) { error.value = tr('Finish or retry the identical pending request before leaving.', 'Dovršite ili ponovite isti zahtjev prije izlaska.'); return false; }
  return !unsaved.value||window.confirm(tr('Discard these unsaved recurrence choices?', 'Odbaciti ove nesačuvane izbore ponavljanja?'));
}
defineExpose({ requestLeave, clearPrivateView });
function number(value: string) { if (!/^[0-9]+$/.test(value)) throw new Error(tr('Enter whole numbers in the displayed bounds.', 'Unesite cijele brojeve unutar prikazanih granica.')); return Number(value); }
function configuration(): EventSeriesConfiguration {
  return { title: form.title.trim(), timezoneName: form.timezoneName.trim(), startsAtLocal: form.startsAtLocal,
    frequency: form.frequency, interval: number(form.interval), count: number(form.count), durationSeconds: number(form.durationSeconds),
    exclusions: [...exclusions.value].sort((a, b) => a - b), overrides: [...overrides.value].sort((a, b) => a.ordinal - b.ordinal) };
}
const meaning = (value:EventSeriesConfiguration) => JSON.stringify([value.title,value.timezoneName,value.startsAtLocal,value.frequency,value.interval,value.count,value.durationSeconds,value.exclusions,value.overrides.map(item=>[item.ordinal,item.startsAtLocal,item.title,item.durationSeconds])]);
const calendarMatches = computed(() => { try { return !!calendar.value && meaning(configuration()) === meaning(calendar.value.configuration); } catch { return false; } });
const chosen = computed(() => Object.entries(selection).filter(([, value]) => value !== '').map(([ordinal, startsAt]) => ({ ordinal: Number(ordinal), startsAt })).sort((a, b) => a.ordinal - b.ordinal));
watch([() => JSON.stringify(form), () => JSON.stringify(overrides.value), () => JSON.stringify(exclusions.value), () => JSON.stringify(selection)], () => { review.value = null; acknowledged.value = false; });
function local(value: string) { const [day, time] = value.split('T'); if (locale.value !== 'bs-BA' || !day) return value.replace('T', ' '); const [year, month, date] = day.split('-'); return `${date}.${month}.${year} ${time ?? ''}`; }
async function loadList(page = 0) {
  if (frozen.value) return; const scope = stamp(); busy.value = true; error.value = '';
  try { const result = await api.listEventSeries(scope.organization, page); if (current(scope)) { list.value = result.data; offset.value = page; } }
  catch (value) { if (current(scope)) report(value); } finally { if (current(scope)) busy.value = false; }
}
async function openSeries(id: string) {
  if (!requestLeave()) return; const scope = stamp(); busy.value = true; error.value = '';
  try {
    const result = await api.getEventSeries(scope.organization, id); if (!current(scope)) return;
    detail.value = result.data; seriesId.value = id; calendar.value = null; review.value = null; receipt.value = null; clearChoices();
    const value = result.data.configuration; Object.assign(form, {title:value.title,timezoneName:value.timezoneName,startsAtLocal:value.startsAtLocal,frequency:value.frequency, interval: String(value.interval), count: String(value.count), durationSeconds: String(value.durationSeconds) });
    overrides.value = clone([...value.overrides]); exclusions.value = [...value.exclusions];
  } catch (value) { if (current(scope)) report(value); } finally { if (current(scope)) busy.value = false; }
}
function newSeries() {
  if (!requestLeave()) return;
  detail.value = null; seriesId.value = crypto.randomUUID(); calendar.value = null; review.value = null; receipt.value = null; clearChoices();
  Object.assign(form, blank()); overrides.value = []; exclusions.value = []; edit.ordinal = 0; reason.value = ''; acknowledged.value = false;
}
async function prepare(selected: boolean) {
  if (frozen.value) return; const scope = stamp(); busy.value = true; error.value = '';
  try {
    const result = await api.previewEventSeries(scope.organization, seriesId.value, configuration(), selected ? chosen.value : []);
    if (!current(scope)) return;
    calendar.value = result.data;
    if (selected) { review.value = result.data; acknowledged.value = false; requestAnimationFrame(() => reviewHeading.value?.focus()); }
    else { review.value = null; clearChoices(); }
  } catch (value) { if (current(scope)) { report(value); review.value = null; } } finally { if (current(scope)) busy.value = false; }
}
function toggleExcluded(ordinal: number) {
  exclusions.value = exclusions.value.includes(ordinal) ? exclusions.value.filter(value => value !== ordinal) : [...exclusions.value, ordinal].sort((a, b) => a - b);
  delete selection[ordinal];
}
function editOccurrence(ordinal: number) {
  const value = calendar.value?.calendar.find(item => item.ordinal === ordinal); if (!value) return;
  Object.assign(edit, { ordinal, startsAtLocal: value.startsAtLocal, title: value.title, durationSeconds: String(value.durationSeconds) });
}
function saveOverride() {
  try { overrides.value = [...overrides.value.filter(value => value.ordinal !== edit.ordinal), { ordinal: edit.ordinal,
    startsAtLocal: edit.startsAtLocal, title: edit.title.trim(), durationSeconds: number(edit.durationSeconds) }].sort((a, b) => a.ordinal - b.ordinal); edit.ordinal = 0; }
  catch (value) { report(value); }
}
async function apply() {
  if (busy.value) return;
  if (!pending.value) {
    const value = review.value;
    if (!value?.canApply || !acknowledged.value || reason.value.trim().length < 2) return;
    pending.value = { key: crypto.randomUUID(), body: { commandId: crypto.randomUUID(), input: {
      configuration: clone(value.configuration), choices: clone(value.choices), expectedVersion: value.expectedVersion,
      sourceFingerprint: value.sourceFingerprint, reviewFingerprint: value.reviewFingerprint, reviewed: true,
      acknowledgedIndependentDrafts: true, reason: reason.value.trim(),
    } } };
  }
  const scope = stamp(), submission = pending.value; busy.value = true; error.value = '';
  try {
    const result = await api.executeEventSeries(scope.organization, seriesId.value, submission.body, submission.key);
    if (!current(scope)) return;
    receipt.value = result.data; pending.value = null; review.value = null; calendar.value = null; clearChoices(); acknowledged.value = false;
    const loaded = await api.getEventSeries(scope.organization, seriesId.value);
    if (current(scope)) { detail.value = loaded.data; emit('completed'); }
  } catch (value) { if (current(scope)) report(value); } finally { if (current(scope)) busy.value = false; }
}
function close() { if (requestLeave()) emit('close'); }
function openEvent(id: string) { if (requestLeave()) emit('openEvent', id); }
function beforeUnload(event: BeforeUnloadEvent) { if (frozen.value||unsaved.value) { event.preventDefault(); event.returnValue = ''; } }
watch(() => props.organizationId, () => { clearPrivateView(); void loadList(); }, { flush: 'sync' });
onMounted(() => { window.addEventListener('beforeunload', beforeUnload); void loadList(); });
onBeforeUnmount(() => { active = false; clearPrivateView(); window.removeEventListener('beforeunload', beforeUnload); });
</script>

<template>
  <section data-testid="event-series-workspace" class="series-workspace" :aria-busy="busy">
    <h3>{{tr('Recurring event drafts','Nacrti događaja koji se ponavljaju')}}</h3>
    <p>{{tr('Review a finite local-calendar series. Each selected occurrence becomes a separate draft. No booking, reservation, guests, approval or message is created.','Pregledajte konačan niz po lokalnom kalendaru. Svako odabrano pojavljivanje postaje zaseban nacrt. Ne kreiraju se rezervacije, gosti, odobrenja ni poruke.')}}</p>
    <p v-if="error" class="form-error" role="alert">{{error}}</p>
    <p v-if="pending" role="status">{{tr('The outcome may be unknown. Retry the identical request; do not submit another series.','Ishod možda nije poznat. Ponovite isti zahtjev; ne šaljite drugi niz.')}}</p>
    <div class="actions"><button class="button button-secondary" type="button" :disabled="frozen" @click="newSeries">{{tr('New series','Novi niz')}}</button><button class="button button-secondary" type="button" :disabled="frozen" @click="loadList(offset)">{{tr('Refresh series list','Osvježi listu nizova')}}</button><button class="button button-secondary" type="button" @click="close">{{tr('Close recurring drafts','Zatvori ponavljajuće nacrte')}}</button></div>
    <ul v-if="list"><li v-for="item in list.series" :key="item.seriesId"><button class="button button-secondary" type="button" :disabled="frozen" @click="openSeries(item.seriesId)">{{item.title}} — {{item.createdCount}} / {{item.count}}</button></li></ul>
    <div v-if="list" class="actions"><button class="button button-secondary" v-if="offset>0" type="button" :disabled="frozen" @click="loadList(Math.max(0,offset-50))">{{tr('Previous page','Prethodna stranica')}}</button><button class="button button-secondary" v-if="list.nextOffset!==null" type="button" :disabled="frozen" @click="loadList(list.nextOffset!)">{{tr('Next page','Sljedeća stranica')}}</button></div>
    <p v-if="detail">{{tr('This series configuration is fixed. Create remaining occurrences here; edit each existing event through its own editor. Creation history is preserved.','Konfiguracija ovog niza je zaključana. Ovdje kreirajte preostala pojavljivanja; postojeći događaj mijenjajte u njegovom uređivaču. Historija kreiranja se čuva.')}}</p>
    <fieldset :disabled="frozen||editingExisting"><legend>{{tr('Finite recurrence','Konačno ponavljanje')}}</legend>
      <label :for="prefix+'-title'">{{tr('Event title','Naziv događaja')}}</label><input :id="prefix+'-title'" v-model="form.title" maxlength="250" />
      <label :for="prefix+'-zone'">{{tr('Named timezone','Naziv vremenske zone')}}</label><input :id="prefix+'-zone'" v-model="form.timezoneName" maxlength="80" />
      <label :for="prefix+'-start'">{{tr('First local start','Prvi lokalni početak')}}</label><input :id="prefix+'-start'" v-model="form.startsAtLocal" type="datetime-local" />
      <label :for="prefix+'-frequency'">{{tr('Repeat','Ponavljanje')}}</label><select :id="prefix+'-frequency'" v-model="form.frequency"><option value="daily">{{tr('Daily','Dnevno')}}</option><option value="weekly">{{tr('Weekly','Sedmično')}}</option></select>
      <label :for="prefix+'-interval'">{{tr('Interval (1–52 days or weeks)','Interval (1–52 dana ili sedmica)')}}</label><input :id="prefix+'-interval'" v-model="form.interval" type="number" min="1" max="52" step="1" />
      <label :for="prefix+'-count'">{{tr('Occurrences (1–100, including exclusions)','Pojavljivanja (1–100, uključujući izuzeta)')}}</label><input :id="prefix+'-count'" v-model="form.count" type="number" min="1" max="100" step="1" />
      <label :for="prefix+'-duration'">{{tr('Elapsed duration, seconds (1–604800)','Trajanje u proteklim sekundama (1–604800)')}}</label><input :id="prefix+'-duration'" v-model="form.durationSeconds" type="number" min="1" max="604800" step="1" />
    </fieldset>
    <button class="button button-secondary" type="button" :disabled="frozen" @click="prepare(false)">{{tr('Generate occurrence preview','Prikaži pregled pojavljivanja')}}</button>
    <p v-if="calendar&&!calendarMatches" role="status">{{tr('Configuration changed. Generate a fresh calendar before selecting drafts.','Konfiguracija je promijenjena. Prije odabira nacrta osvježite kalendar.')}}</p>
    <ol v-if="calendar" class="occurrences">
      <li v-for="item in calendar.calendar" :key="item.ordinal">
        <strong>{{item.ordinal}}. {{item.title}}</strong><p>{{local(item.startsAtLocal)}} — {{form.timezoneName}}</p>
        <p v-if="item.kind==='gap'" role="status">{{tr('This local time does not exist. Explicitly edit or exclude this occurrence.','Ovo lokalno vrijeme ne postoji. Izričito izmijenite ili izuzmite pojavljivanje.')}}</p>
        <p v-if="item.kind==='ambiguous'">{{tr('Repeated local time: choose an exact offset.','Ponovljeno lokalno vrijeme: odaberite tačan pomak.')}}</p>
        <label v-if="!editingExisting" class="series-check"><input type="checkbox" :checked="exclusions.includes(item.ordinal)" :disabled="frozen" @change="toggleExcluded(item.ordinal)" /> {{tr('Exclude occurrence','Izuzmi pojavljivanje')}} {{item.ordinal}}</label>
        <button class="button button-secondary" v-if="!editingExisting&&overrides.some(value=>value.ordinal===item.ordinal)" type="button" :disabled="frozen" @click="overrides=overrides.filter(value=>value.ordinal!==item.ordinal)">{{tr('Remove override','Ukloni izmjenu')}} {{item.ordinal}}</button>
        <button class="button button-secondary" v-if="!editingExisting" type="button" :disabled="frozen" @click="editOccurrence(item.ordinal)">{{tr('Edit occurrence','Izmijeni pojavljivanje')}} {{item.ordinal}}</button>
        <p v-if="calendar.created.some(value=>value.ordinal===item.ordinal)">{{tr('Already created; use the independent event editor.','Već kreirano; koristite uređivač zasebnog događaja.')}}</p>
        <template v-else><label :for="prefix+'-choice-'+item.ordinal">{{tr('Select draft','Odaberi nacrt')}} {{item.ordinal}}</label>
          <select :id="prefix+'-choice-'+item.ordinal" v-model="selection[item.ordinal]" :disabled="frozen||!calendarMatches||item.excluded||item.kind==='gap'">
            <option value="">{{tr('Do not create now','Ne kreiraj sada')}}</option><option v-for="option in item.options" :key="option.startsAt" :value="option.startsAt">{{option.offset}} — {{option.startsAt}} → {{local(option.endsAtLocal)}} ({{option.endOffset}})</option>
          </select>
          <p v-if="selection[item.ordinal]">UTC {{selection[item.ordinal]}} → {{item.options.find(option=>option.startsAt===selection[item.ordinal])?.endsAt}}</p>
        </template>
      </li>
    </ol>
    <fieldset v-if="edit.ordinal&&!editingExisting" :disabled="frozen"><legend>{{tr('Explicit occurrence override','Izričita izmjena pojavljivanja')}} {{edit.ordinal}}</legend>
      <label :for="prefix+'-edit-start'">{{tr('Local start','Lokalni početak')}}</label><input :id="prefix+'-edit-start'" v-model="edit.startsAtLocal" type="datetime-local" />
      <label :for="prefix+'-edit-title'">{{tr('Occurrence title','Naziv pojavljivanja')}}</label><input :id="prefix+'-edit-title'" v-model="edit.title" maxlength="250" />
      <label :for="prefix+'-edit-duration'">{{tr('Elapsed seconds','Protekle sekunde')}}</label><input :id="prefix+'-edit-duration'" v-model="edit.durationSeconds" type="number" min="1" max="604800" step="1" />
      <button class="button button-secondary" type="button" @click="saveOverride">{{tr('Use explicit override','Primijeni izričitu izmjenu')}}</button>
    </fieldset>
    <button class="button button-secondary" v-if="calendar" type="button" :disabled="frozen||!calendarMatches||chosen.length===0" @click="prepare(true)">{{tr('Review selected drafts','Pregledaj odabrane nacrte')}}</button>
    <section v-if="review" data-series-review class="review"><h4 ref="reviewHeading" tabindex="-1">{{tr('Exact independent draft review','Tačan pregled zasebnih nacrta')}}</h4>
      <p>{{tr('No existing event changes. No holds or availability guarantees. No guest, approval, credential or delivery records.','Postojeći događaji se ne mijenjaju. Nema zadržavanja ni garancije raspoloživosti. Nema zapisa o gostima, odobrenjima, vjerodajnicama ni dostavi.')}}</p>
      <ul><li v-for="item in review.selected" :key="item.ordinal">{{item.ordinal}}. {{item.title}} — {{item.eventCode}}<br />{{local(item.startsAtLocal)}} — {{form.timezoneName}}<br />{{item.startsAt}} → {{item.endsAt}} (UTC)</li></ul>
      <p v-for="overlap in review.overlaps" :key="overlap.firstOrdinal+'-'+overlap.secondOrdinal" role="status">{{tr('Selected intervals overlap:','Odabrani intervali se preklapaju:')}} {{overlap.firstOrdinal}} / {{overlap.secondOrdinal}}</p>
      <label class="series-check"><input v-model="acknowledged" type="checkbox" :disabled="frozen" />{{tr('I reviewed every selected time and overlap; create only these independent drafts.','Pregledao/la sam sva odabrana vremena i preklapanja; kreiraj samo ove zasebne nacrte.')}}</label>
      <label :for="prefix+'-reason'">{{tr('Reason','Razlog')}}</label><textarea :id="prefix+'-reason'" v-model="reason" minlength="2" maxlength="2000" :disabled="frozen" />
      <button class="button button-primary" type="button" :disabled="frozen||!acknowledged||reason.trim().length<2" @click="apply">{{tr('Create selected independent drafts','Kreiraj odabrane zasebne nacrte')}}</button>
    </section>
    <button class="button button-secondary" v-if="pending" type="button" :disabled="busy" @click="apply">{{tr('Retry identical creation','Ponovi isto kreiranje')}}</button>
    <button class="button button-secondary" v-if="receipt" type="button" :disabled="frozen" @click="openSeries(seriesId)">{{tr('Reload this series','Ponovo učitaj ovaj niz')}}</button>
    <p v-if="receipt" role="status">{{tr('Independent drafts created. Original creation evidence is retained.','Zasebni nacrti su kreirani. Izvorni dokazi o kreiranju su sačuvani.')}}</p>
    <section v-if="detail"><h4>{{tr('Original creation history','Izvorna historija kreiranja')}}</h4><article v-for="entry in detail.history" :key="entry.commandId">
      <p>{{entry.recordedByName}} — {{date(entry.recordedAt)}} — {{entry.reason}}</p><ul><li v-for="item in entry.created" :key="item.ordinal">{{item.ordinal}}. {{item.receipt.title}} — {{date(item.receipt.startsAt)}} ({{item.receipt.timezoneName}}) — UTC {{item.receipt.startsAt}}<button class="button button-secondary" type="button" :disabled="frozen" @click="openEvent(item.receipt.eventId)">{{tr('Open independent event','Otvori zasebni događaj')}}</button></li></ul>
    </article></section>
  </section>
</template>

<style scoped>
.series-workspace{display:grid;gap:.8rem;max-width:65rem;min-width:0}.series-workspace fieldset,.review{display:grid;gap:.6rem;min-width:0;padding:1rem;border:1px solid var(--border-color,#bbc3ce)}.series-workspace input,.series-workspace select,.series-workspace textarea{max-width:100%;min-width:0;box-sizing:border-box}.series-workspace p,.series-workspace li{overflow-wrap:anywhere}.actions{display:flex;flex-wrap:wrap;gap:.5rem}.occurrences{display:grid;gap:1rem;padding-inline-start:1.5rem}.occurrences li{display:grid;gap:.4rem}.series-workspace button{white-space:normal;min-height:2.5rem}.series-workspace .series-check{display:flex;align-items:flex-start;gap:.5rem}.series-workspace input[type=checkbox]{width:1rem;min-width:1rem;height:1rem;margin:.2rem 0}
</style>
