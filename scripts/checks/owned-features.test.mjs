// Features that exist only in Anviq Agents. An upstream sync can drop them without a conflict when
// upstream moves or rewrites the files around them, so each one names the files and identifiers it
// cannot work without. A PR that adds a feature of ours adds its entry here.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const FEATURES = {
  "company memory": {
    "packages/db/src/company-memory.ts": ["readCompanyMemory", "decideMemoryProposal"],
    "packages/adapters/src/memory/memory-context.prompt.ts": ["companyMemory"],
  },
  "organization key custody": {
    "packages/db/src/org-keys.ts": ["setOrganizationKey"],
    "packages/adapters/src/org-key-provider.ts": ["OrgKeyProvider"],
    "apps/api/src/cli/content-encryption.ts": ["org-key"],
  },
  "marketplace plugin toggle": {
    "apps/api/src/routes/account.ts": ["hidePluginMarketplace"],
    "apps/web/src/pages/plugins/use-catalog-browse.ts": ["hideMarketplace"],
  },
  "linked notes memory editor": {
    "packages/contracts/src/memory/memory-links.ts": ["buildMemoryGraph", "linkWikilinks"],
    "apps/api/src/routes/memory-notes.ts": ["noteHistory", "importNotes"],
    "apps/web/src/pages/memory/MemoryNotePanel.tsx": ["MemoryNotePanel"],
  },
  "linked bots": {
    "packages/db/src/linked-bots.ts": ["linkBotIntoSpace", "resolveGroupBotIds"],
    "packages/db/src/linked-bot-lifecycle.ts": ["unlinkBotsInOrganization"],
  },
  "live voice calls": {
    "packages/adapters/src/voice/live-session.ts": ["createLiveSession"],
    "packages/adapters/src/providers/voice/xai/xai-live.ts": ["openXaiLiveVoice"],
    "packages/adapters/src/providers/voice/openai/openai-live.ts": ["openOpenAiLiveVoice"],
    "apps/api/src/calls/live-voice.ts": ["createLiveVoiceGateway"],
    "apps/web/src/lib/calls/live-call.ts": ["openLiveCall"],
  },
  "device speech fallback": {
    "apps/web/src/lib/calls/tts.ts": ["fallbackDeviceVoice"],
  },
  "demo scenarios": {
    "packages/adapters/src/runtime/demo/demo-scenario.ts": ["loadScenario"],
    "packages/adapters/src/runtime/demo/demo-replies-runtime.ts": ["DemoRepliesRuntime"],
    "apps/api/src/cli/seed-demo-scenario.ts": ["loadScenario"],
    "infra/preview/start.sh": ["DEMO_SCENARIO"],
  },
  "mobile server link": {
    "packages/contracts/src/clients/server-link.ts": [
      "buildMobileServerLink",
      "parseMobileServerLink",
    ],
    "apps/web/src/components/settings/MobileServerLinkSettings.tsx": ["MobileServerLinkSettings"],
    "apps/mobile/app/(link)/add-server.tsx": ["AddServerScreen"],
  },
  "choose computer per chat": {
    "packages/core/src/composer/composer-computer.ts": ["buildChatComputerState"],
    "apps/api/src/threads/thread-computer.ts": ["setThreadComputer"],
    "apps/web/src/pages/shell/composer/composer-computer-picker.tsx": ["ComposerComputerPicker"],
    "apps/mobile/components/composer/composer-computer-chip.tsx": ["ComputerChip"],
  },
  "desktop server-only setup": {
    "apps/desktop/src/main/setup/setup-config.ts": ["resolveStartupTarget"],
    "apps/desktop/src/setup-renderer/setup.html": [
      "Connect to a server you or your team already run.",
    ],
    "apps/web/src/components/settings/DesktopServerSettings.tsx": ["DesktopServerSettings"],
  },
  "desktop computer permissions": {
    "packages/contracts/src/clients/desktop.ts": [
      "DEFAULT_DEVICE_PERMISSIONS",
      "applyDevicePermissionPatch",
    ],
    "packages/adapters/src/computers/host/host-computer-runner.ts": ["DevicePermissionError"],
    "apps/desktop/src/main/devices/user-device.ts": ["setPermissions", "setAllowedFolder"],
    "apps/web/src/components/computers/ComputerDeviceSettings.tsx": [
      "this-computer-control-toggle",
      "this-computer-pick-folder",
    ],
  },
  "windows physical screen input": {
    "packages/adapters/src/computers/screens/win32-input.ts": [
      "createWin32PhysicalInput",
      "encodeUnicodeTextInputs",
    ],
    "packages/adapters/src/computers/screens/agent-desktop-host-screen.ts": [
      "captureFallback",
      "physicalInput",
    ],
  },
};

for (const [feature, files] of Object.entries(FEATURES)) {
  test(`${feature} is still in the tree`, () => {
    for (const [file, identifiers] of Object.entries(files)) {
      const full = path.join(root, file);
      assert.ok(
        existsSync(full),
        `${file} is missing; ${feature} is ours, see docs/upstream-sync.md`,
      );
      const text = readFileSync(full, "utf8");
      for (const identifier of identifiers)
        assert.ok(text.includes(identifier), `${file} no longer has ${identifier}`);
    }
  });
}
