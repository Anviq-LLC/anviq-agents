# Choosing the computer per conversation

Each private bot conversation has a **Run on** picker when the signed-in bot owner has at least one paired computer.

## Behavior

- **Default:** `Hosted computer` (`Thread.computerDeviceId = null`). The bot uses its hosted computer and cannot pick the user's paired machines on its own.
- **Selecting a computer:** Choosing a connected paired device saves its id on the conversation thread (`threads.setComputer`). Only the bot owner can change it, and only to an active (non-revoked) device on their account.
- **No silent fallback:** When a conversation targets a paired computer that is offline or has been removed, the run fails before starting a turn with a clear message instead of silently falling back to the hosted computer.
- **Pinned scope:** User-computer tools are offered only in private runs started by the bot owner on a thread with a selected device, and requests are pinned to that device id.
- **Surfaces:** Available in the composer on web/desktop (`ComposerComputerPicker`) and mobile (`ComputerChip`, backed by the native menu). Hidden when the user has no paired devices unless a previously chosen device needs to be reset.
