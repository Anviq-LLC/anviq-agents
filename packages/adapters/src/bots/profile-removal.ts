import type { AdapterContext, ComputerRef, SandboxProvider } from "@anviq/adapter-kit";
import { retry } from "@anviq/core";
import { removeComputerWorkspaceDirectories } from "../computers/computer-workspace.js";

const PROFILE_BUSY_ATTEMPTS = 3;
const PROFILE_BUSY_RETRY_MS = 1_000;

export function isBusyError(error: unknown) {
  return (
    error instanceof Error &&
    ((error as NodeJS.ErrnoException).code === "EBUSY" ||
      error.message.includes("Device or resource busy"))
  );
}

export async function removeProfileOnceClosed(
  sandbox: SandboxProvider,
  computer: ComputerRef,
  name: string,
  context: AdapterContext,
) {
  await retry(
    () =>
      removeComputerWorkspaceDirectories(sandbox, computer, ".browser-profiles", [name], context),
    {
      attempts: PROFILE_BUSY_ATTEMPTS,
      delayMs: PROFILE_BUSY_RETRY_MS,
      retryable: isBusyError,
      signal: context.signal,
    },
  );
}
