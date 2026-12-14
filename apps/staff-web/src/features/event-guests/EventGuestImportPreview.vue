<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type GuestImportColumn, type GuestImportColumnMapping, type GuestImportCommit, type GuestImportPreview, type GuestImportReferenceMatch } from "../../api";
import { formatApiError } from "../../i18n/api-errors";
import { downloadGuestCsv, formatGuestCsv } from "../../guest-export";

const props = defineProps<{ eventId: string }>();
const emit = defineEmits<{ committed: [] }>();
const { t } = useI18n();
const file = ref<File | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
let active = true;
const isWorkbook = computed(() => file.value?.name.toLowerCase().endsWith(".xlsx") ?? false);
const workbook = ref<{ xlsx: string; sheets: { index: number; name: string }[] } | null>(null);
const sheetIndex = ref(1);
const headerRow = ref(1);
const columnFields = [
  { field: "firstName", header: "first_name", required: true }, { field: "lastName", header: "last_name", required: true },
  { field: "displayName", header: "display_name", required: false }, { field: "preferredName", header: "preferred_name", required: false },
  { field: "categoryCode", header: "category_code", required: false },
] as const;
const sourceColumns = ref<GuestImportColumn[]>([]);
const choices = ref<Record<keyof GuestImportColumnMapping, number | null>>({ firstName: null, lastName: null, displayName: null, preferredName: null, categoryCode: null });
const matchReferences = ref(false);
const matchingSource = ref("");
const referenceColumn = ref<number | null>(null);
const referenceMatch = computed<GuestImportReferenceMatch | undefined>(() => {
  const source = matchingSource.value.trim().toUpperCase();
  const column = referenceColumn.value;
  if (!matchReferences.value || column === null || !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(source)
    || Object.values(choices.value).includes(column)) return undefined;
  return { source, column };
});
const columnMapping = computed<GuestImportColumnMapping | undefined>(() => {
  const { firstName, lastName, displayName, preferredName, categoryCode } = choices.value;
  const selected = Object.values(choices.value).filter((index) => index !== null);
  if (!firstName || !lastName || new Set(selected).size !== selected.length) return undefined;
  return { firstName, lastName, ...(displayName ? { displayName } : {}), ...(preferredName ? { preferredName } : {}), ...(categoryCode ? { categoryCode } : {}) };
});
const preview = ref<GuestImportPreview | null>(null);
const error = ref("");
const committed = ref<GuestImportCommit | null>(null);
const selected = ref<Record<number, string>>({});
const newReferenceRows = ref<number[]>([]);
const cleanCount = computed(() => preview.value?.rows.filter((row) => !row.errors.length && !row.duplicateCount).length ?? 0);
const reuse = computed(() => (preview.value?.rows ?? []).flatMap(({ rowNumber, matches }) => {
  const match = matches.find(({ personId }) => personId === selected.value[rowNumber]);
  return match ? [{ rowNumber, personId: match.personId, expectedRevision: match.revision }] : [];
}));
const updateChoice = (personId: string): string => `update:${personId}`;
const selectedUpdates = computed(() => Object.fromEntries((preview.value?.rows ?? []).flatMap(({ rowNumber, updateMatches }) => {
  const match = updateMatches.find(({ personId }) => updateChoice(personId) === selected.value[rowNumber]);
  return match ? [[rowNumber, match] as const] : [];
})));
const updates = computed(() => Object.entries(selectedUpdates.value).map(([rowNumber, match]) => ({
  rowNumber: Number(rowNumber), personId: match.personId, expectedRevision: match.revision,
})));
const separateProfileChoice = "separate-profile";
const distinctProfileRows = computed(() => (preview.value?.rows ?? [])
  .filter((row) => !row.errors.length && row.duplicateCount > 0 && selected.value[row.rowNumber] === separateProfileChoice)
  .map((row) => row.rowNumber));
const importCount = computed(() => cleanCount.value + reuse.value.length + distinctProfileRows.value.length + updates.value.length + newReferenceRows.value.length);
const busy = ref(false);

function clearPreview(): void {
  preview.value = null;
  selected.value = {};
  newReferenceRows.value = [];
  committed.value = null;
  error.value = "";
}

function clearMapping(): void {
  sourceColumns.value = [];
  matchReferences.value = false;
  matchingSource.value = "";
  referenceColumn.value = null;
  choices.value = { firstName: null, lastName: null, displayName: null, preferredName: null, categoryCode: null };
  clearPreview();
}

