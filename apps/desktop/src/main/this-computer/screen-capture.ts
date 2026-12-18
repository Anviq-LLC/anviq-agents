import type { AgentDesktopHostScreenOptions } from "@anviq/adapters/agent-desktop-host-screen";
import { desktopCapturer } from "electron";

/** A screenshot of the whole screen, or of the window with the given title, when the driver cannot. */
export const captureFallback: NonNullable<
  AgentDesktopHostScreenOptions["captureFallback"]
> = async (captureTarget) => {
  const sources = await desktopCapturer.getSources({
    types: captureTarget.fullScreen ? ["screen"] : ["window", "screen"],
    thumbnailSize: { width: 1_568, height: 1_568 },
  });
  const matched = captureTarget.fullScreen
    ? sources[0]
    : ((captureTarget.title
        ? sources.find(
            (source) =>
              source.id.startsWith("window:") &&
              source.name.toLowerCase() === captureTarget.title?.toLowerCase(),
          )
        : undefined) ?? sources.find((source) => source.id.startsWith("screen:")));
  if (!matched || matched.thumbnail.isEmpty()) return undefined;
  const { width, height } = matched.thumbnail.getSize();
  if (!width || !height) return undefined;
  return { png: matched.thumbnail.toPNG(), width, height };
};
