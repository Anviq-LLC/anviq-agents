import type { Me } from "@anviq/contracts";
import type { Dispatch, SetStateAction } from "react";
import { HostComputerPrompt } from "./host-computer-prompt";
import { TimezonePrompt, withSavedTimezone } from "./timezone-prompt";

/** The prompts that act on the signed-in account once it has loaded. */
export function ShellPrompts({
  userId,
  me,
  setMe,
}: {
  userId: string | undefined;
  me: Me | null | undefined;
  setMe: Dispatch<SetStateAction<Me | null | undefined>>;
}) {
  return (
    <>
      {me !== undefined ? (
        <HostComputerPrompt initialMe={me ?? undefined} onMeUpdated={setMe} />
      ) : null}
      {userId && me ? (
        <TimezonePrompt
          key={userId}
          userId={userId}
          timezone={me.timezone}
          onSaved={(saved, adopted) => setMe((prev) => withSavedTimezone(prev, saved, adopted))}
        />
      ) : null}
    </>
  );
}
