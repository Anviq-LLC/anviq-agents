import type { RunActivityRow } from "@anviq/contracts";
import type { ActivityListFilters } from "@anviq/core/activity-filters";
import {
  filterActivityRuns as filterRuns,
  runMatchesActivityFilters as matchesFilters,
} from "@anviq/core/activity-filters";
import { activityPreview } from "@anviq/i18n/activity";

export type { ActivityListFilters, ActivityStatusFilter } from "@anviq/core/activity-filters";
export {
  activityFiltersActive,
  clearActivityFilterField,
  emptyActivityFilters,
} from "@anviq/core/activity-filters";

export function runMatchesActivityFilters(run: RunActivityRow, filters: ActivityListFilters) {
  return matchesFilters(run, filters, activityPreview);
}

export function filterActivityRuns(runs: RunActivityRow[], filters: ActivityListFilters) {
  return filterRuns(runs, filters, activityPreview);
}
