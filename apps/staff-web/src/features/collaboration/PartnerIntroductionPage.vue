<script setup lang="ts">
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import { ApiError } from "../../api";
import BookingCollaborationProposal from "./BookingCollaborationProposal.vue";
const props = defineProps<{ organizationId: string; token: string | null; invalid: boolean; canManage: boolean; disabled: boolean }>();
const emit = defineEmits<{ denied: [failure: ApiError] }>();
const { t } = useI18n();
const created = ref(false);
</script>
<template>
  <section class="panel introduction-page" aria-labelledby="introduction-page-heading">
    <h2 id="introduction-page-heading">{{ t("partnerIntroductions.pageTitle") }}</h2>
    <p>{{ t("partnerIntroductions.pageHelp") }}</p>
    <p v-if="props.invalid" role="alert">{{ t("partnerIntroductions.invalidLink") }}</p>
    <p v-else-if="!props.token" role="status">{{ t("partnerIntroductions.missingLink") }}</p>
    <p v-else-if="!props.canManage" role="status">{{ t("partnerIntroductions.noPermission") }}</p>
    <template v-else>
      <p v-if="created" role="status">{{ t("bookingProposal.created") }}</p>
      <BookingCollaborationProposal :organization-id="props.organizationId" :initial-introduction-token="props.token" :disabled="props.disabled" @created="created = true" @denied="emit('denied', $event)" />
    </template>
    <a href="/">{{ t("partnerIntroductions.returnWorkspace") }}</a>
  </section>
</template>
<style scoped>
.introduction-page { display:grid;gap:1rem;min-width:0;overflow-wrap:anywhere; }
</style>
