import { describe, expect, it } from "vitest";
import { launchedPageAppId, launcherExecutable, pageAppArgument } from "./page-app-launch.js";

describe("launchedPageAppId", () => {
  it("reads the app a launcher started on Windows and Linux", () => {
    const argv = ["C:\\Anviq\\Anviq.exe", pageAppArgument("app_1-B")];
    expect(launchedPageAppId(argv, "win32")).toBe("app_1-B");
    expect(launchedPageAppId(argv, "linux")).toBe("app_1-B");
  });

  it("starts Anviq Agents itself on macOS and for an id that is not plain", () => {
    expect(launchedPageAppId(["Anviq Agents", "--page-app=app1"], "darwin")).toBeNull();
    expect(launchedPageAppId(["anviq", "--page-app=../app1"], "linux")).toBeNull();
    expect(launchedPageAppId(["anviq", "--page-app="], "linux")).toBeNull();
    expect(launchedPageAppId(["anviq"], "win32")).toBeNull();
  });
});

describe("launcherExecutable", () => {
  it("runs the AppImage when there is one, otherwise Anviq Agents' own executable", () => {
    expect(launcherExecutable({ APPIMAGE: "/home/a/Anviq.AppImage" }, "/tmp/.mount/anviq")).toBe(
      "/home/a/Anviq.AppImage",
    );
    expect(launcherExecutable({}, "/opt/anviq/anviq")).toBe("/opt/anviq/anviq");
  });
});
