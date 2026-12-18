import type { ModelCatalogEntry, ModelCredential } from "@anviq/contracts";
import type { ConnectedModelChoice } from "@anviq/core";
import { connectedModelChoices } from "@anviq/core";
import { localizeModelEntry } from "@anviq/i18n/model-provider";

export { modelOptionKey, parseModelOptionKey } from "@anviq/core";

/** The models the connected credentials can run, as one list for a picker. */
export function connectedModelOptions(
  credentials: ModelCredential[],
  catalog: ModelCatalogEntry[],
): ConnectedModelChoice[] {
  return connectedModelChoices(credentials, catalog.map(localizeModelEntry));
}
