import { HOSTED_COMPUTER_VALUE } from "@anviq/core";

const HOSTED_ACTION_ID = "hosted";
const DEVICE_ACTION_PREFIX = "device:";

export function computerMenuActionId(value: string): string {
  return value === HOSTED_COMPUTER_VALUE ? HOSTED_ACTION_ID : `${DEVICE_ACTION_PREFIX}${value}`;
}

export function parseComputerMenuActionId(actionId: string): string | null {
  if (actionId === HOSTED_ACTION_ID) return HOSTED_COMPUTER_VALUE;
  if (actionId.startsWith(DEVICE_ACTION_PREFIX)) {
    return actionId.slice(DEVICE_ACTION_PREFIX.length);
  }
  return null;
}