function discardPrivateImport(): void {
  file.value = null;
  workbook.value = null;
  if (fileInput.value) fileInput.value.value = "";
  clearMapping();
}

function selectFile(event: Event): void {
  file.value = (event.target as HTMLInputElement).files?.[0] ?? null;
  workbook.value = null;
  sheetIndex.value = 1;
  headerRow.value = 1;
  clearMapping();
}

async function encodeWorkbook(input: File): Promise<string> {
  const bytes = new Uint8Array(await input.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x4000));
  }
  return btoa(binary);
}

function importFile(): File | null {
  const input = file.value;
  if (!input) return null;
  const xlsxFile = isWorkbook.value;
  const sizeLimit = xlsxFile ? 256 * 1024 : 64 * 1024;
  if (input.size > sizeLimit || input.size === 0 || (!xlsxFile && !input.name.toLowerCase().endsWith(".csv"))) {
    error.value = t("eventGuests.import.invalidFile");
    return null;
  }
  return input;
}

async function decodeCsv(input: File): Promise<string | null> {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(await input.arrayBuffer());
  } catch {
    error.value = t("eventGuests.import.invalidFile");
    return null;
  }
}

function reportPreviewError(failure: unknown): void {
  if (!active) return;
  if (failure instanceof ApiError && [401, 403].includes(failure.status)) discardPrivateImport();
  if (failure instanceof ApiError && failure.code === "GUEST_IMPORT_XLSX_INVALID") {
    error.value = t("eventGuests.import.invalidWorkbook");
  } else if (failure instanceof ApiError && failure.code === "GUEST_IMPORT_CSV_INVALID") {
    error.value = t("eventGuests.import.invalidCsv");
  } else if (failure instanceof ApiError && failure.code === "GUEST_IMPORT_MAPPING_INVALID") {
    error.value = t("eventGuests.import.invalidMapping");
  } else {
    error.value = failure instanceof ApiError ? formatApiError(failure, t) : t("eventGuests.import.failed");
  }
}

async function inspectColumns(): Promise<void> {
  if (!active || busy.value) return;
  const input = importFile();
  if (!input || (isWorkbook.value && !workbook.value)) return;
  if (workbook.value && (!Number.isInteger(headerRow.value) || headerRow.value < 1 || headerRow.value > 1048575)) {
    error.value = t("eventGuests.import.invalidWorkbook");
    return;
  }
  clearMapping();
  busy.value = true;
  try {
    const source = workbook.value;
    if (source) {
      const result = await api.inspectGuestWorkbookColumns(props.eventId, source.xlsx, sheetIndex.value, headerRow.value);
      if (!active) return;
      sourceColumns.value = result.data.columns;
    } else {
      const csv = await decodeCsv(input);
      if (!active || csv === null) return;
      const result = await api.inspectGuestCsvColumns(props.eventId, csv);
      if (!active) return;
      sourceColumns.value = result.data.columns;
    }
    for (const { field, header } of columnFields) {
      choices.value[field] = sourceColumns.value.find(({ label }) => label.toLowerCase().replace(/[\s-]+/g, "_") === header)?.index ?? null;
    }
  } catch (failure) {
    reportPreviewError(failure);
  } finally {
    if (active) busy.value = false;
  }
}

