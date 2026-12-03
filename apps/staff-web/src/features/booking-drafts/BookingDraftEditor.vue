<script setup lang="ts">
import type {Ref} from "vue";
import {useI18n} from "vue-i18n";
import type {useBookingDraft} from "./useBookingDraft";
import {useInquiryPresentation} from "../booking-inquiries/useInquiryPresentation";
const props=defineProps<{workspace:ReturnType<typeof useBookingDraft>&{busy:Ref<boolean>}}>();
const {formatDate}=useInquiryPresentation();
const {t}=useI18n();
const commercialStatusLabel = (value: string): string => {
  const labels: Record<string, () => string> = {
    draft: () => t("commercialBooking.stateDraft"),
    offered: () => t("commercialBooking.stateOffered"),
    confirmed: () => t("commercialBooking.stateConfirmed"),
    cancelled: () => t("commercialBooking.stateCancelled"),
    issued: () => t("commercialBooking.stateIssued"),
    accepted: () => t("commercialBooking.stateAccepted"),
    rejected: () => t("commercialBooking.stateRejected"),
    expired: () => t("commercialBooking.stateExpired"),
    superseded: () => t("commercialBooking.stateSuperseded"),
    queued: () => t("commercialBooking.stateQueued"),
    sending: () => t("commercialBooking.stateSending"),
    sent: () => t("commercialBooking.stateSent"),
    failed: () => t("commercialBooking.stateFailed"),
    uncertain: () => t("commercialBooking.stateUncertain"),
    approved: () => t("commercialBooking.stateApproved"),
    returned_for_changes: () => t("commercialBooking.stateReturnedForChanges"),
    confirmed_sent: () => t("commercialBooking.stateConfirmedSent"),
    confirmed_not_sent: () => t("commercialBooking.stateConfirmedNotSent"),
  };
  return labels[value]?.() ?? value.replaceAll("_", " ");
};

