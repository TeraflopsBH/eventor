import type { EventSeriesConfiguration, EventSeriesChoice, EventSeriesCommand, EventSeriesReceipt,
  EventSeriesPreview, EventSeriesDetail, EventSeriesList } from '../../../packages/contracts/event-series.js';
type Request = <T>(path: string, options?: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; idempotent?: boolean; idempotencyKey?: string }) => Promise<T>;
export function createEventSeriesApi(request: Request) {
  const root = (organization: string) => '/organizations/' + encodeURIComponent(organization) + '/event-series';
  const path = (organization: string, series: string) => root(organization) + '/' + encodeURIComponent(series);
  return {
    listEventSeries: (organization: string, offset = 0) => request<{ data: EventSeriesList }>(root(organization) + '?offset=' + offset),
    getEventSeries: (organization: string, series: string) => request<{ data: EventSeriesDetail }>(path(organization, series)),
    previewEventSeries: (organization: string, series: string, configuration: EventSeriesConfiguration, choices: readonly EventSeriesChoice[]) =>
      request<{ data: EventSeriesPreview }>(path(organization, series) + '/preview', { method: 'POST', body: { configuration, choices } }),
    executeEventSeries: (organization: string, series: string, body: EventSeriesCommand, key: string) =>
      request<{ data: EventSeriesReceipt }>(path(organization, series) + '/commands', { method: 'POST', body, idempotent: true, idempotencyKey: key }),
  };
}
