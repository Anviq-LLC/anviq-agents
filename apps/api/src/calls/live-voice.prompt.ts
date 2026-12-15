import { sliceWellFormed } from "@anviq/core";

/** Spoken system prompt for a live call. The provider's own tools stay available. */
export const LIVE_CALL_INSTRUCTION =
  "You are on a live voice call. Reply in one to three short spoken sentences, in the caller's language. No markdown, lists, or links. Answer from what you know when you can. When a tool you have can look up current information, use it. When the caller wants to hang up, or the conversation is finished, say one short goodbye and then call end_call.";

const PERSONA_MAX = 8_000;

export function liveCallInstructions(botInstructions: string): string {
  const persona = sliceWellFormed(botInstructions.trim(), PERSONA_MAX);
  return persona ? `${LIVE_CALL_INSTRUCTION}\n\n${persona}` : LIVE_CALL_INSTRUCTION;
}
