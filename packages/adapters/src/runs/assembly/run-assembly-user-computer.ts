import { bestEffort } from "@anviq/logging";
import type { UserDeviceGateway } from "../../computers/host/user-device-protocol.js";
import type { UserComputerState } from "../tools/run-tools-user-computer.js";
import { hasScreenControl, USER_COMPUTER_SHELL_TOOL } from "../tools/run-tools-user-computer.js";

type UserComputerOffer = {
  userComputer: UserComputerState;
  userComputerDeviceId?: string;
  userComputerFailure?: string;
  userComputerShell: boolean;
  userComputerScreen: boolean;
  userComputerConnected?: boolean;
};

/**
 * A chat reaches a computer only when the person chose one for it; a routine they approved for
 * their computer uses whichever of their paired computers is up.
 */
export async function resolveUserComputer({
  devices,
  ownerId,
  ownerComputerRoutine,
  selectedDeviceId,
  disabledBuiltinTools,
}: {
  devices: UserDeviceGateway | undefined;
  ownerId: string | undefined;
  ownerComputerRoutine: boolean;
  selectedDeviceId: string | null;
  disabledBuiltinTools: ReadonlySet<string>;
}): Promise<UserComputerOffer> {
  const offer: UserComputerOffer = {
    userComputer: undefined,
    userComputerShell: false,
    userComputerScreen: false,
  };
  const unavailable = !devices || disabledBuiltinTools.has(USER_COMPUTER_SHELL_TOOL);
  if (ownerComputerRoutine) {
    if (ownerId && devices && !unavailable) {
      // Offered by what is paired, never by what is connected now: a desktop connecting or
      // disconnecting would otherwise change the tools and system prompt, the provider's whole
      // cached prefix. Each call checks the connection again, and the turn says whether it is up.
      const computers = await bestEffort("list the user's paired computers", devices.list(ownerId));
      if (computers?.length) {
        offer.userComputerShell = computers.some((computer) => !computer.screenOnly);
        offer.userComputerScreen = computers.some((computer) =>
          hasScreenControl(computer.platform),
        );
        if (offer.userComputerShell || offer.userComputerScreen) {
          offer.userComputer = "paired";
          offer.userComputerConnected = computers.some((computer) => computer.connected);
        }
      } else if (computers) offer.userComputer = "unpaired";
    }
    return offer;
  }
  if (selectedDeviceId === null || !ownerId) return offer;
  if (!devices || unavailable) {
    offer.userComputerFailure =
      "The computer selected for this chat is unavailable. Switch back to Hosted computer.";
    return offer;
  }
  const device = await bestEffort(
    "check selected user computer",
    devices.connected(ownerId, selectedDeviceId),
  );
  if (device) {
    offer.userComputer = "paired";
    offer.userComputerConnected = true;
    offer.userComputerDeviceId = device.deviceId;
    offer.userComputerShell = !device.screenOnly;
    offer.userComputerScreen = hasScreenControl(device.platform);
    return offer;
  }
  const listed = (await bestEffort("list user devices", devices.list(ownerId))) ?? [];
  const known = listed.find((entry) => entry.deviceId === selectedDeviceId);
  offer.userComputerFailure = known
    ? `The computer selected for this chat (${known.name}) is offline. Open the Anviq Agents desktop app on it, or switch back to Hosted computer.`
    : "The computer selected for this chat is no longer connected to your account. Choose another computer or switch back to Hosted computer.";
  return offer;
}
