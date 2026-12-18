import { app } from "electron";

/** The preload offers `pageApps` only to app windows started with this argument. */
export const PAGE_APPS_ARGUMENT = "--anviq-page-apps";

/** Installed page apps start from Anviq Agents' own installed files, so only a packaged Anviq Agents makes them. */
export function pageAppsSupported() {
  return app.isPackaged;
}