async function prepare(): Promise<void> {
  if (!active || busy.value) return;
  const input = importFile();
  if (!input) return;
  const mapping = columnMapping.value;
  if (sourceColumns.value.length && !mapping) {
    error.value = t("eventGuests.import.invalidMapping");
    return;
  }

  const reference = referenceMatch.value;
  if (matchReferences.value && !reference) {
    error.value = t("eventGuests.import.invalidReferenceMatch");
    return;
  }

  clearPreview();
  busy.value = true;
  try {
    let batchId: string;
    if (isWorkbook.value) {
      if (!workbook.value) {
        const xlsx = await encodeWorkbook(input);
        if (!active) return;
        const { data } = await api.inspectGuestWorkbook(props.eventId, xlsx);
        if (!active) return;
        workbook.value = { xlsx, sheets: data.sheets };
        sheetIndex.value = data.sheets[0]!.index;
        return;
      }
      const { data } = await api.prepareGuestWorkbookPreview(props.eventId, workbook.value.xlsx, sheetIndex.value, headerRow.value, mapping, reference);
      batchId = data.batchId;
    } else {
      const csv = await decodeCsv(input);
      if (!active || csv === null) return;
      const { data } = await api.prepareGuestImportPreview(props.eventId, csv, mapping, reference);
      batchId = data.batchId;
    }
    if (!active) return;
    const result = await api.getGuestImportPreview(props.eventId, batchId);
    if (!active) return;
    if (mapping?.categoryCode !== undefined && result.data.categoryMapping !== true) {
      error.value = t("eventGuests.import.categoryUnavailable");
      return;
    }
    preview.value = result.data;
  } catch (failure) {
    reportPreviewError(failure);
  } finally {
    if (active) busy.value = false;
  }
}
async function commit(): Promise<void> {
  if (!active || busy.value) return;
  const batch = preview.value;
  const distinct = distinctProfileRows.value;
  const profileUpdates = updates.value;
  const references = newReferenceRows.value;
  const confirmation = references.length ? "eventGuests.import.confirmReferenceCommit"
    : profileUpdates.length ? "eventGuests.import.confirmUpdateCommit"
    : distinct.length ? "eventGuests.import.confirmDistinctCommit" : "eventGuests.import.confirmCommit";
  const message = t(confirmation, {
    created: cleanCount.value + distinct.length + references.length, reused: reuse.value.length,
    updated: profileUpdates.length, distinct: distinct.length,
  }) + (batch?.categoryMapping ? " " + t("eventGuests.import.confirmCategories") : "");
  if (!batch || !importCount.value || !window.confirm(message)) return;
  busy.value = true;
  error.value = "";
  try {
    const result = await api.commitGuestImport(props.eventId, batch.batchId, reuse.value, distinct, profileUpdates, references);
    if (!active) return;
    committed.value = result.data;
    emit("committed");
  } catch (failure) {
    if (!active) return;
    if (failure instanceof ApiError && [401, 403].includes(failure.status)) discardPrivateImport();
    else if (failure instanceof ApiError && (failure.status === 412 || ["GUEST_IMPORT_CATEGORY_CHANGED", "GUEST_IMPORT_CATEGORY_SNAPSHOT_INVALID"].includes(failure.code))) clearPreview();
    error.value = failure instanceof ApiError
      ? (failure.status === 412 ? t("eventGuests.import.refreshPreview") : formatApiError(failure, t))
      : t("eventGuests.import.commitFailed");
  } finally {
    if (active) busy.value = false;
  }
}

async function downloadReport(): Promise<void> {
  if (!active || busy.value) return;
  if (!preview.value) return;
  busy.value = true;
  error.value = "";
  try {
    const { data: report } = await api.getGuestImportReport(props.eventId, preview.value.batchId);
    if (!active) return;
    const csv = formatGuestCsv([
      ["preview_row", "outcome", "issues", "possible_registry_matches"],
      ...report.rows.map((row) => [row.rowNumber, row.outcome, row.errors.join("|"), row.duplicateCount]),
    ]);
    downloadGuestCsv(`guest-import-${report.state === "ready" ? "preview" : "result"}-${report.batchId}.csv`, csv);
  } catch (failure) {
    if (!active) return;
    if (failure instanceof ApiError && [401, 403].includes(failure.status)) discardPrivateImport();
    error.value = failure instanceof ApiError ? formatApiError(failure, t) : t("eventGuests.import.reportFailed");
  } finally {
    if (active) busy.value = false;
  }
}
onBeforeUnmount(() => { active = false; discardPrivateImport(); });
</script>