const {
  detail: bookingDraftDetail,
  sourceAnswerItems: bookingDraftSourceAnswerItems,
  editorOpen: bookingDraftEditorOpen,
  valuesJson: bookingDraftValuesJson,
  draftAnswers: bookingDraftAnswers,
  sourceFormFields: bookingDraftSourceFormFields,
  allocationOptions: bookingDraftAllocationOptions,
  allocationAvailabilityPreview: bookingDraftAllocationAvailabilityPreview,
  allocationAvailabilityPreviewIsCurrent: bookingDraftAllocationAvailabilityPreviewIsCurrent,
  allocationAvailabilityPreviewBusy: bookingDraftAllocationAvailabilityPreviewBusy,
  previewAvailability: previewBookingDraftAllocationAvailability,
  spaceLines: bookingDraftSpaceLines,
  resourceLines: bookingDraftResourceLines,
  addSpaceLine: addBookingDraftSpaceLine,
  removeSpaceLine: removeBookingDraftSpaceLine,
  applySpaceAlternative: applyBookingDraftSpaceAlternative,
  addResourceLine: addBookingDraftResourceLine,
  removeResourceLine: removeBookingDraftResourceLine,
  requestedStart: bookingDraftRequestedStart,
  requestedEnd: bookingDraftRequestedEnd,
  timezone: bookingDraftTimezone,
  changeReason: bookingDraftChangeReason,
  canManage: canManageBookingDraft,
  saveRevision: saveBookingDraftRevision,
} = props.workspace;
const {busy}=props.workspace;
</script>
<template>


            <section v-if="bookingDraftDetail && bookingDraftEditorOpen" class="inquiry-card booking-draft-editor">
              <div class="inquiry-card-heading">
                <div>
                  <h4>{{ t("commercialBooking.bookingDraftTitle", { id: bookingDraftDetail.draftId.slice(0, 8) }) }}</h4>
                  <p class="fine-print">{{ t("commercialBooking.currentRevisionStatus", { revision: bookingDraftDetail.currentRevisionNumber, status: commercialStatusLabel(bookingDraftDetail.status) }) }}</p>
                </div>
                <button class="button button-quiet" type="button" :disabled="busy" @click="bookingDraftEditorOpen = false">{{ t('commercialBooking.close') }}</button>
              </div>

              <section
                v-if="bookingDraftDetail.currentRevision?.sourceFormRevisionId"
                class="inquiry-card source-inquiry-answers"
              >
                <div class="inquiry-card-heading">
                  <h5>{{ t("bookingInquiry.submittedAnswers") }}</h5>
                  <span class="fine-print">
                    {{ t("bookingInquiry.formRevisionLabel", {
                      revision: bookingDraftDetail.currentRevision.sourceFormRevisionId.slice(0, 8),
                    }) }}
                  </span>
                </div>
                <dl v-if="bookingDraftSourceAnswerItems.length" class="answer-list">
                  <template v-for="answer in bookingDraftSourceAnswerItems" :key="answer.code">
                    <dt>{{ answer.label }}</dt><dd>{{ answer.value }}</dd>
                  </template>
                </dl>
                <p v-else class="muted">{{ t("bookingInquiry.noAnswers") }}</p>
              </section>

              <div v-if="bookingDraftDetail.revisionHistory.length" class="draft-revision-history">
                <h5>{{ t('commercialBooking.revisionHistory') }}</h5>
                <ol class="history-list">
                  <li v-for="history in bookingDraftDetail.revisionHistory" :key="history.revisionId">
                    <strong>{{ t("commercialBooking.revisionNumber", { number: history.revisionNumber }) }}</strong>
                    <span>{{ history.changeReason ?? "No change reason recorded" }}</span>
                    <small>{{ history.createdByDisplayName }} · {{ formatDate(history.createdAt) }}</small>
                  </li>
                </ol>
              </div>

              <template v-if="canManageBookingDraft">
                <p class="fine-print">
                  {{ t("commercialBooking.draftImmutableInfo") }}
                </p>
                <form class="draft-revision-form" @submit.prevent="saveBookingDraftRevision">
                  <section v-if="bookingDraftSourceFormFields.length" class="draft-answer-editor">
                    <div class="inquiry-card-heading">
                      <h5>{{ t("bookingInquiry.editSubmittedAnswers") }}</h5>
                      <span class="fine-print">{{ t("bookingInquiry.formRevisionLabel", { revision: bookingDraftDetail.currentRevision?.sourceFormRevisionId?.slice(0, 8) ?? "" }) }}</span>
                    </div>
                    <template v-for="field in bookingDraftSourceFormFields" :key="field.code">
                      <label v-if="field.type === 'textarea'">
                        {{ field.label || field.code }}{{ field.required ? " *" : "" }}
                        <textarea :value="String(bookingDraftAnswers[field.code] ?? '')" :required="field.required" :minlength="field.minLength" :maxlength="field.maxLength" rows="3" @input="bookingDraftAnswers[field.code] = ($event.target as HTMLTextAreaElement).value"></textarea>
                        <small v-if="field.description || field.helpText" class="muted">{{ field.description || field.helpText }}</small>
                      </label>
                      <label v-else-if="field.type === 'select'">
                        {{ field.label || field.code }}{{ field.required ? " *" : "" }}
                        <select v-model="bookingDraftAnswers[field.code]" :required="field.required">
                          <option value="">{{ t("bookingInquiry.chooseAnswer") }}</option>
                          <option v-for="option in field.options || []" :key="option.value" :value="option.value">{{ option.label }}</option>
                        </select>
                        <small v-if="field.description || field.helpText" class="muted">{{ field.description || field.helpText }}</small>
                      </label>
                      <fieldset v-else-if="field.type === 'multiselect'" class="public-choice-group">
                        <legend>{{ field.label || field.code }}{{ field.required ? " *" : "" }}</legend>
                        <label v-for="option in field.options || []" :key="option.value" class="public-choice">
                          <input v-model="bookingDraftAnswers[field.code]" type="checkbox" :value="option.value" />
                          {{ option.label }}
                        </label>
                        <small v-if="field.description || field.helpText" class="muted">{{ field.description || field.helpText }}</small>
                      </fieldset>
                      <label v-else-if="field.type === 'checkbox'" class="public-checkbox">
                        <input v-model="bookingDraftAnswers[field.code]" type="checkbox" />
                        <span>{{ field.label || field.code }}{{ field.required ? " *" : "" }}</span>
                      </label>
                      <label v-else>
                        {{ field.label || field.code }}{{ field.required ? " *" : "" }}
                        <input
                          v-model="bookingDraftAnswers[field.code]"
                          :type="field.type === 'email' ? 'email' : field.type === 'phone' ? 'tel' : field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : field.type === 'time' ? 'time' : 'text'"
                          :required="field.required"
                          :min="field.min"
                          :max="field.max"
                          :minlength="field.minLength"
                          :maxlength="field.maxLength"
                          :step="field.integer ? 1 : 'any'"
                        />
                        <small v-if="field.type === 'datetime'" class="muted">{{ t("bookingInquiry.dateTimeOffsetHelp") }}</small>
                        <small v-if="field.description || field.helpText" class="muted">{{ field.description || field.helpText }}</small>
                      </label>
                    </template>
                  </section>
                  <label v-else>{{$t('commercialBooking.valuesSnapshot')}}<textarea v-model="bookingDraftValuesJson" rows="8" spellcheck="false"></textarea>
                  </label>
                  <div class="field-grid">
                    <label>{{$t('commercialBooking.requestedStart')}}<input v-model="bookingDraftRequestedStart" type="text" maxlength="80" placeholder="2027-01-18T09:00:00+01:00" />
                    </label>
                    <label>{{$t('commercialBooking.requestedEnd')}}<input v-model="bookingDraftRequestedEnd" type="text" maxlength="80" placeholder="2027-01-18T13:00:00+01:00" />
                    </label>
                    <label>{{$t('commercialBooking.timezone')}}<input v-model="bookingDraftTimezone" type="text" maxlength="80" required />
                    </label>
                  </div>
                  <section class="draft-allocation-editor">
                    <div class="inquiry-card-heading">
                      <h5>{{ t("commercialBooking.spaceLines") }}</h5>
                      <button class="button button-quiet" type="button" :disabled="busy || bookingDraftAllocationOptions.spaces.length === 0" @click="addBookingDraftSpaceLine">
                        {{ t("commercialBooking.addSpaceLine") }}
                      </button>
                    </div>
                    <p v-if="bookingDraftAllocationOptions.spaces.length === 0" class="muted">{{ t("commercialBooking.noActiveSpaces") }}</p>
                    <div v-for="(line, index) in bookingDraftSpaceLines" :key="'space-' + index" class="draft-allocation-row">
                      <label>
                        {{ t("commercialBooking.space") }}
                        <select v-model="line.venueSpaceId" required>
                          <option value="">{{ t("commercialBooking.chooseSpace") }}</option>
                          <option v-for="space in bookingDraftAllocationOptions.spaces" :key="space.venueSpaceId" :value="space.venueSpaceId">
                            {{ space.venueName }} · {{ space.name }} ({{ space.code }}){{ space.capacity === null ? "" : " · " + t("commercialBooking.capacityValue", { capacity: space.capacity }) }}
                          </option>
                        </select>
                      </label>
                      <label>
                        {{ t("commercialBooking.blockKind") }}
                        <select v-model="line.blockKind">
                          <option value="setup">{{ t("commercialBooking.blockSetup") }}</option>
                          <option value="rehearsal">{{ t("commercialBooking.blockRehearsal") }}</option>
                          <option value="event_use">{{ t("commercialBooking.blockEventUse") }}</option>
                          <option value="teardown">{{ t("commercialBooking.blockTeardown") }}</option>
                          <option value="buffer">{{ t("commercialBooking.blockBuffer") }}</option>
                        </select>
                      </label>
                      <label>
                        {{ t("commercialBooking.startsAt") }}
                        <input v-model="line.startsAt" type="text" required placeholder="2027-01-18T09:00:00+01:00" />
                      </label>
                      <label>
                        {{ t("commercialBooking.endsAt") }}
                        <input v-model="line.endsAt" type="text" required placeholder="2027-01-18T13:00:00+01:00" />
                      </label>
                      <label>
                        {{ t("commercialBooking.requestedCapacity") }}
                        <input v-model.number="line.requestedCapacity" type="number" min="1" step="1" :placeholder="t('commercialBooking.optional')" />
                      </label>
                      <button class="button button-quiet" type="button" :disabled="busy" @click="removeBookingDraftSpaceLine(index)">{{ t("commercialBooking.removeLine") }}</button>
                    </div>
                    <p class="fine-print">{{ t("commercialBooking.allocationIntervalHelp") }}</p>
                  </section>
                  <section class="draft-allocation-editor">
                    <div class="inquiry-card-heading">
                      <h5>{{ t("commercialBooking.resourceLines") }}</h5>
                      <button class="button button-quiet" type="button" :disabled="busy || !bookingDraftAllocationOptions.resources.some((resource) => resource.capacity > 0)" @click="addBookingDraftResourceLine">
                        {{ t("commercialBooking.addResourceLine") }}
                      </button>
                    </div>
                    <p v-if="!bookingDraftAllocationOptions.resources.some((resource) => resource.capacity > 0)" class="muted">{{ t("commercialBooking.noReservableResources") }}</p>
                    <div v-for="(line, index) in bookingDraftResourceLines" :key="'resource-' + index" class="draft-allocation-row">
                      <label>
                        {{ t("commercialBooking.resource") }}
                        <select v-model="line.resourceTypeId" required>
                          <option value="">{{ t("commercialBooking.chooseResource") }}</option>
                          <option v-for="resource in bookingDraftAllocationOptions.resources" :key="resource.resourceTypeId" :value="resource.resourceTypeId" :disabled="resource.capacity < 1">
                            {{ resource.name }} ({{ resource.code }}) · {{ resource.capacity }} {{ resource.unitLabel }}
                          </option>
                        </select>
                      </label>
                      <label>
                        {{ t("commercialBooking.requestedQuantity") }}
                        <input v-model.number="line.requestedQuantity" type="number" min="1" step="1" required />
                      </label>
                      <button class="button button-quiet" type="button" :disabled="busy" @click="removeBookingDraftResourceLine(index)">{{ t("commercialBooking.removeLine") }}</button>
                    </div>
                    <p class="fine-print">{{ t("commercialBooking.resourceCapacityHelp") }}</p>
                  </section>
                  <section class="draft-allocation-preview">
                    <div class="inquiry-card-heading">
                      <div>
                        <h5>{{ t("commercialBooking.availabilityPreview") }}</h5>
                        <p class="fine-print">{{ t("commercialBooking.availabilityPreviewHelp") }}</p>
                      </div>
                      <button class="button button-secondary" type="button" :disabled="busy || bookingDraftAllocationAvailabilityPreviewBusy" @click="previewBookingDraftAllocationAvailability">
                        {{ bookingDraftAllocationAvailabilityPreviewBusy ? t("commercialBooking.checkingAvailability") : t("commercialBooking.checkAvailability") }}
                      </button>
                    </div>
                    <p v-if="bookingDraftAllocationAvailabilityPreview && !bookingDraftAllocationAvailabilityPreviewIsCurrent" class="fine-print">
                      {{ t("commercialBooking.availabilityPreviewStale") }}
                    </p>
                    <template v-else-if="bookingDraftAllocationAvailabilityPreviewIsCurrent && bookingDraftAllocationAvailabilityPreview">
                      <p class="fine-print">{{ t("commercialBooking.availabilityCheckedAt", { value: formatDate(bookingDraftAllocationAvailabilityPreview.checkedAt) }) }}</p>
                      <div v-for="result in bookingDraftAllocationAvailabilityPreview.spaces" :key="'space-preview-' + result.index" class="allocation-preview-result">
                        <strong>{{ t("commercialBooking.space") }} {{ result.index }}</strong>
                        <span :class="result.available ? 'pill pill-success' : 'pill pill-warning'">
                          {{ result.available ? t("commercialBooking.availabilityAvailable") : t("commercialBooking.availabilityConflict") }}
                        </span>
                        <p v-if="result.reason === 'space_unavailable'" class="fine-print">
                          {{ t("commercialBooking.availabilityReason.space_unavailable") }}
                        </p>
                        <p v-for="(conflict, conflictIndex) in result.conflicts" :key="conflictIndex" class="fine-print">
                          {{ t("commercialBooking.conflictKind." + conflict.kind) }} · {{ formatDate(conflict.startsAt) }} – {{ formatDate(conflict.endsAt) }}
                        </p>
                        <div
                          v-if="!result.available && bookingDraftAllocationAvailabilityPreview.spaceAlternatives.find((entry) => entry.index === result.index)?.alternatives.length"
                          class="allocation-alternatives"
                        >
                          <strong>{{ t("commercialBooking.spaceAlternatives") }}</strong>
                          <button
                            v-for="alternative in bookingDraftAllocationAvailabilityPreview.spaceAlternatives.find((entry) => entry.index === result.index)?.alternatives ?? []"
                            :key="alternative.venueSpaceId"
                            class="button button-quiet"
                            type="button"
                            :disabled="busy"
                            @click="applyBookingDraftSpaceAlternative(result.index, alternative.venueSpaceId)"
                          >
                            {{ t("commercialBooking.useSpaceAlternative", { space: alternative.venueName + ' · ' + alternative.name }) }}
                            <span v-if="alternative.capacity !== null">({{ alternative.capacity }})</span>
                          </button>
                        </div>
                      </div>
                      <div v-for="result in bookingDraftAllocationAvailabilityPreview.resources" :key="'resource-preview-' + result.index" class="allocation-preview-result">
                        <strong>{{ t("commercialBooking.resource") }} {{ result.index }}</strong>
                        <span v-if="!result.checked" class="pill pill-neutral">{{ t("commercialBooking.availabilityReason." + (result.reason ?? "resource_interval_missing")) }}</span>
                        <span v-else :class="result.available ? 'pill pill-success' : 'pill pill-warning'">
                          {{ result.available ? t("commercialBooking.availabilityAvailable") : t("commercialBooking.availabilityConflict") }}
                        </span>
                        <p v-if="result.checked" class="fine-print">
                          {{ t("commercialBooking.resourceAvailabilityQuantity", { requested: result.totalRequestedQuantity, available: result.availableQuantity ?? 0 }) }}
                        </p>
                        <p v-if="result.reason && result.reason !== 'resource_interval_missing' && result.reason !== 'resource_interval_invalid'" class="fine-print">
                          {{ t("commercialBooking.availabilityReason." + result.reason) }}
                        </p>
                        <div
                          v-if="bookingDraftAllocationAvailabilityPreview.resourcePools.find((entry) => entry.index === result.index)?.pools.length"
                          class="allocation-pool-breakdown"
                        >
                          <strong>{{ t("commercialBooking.resourcePoolBreakdown") }}</strong>
                          <p class="fine-print">{{ t("commercialBooking.resourcePoolBreakdownHelp") }}</p>
                          <ul>
                          <li v-for="pool in bookingDraftAllocationAvailabilityPreview.resourcePools.find((entry) => entry.index === result.index)?.pools ?? []" :key="pool.resourcePoolId">
                            {{ pool.venueName }} · {{ pool.name }}: {{ t("commercialBooking.poolCapacityAvailable", { available: pool.availableQuantity, capacity: pool.capacity }) }}
                          </li>
                          </ul>
                        </div>
                      </div>
                      <p class="fine-print">{{ t("commercialBooking.availabilityPreviewAdvisory") }}</p>
                    </template>
                  </section>
                  <label>{{$t('commercialBooking.changeReason')}}<textarea v-model="bookingDraftChangeReason" rows="2" maxlength="2000" required  :placeholder="t('commercialBooking.changeReasonPlaceholder')"></textarea>
                  </label>
                  <div class="form-actions">
                    <button class="button button-primary" type="submit" :disabled="busy || bookingDraftChangeReason.trim().length < 3">
                      {{ t("commercialBooking.saveRevision") }} {{ bookingDraftDetail.currentRevisionNumber + 1 }}
                    </button>
                    <span class="fine-print">{{ t("commercialBooking.revisionUnchangedWithNumber", { revision: bookingDraftDetail.currentRevisionNumber }) }}</span>
                  </div>
                </form>
              </template>
              <p v-else class="fine-print">{{ t('commercialBooking.readOnly') }}</p>
            </section>

</template>
