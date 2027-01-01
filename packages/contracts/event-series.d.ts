export interface EventSeriesOverride {
  readonly ordinal: number;
  readonly startsAtLocal: string;
  readonly title: string;
  readonly durationSeconds: number;
}
export interface EventSeriesConfiguration {
  readonly title: string;
  readonly timezoneName: string;
  readonly startsAtLocal: string;
  readonly frequency: 'daily' | 'weekly';
  readonly interval: number;
  readonly count: number;
  readonly durationSeconds: number;
  readonly exclusions: readonly number[];
  readonly overrides: readonly EventSeriesOverride[];
}
export interface EventSeriesChoice {
  readonly ordinal: number;
  readonly startsAt: string;
}
export interface EventSeriesOption {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly offset: string;
  readonly endsAtLocal: string;
  readonly endOffset: string;
}
export interface EventSeriesOccurrence {
  readonly ordinal: number;
  readonly startsAtLocal: string;
  readonly title: string;
  readonly durationSeconds: number;
  readonly excluded: boolean;
  readonly kind: 'unique' | 'ambiguous' | 'gap';
  readonly options: readonly EventSeriesOption[];
}
export interface EventSeriesCalendar {
  readonly configuration: EventSeriesConfiguration;
  readonly occurrences: readonly EventSeriesOccurrence[];
}
export interface EventSeriesApplyInput {
  readonly configuration: EventSeriesConfiguration;
  readonly choices: readonly EventSeriesChoice[];
  readonly expectedVersion: number;
  readonly sourceFingerprint: string;
  readonly reviewFingerprint: string;
  readonly reviewed: true;
  readonly acknowledgedIndependentDrafts: true;
  readonly reason: string;
}
export interface EventSeriesCommand {
  readonly commandId: string;
  readonly input: EventSeriesApplyInput;
}
export interface EventSeriesCreation {
  readonly eventId: string;
  readonly eventCode: string;
  readonly title: string;
  readonly descriptionInternal: null;
  readonly status: 'draft';
  readonly detailsRevision: 1;
  readonly currentRevision: 1;
  readonly scheduleRevisionId: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly timezoneName: string;
}
export interface EventSeriesReceipt {
  readonly seriesId: string;
  readonly version: number;
  readonly commandId: string;
  readonly recordedAt: string;
  readonly recordedByName: string;
  readonly reason: string;
  readonly created: readonly { readonly ordinal: number; readonly receipt: EventSeriesCreation }[];
}
export interface EventSeriesPreview {
  readonly seriesId: string;
  readonly expectedVersion: number;
  readonly configuration: EventSeriesConfiguration;
  readonly created: readonly { readonly ordinal: number; readonly eventId: string }[];
  readonly sourceFingerprint: string;
  readonly reviewFingerprint: string;
  readonly selected: readonly { readonly ordinal: number; readonly title: string; readonly startsAtLocal: string;
    readonly durationSeconds: number; readonly startsAt: string; readonly endsAt: string; readonly eventCode: string }[];
  readonly overlaps: readonly { readonly firstOrdinal: number; readonly secondOrdinal: number }[];
  readonly canApply: boolean;
  readonly asOf: string;
  readonly calendar: readonly EventSeriesOccurrence[];
  readonly choices: readonly EventSeriesChoice[];
}
export interface EventSeriesDetail {
  readonly seriesId: string;
  readonly version: number;
  readonly configuration: EventSeriesConfiguration;
  readonly created: readonly { readonly ordinal: number; readonly eventId: string }[];
  readonly history: readonly EventSeriesReceipt[];
  readonly asOf: string;
}
export interface EventSeriesList {
  readonly series: readonly { readonly seriesId: string; readonly version: number; readonly title: string;
    readonly timezoneName: string; readonly count: number; readonly createdCount: number;
    readonly recordedAt: string; readonly recordedByName: string }[];
  readonly nextOffset: number | null;
  readonly asOf: string;
}