<template>
  <section class="guest-import" aria-labelledby="guest-import-heading">
    <h3 id="guest-import-heading">{{ t("eventGuests.import.title") }}</h3>
    <p>{{ t("eventGuests.import.instructions") }}</p>
    <form @submit.prevent="prepare">
      <label for="guest-import-file">{{ t("eventGuests.import.file") }}</label>
      <input id="guest-import-file" ref="fileInput" type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        :disabled="busy" @change="selectFile">
      <template v-if="workbook">
        <label for="guest-import-sheet">{{ t("eventGuests.import.worksheet") }}</label>
        <select id="guest-import-sheet" v-model.number="sheetIndex" :disabled="busy" @change="clearMapping">
          <option v-for="sheet in workbook.sheets" :key="sheet.index" :value="sheet.index">{{ sheet.name }}</option>
        </select>
        <label for="guest-import-header">{{ t("eventGuests.import.headerRow") }}</label>
        <input id="guest-import-header" v-model.number="headerRow" type="number" min="1" max="1048575" required
          :disabled="busy" @input="clearMapping">
      </template>
      <button v-if="file && (!isWorkbook || workbook) && !sourceColumns.length" class="button button-secondary"
        type="button" :disabled="busy" @click="inspectColumns">{{ t("eventGuests.import.mapColumns") }}</button>
      <fieldset v-if="sourceColumns.length" :disabled="busy">
        <legend>{{ t("eventGuests.import.mapColumns") }}</legend>
        <div v-for="{ field, required } in columnFields" :key="field">
          <label :for="`guest-import-column-${field}`">{{ t(field === "categoryCode" ? "eventGuests.import.categoryColumn" : `registry.${field}`) }}</label>
          <select :id="`guest-import-column-${field}`" v-model="choices[field]" @change="clearPreview">
            <option :value="null" :disabled="required">{{ t(required ? "eventGuests.import.chooseColumn" : "eventGuests.import.blankColumn") }}</option>
            <option v-for="column in sourceColumns" :key="column.index" :value="column.index">
              {{ column.index }} · {{ column.label || t("eventGuests.import.unnamedColumn") }}
            </option>
          </select>
        </div>
        <p>{{ t("eventGuests.import.categoryHelp") }}</p>
        <label>
          <input v-model="matchReferences" type="checkbox" @change="clearPreview">
          {{ t("eventGuests.import.matchReferences") }}
        </label>
        <template v-if="matchReferences">
          <div>
            <label for="guest-import-reference-source">{{ t("registry.references.source") }}</label>
            <input id="guest-import-reference-source" v-model="matchingSource" required maxlength="40" @input="clearPreview">
          </div>
          <div>
            <label for="guest-import-reference-column">{{ t("eventGuests.import.referenceColumn") }}</label>
            <select id="guest-import-reference-column" v-model="referenceColumn" @change="clearPreview">
              <option :value="null" disabled>{{ t("eventGuests.import.chooseColumn") }}</option>
              <option v-for="column in sourceColumns" :key="column.index" :value="column.index">
                {{ column.index }} · {{ column.label || t("eventGuests.import.unnamedColumn") }}
              </option>
            </select>
          </div>
          <p>{{ t("eventGuests.import.referenceModeHelp") }}</p>
        </template>
        <button class="button button-secondary" type="button" @click="clearMapping">{{ t("eventGuests.import.standardHeaders") }}</button>
      </fieldset>
      <button class="button button-primary" type="submit" :disabled="busy || !file">
        {{ t(isWorkbook && !workbook ? "eventGuests.import.chooseWorksheet" : "eventGuests.import.preview") }}
      </button>
    </form>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <template v-if="preview">
      <p v-if="committed" role="status">{{ t("eventGuests.import.committed", { imported: committed.importedCount, skipped: committed.skippedCount }) }}</p>
      <p v-if="committed?.categorizedRows !== undefined" role="status">{{ t("eventGuests.import.categorized", { count: committed.categorizedRows }) }}</p>
      <template v-else>
        <p role="status">{{ t("eventGuests.import.ready", { count: preview.rows.length }) }}</p>
      </template>
      <div class="table-scroll" tabindex="0" :aria-label="t('eventGuests.import.preview')">
        <table class="data-table">
          <thead><tr>
            <th scope="col">{{ t("eventGuests.import.row") }}</th>
            <th scope="col">{{ t("registry.firstName") }}</th>
            <th scope="col">{{ t("registry.lastName") }}</th>
            <th v-if="preview.matchingSource" scope="col">{{ t("registry.references.value") }}</th>
            <th v-if="preview.categoryMapping" scope="col">{{ t("eventGuests.import.categoryColumn") }}</th>
            <th scope="col">{{ t("eventGuests.import.review") }}</th>
          </tr></thead>
          <tbody>
            <tr v-for="row in preview.rows" :key="row.rowNumber">
              <td>{{ row.rowNumber }}</td>
              <td>{{ row.names.firstName }}</td>
              <td>{{ row.names.lastName }}</td>
              <td v-if="preview.matchingSource">{{ row.sourceReference ?? "—" }}</td>
              <td v-if="preview.categoryMapping">
                <template v-if="row.category">{{ row.category.label }} ({{ row.category.code }})</template>
                <template v-else>{{ row.sourceCategoryCode || t("eventGuests.import.noCategory") }}</template>
              </td>
              <td><ul v-if="row.errors.length || row.duplicateCount">
                <li v-for="issue in row.errors" :key="issue">
                  {{ t(issue === "duplicate_in_file" && preview.matchingSource ? "eventGuests.import.repeatedReference" : `eventGuests.import.issue.${issue}`) }}
                </li>
                <li v-if="row.duplicateCount">{{ preview.matchingSource
                  ? t("eventGuests.import.referenceMatch", { source: preview.matchingSource })
                  : t("eventGuests.import.matches", { count: row.duplicateCount }) }}</li>
              </ul><span v-else>{{ t("eventGuests.import.clear") }}</span>
                <label v-if="!committed && preview.canCreateReferences && row.errors.length === 1
                    && row.errors[0] === 'reference_unmatched'">
                  <input v-model="newReferenceRows" type="checkbox" :value="row.rowNumber" :disabled="busy">
                  {{ t("eventGuests.import.createWithReference", { row: row.rowNumber }) }}
                </label>
                <div v-if="!committed && row.duplicateCount && !row.errors.length">
                  <label :for="`guest-import-duplicate-${row.rowNumber}`">{{ t("eventGuests.import.resolveDuplicate", { row: row.rowNumber }) }}</label>
                  <select :id="`guest-import-duplicate-${row.rowNumber}`" :value="selected[row.rowNumber] ?? ''" :disabled="busy"
                    @change="selected[row.rowNumber] = ($event.target as HTMLSelectElement).value">
                    <option value="">{{ t("eventGuests.import.skip") }}</option>
                    <option v-for="match in row.matches" :key="match.personId" :value="match.personId">
                      {{ [...new Set([match.name, match.displayName, match.preferredName].filter(Boolean))].join(" · ") }}
                    </option>
                    <option v-for="match in row.updateMatches" :key="updateChoice(match.personId)" :value="updateChoice(match.personId)"
                      :disabled="!!row.category && match.onEvent">
                      {{ t(match.onEvent ? "eventGuests.import.updateMatch" : "eventGuests.import.updateAndLinkMatch", {
                        name: [...new Set([match.name, match.displayName, match.preferredName].filter(Boolean))].join(" · "),
                      }) }}
                    </option>
                    <option v-if="!preview.matchingSource" :value="separateProfileChoice">{{ t("eventGuests.import.createSeparate") }}</option>
                  </select>
                  <p v-if="row.category && row.updateMatches.some(match => match.onEvent)" class="muted">{{ t("eventGuests.import.existingCategoryHelp") }}</p>
                  <template v-if="selectedUpdates[row.rowNumber]">
                    <ul>
                      <li v-for="change in selectedUpdates[row.rowNumber]?.changes" :key="change.field">
                        {{ t("eventGuests.import.profileChange", {
                          field: t(`registry.${change.field}`),
                          current: change.current ?? t("eventGuests.import.blankValue"), proposed: change.proposed,
                        }) }}
                      </li>
                    </ul>
                    <p v-if="selectedUpdates[row.rowNumber]?.onEvent" class="muted">{{ t("eventGuests.import.pinnedEventName") }}</p>
                  </template>
                </div>
                <p v-if="!committed && row.duplicateCount && !row.errors.length && !row.matches.length && !row.updateMatches.length" class="muted">
                  {{ t("eventGuests.import.noLinkableMatches") }}
                </p>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <template v-if="!committed">
        <button v-if="importCount" class="button button-primary" type="button" :disabled="busy" @click="commit">
          {{ t("eventGuests.import.commit", { count: importCount }) }}
        </button>
        <p v-else class="muted">{{ t("eventGuests.import.noCleanRows") }}</p>
      </template>
      <div>
        <button class="button button-secondary" type="button" :disabled="busy" @click="downloadReport">
          {{ t("eventGuests.import.downloadReport") }}
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.guest-import { min-inline-size:0; display: grid; gap: 0.75rem; margin-top: 1rem; }
.table-scroll { min-inline-size:0; max-inline-size:100%; overflow-x:auto; }
.table-scroll:focus-visible { outline:2px solid currentColor; outline-offset:3px; }
.data-table { min-inline-size:40rem; }
.guest-import td { overflow-wrap: anywhere; }
</style>
