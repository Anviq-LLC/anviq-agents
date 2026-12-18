import type { ModelCatalogEntry } from "@anviq/contracts";
import { organizationModelProviders, providerDisplayName } from "@anviq/contracts";
import { popularModelProvidersFirst } from "@anviq/core";
import { i18n } from "@lingui/core";

export function localizeModelEntry<
  T extends Pick<ModelCatalogEntry, "provider" | "subscriptionName" | "subscriptionNameId">,
>(entry: T): T {
  return entry.subscriptionName
    ? {
        ...entry,
        subscriptionName: /* lingui-extract-ignore */ i18n._({
          id: entry.subscriptionNameId ?? entry.subscriptionName,
          message: entry.subscriptionName,
        }),
      }
    : entry;
}

/** The providers an organization admin can add a shared model for, popular ones first. */
export function organizationProviderChoices(catalog: readonly ModelCatalogEntry[]) {
  return organizationModelProviders(
    popularModelProvidersFirst(
      [
        ...new Map(
          catalog.filter((entry) => entry.auth !== "cli").map((entry) => [entry.provider, entry]),
        ).values(),
      ].map((entry) => ({
        id: entry.provider,
        name: providerDisplayName(localizeModelEntry(entry)),
      })),
      (entry) => entry.id,
      (entry) => entry.name,
    ),
  );
}

export function modelApiKeyAdvice(): string {
  return i18n._({
    id: "Use a dedicated API key and set a spending limit with your provider if available.",
    message: "Use a dedicated API key and set a spending limit with your provider if available.",
  });
}

export function cliSelfHostSetupAdvice(): string {
  return i18n._({
    id: "Self-hosting setup: install the CLI on the computer running Anviq Agents, run this command to sign in, then select Verify.",
    message:
      "Self-hosting setup: install the CLI on the computer running Anviq Agents, run this command to sign in, then select Verify.",
  });
}
