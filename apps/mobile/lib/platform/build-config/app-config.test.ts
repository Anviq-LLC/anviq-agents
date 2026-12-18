import type { ConfigContext, ExpoConfig } from "expo/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import appConfig from "../../../app.config";

beforeEach(() => {
  vi.stubEnv("EAS_BUILD_PROFILE", "production");
  vi.stubEnv("CONFIGURATION", undefined);
  vi.stubEnv("PLATFORM_NAME", undefined);
  vi.stubEnv("EXPO_PUBLIC_API_URL", "https://app.example.com");
  vi.stubEnv("ANVIQ_IOS_BUNDLE_ID", undefined);
  vi.stubEnv("ANVIQ_APPLE_TEAM_ID", undefined);
  vi.stubEnv("ANVIQ_EXPO_PROJECT_ID", undefined);
  vi.stubEnv("ANVIQ_EXPO_OWNER", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const config: ExpoConfig = {
  name: "Example",
  slug: "example",
  android: { package: "com.example.app", permissions: ["POST_NOTIFICATIONS"] },
  ios: { bundleIdentifier: "com.example.app" },
  extra: { example: true },
};

function context(config: ExpoConfig): ConfigContext {
  return { config, projectRoot: "/project", staticConfigPath: null, packageJsonPath: null };
}

const passkeys = {
  ios: { ...config.ios, associatedDomains: ["webcredentials:app.example.com"] },
  extra: { ...config.extra, passkeyRpIds: ["app.example.com"] },
};

describe("mobile app config", () => {
  it("loads the Firebase file path while preserving the existing config", () => {
    vi.stubEnv("GOOGLE_SERVICES_JSON", "/build/google-services.json");

    expect(appConfig(context(config))).toEqual({
      ...config,
      ...passkeys,
      android: { ...config.android, googleServicesFile: "/build/google-services.json" },
    });
    expect(config.android).not.toHaveProperty("googleServicesFile");
  });

  it("leaves the config unchanged when no variable applies", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
    vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);
    const existing = {
      ...config,
      android: { ...config.android, googleServicesFile: "./custom-google-services.json" },
    };

    expect(appConfig(context(existing))).toBe(existing);
    const resolved = appConfig(context(config));
    expect(resolved.ios).toEqual(config.ios);
    expect(resolved.extra).toEqual(config.extra);
    expect(resolved.android).toEqual(config.android);
  });

  it("adds Android config when none exists", () => {
    vi.stubEnv("GOOGLE_SERVICES_JSON", "/build/google-services.json");
    const { android: _android, ...withoutAndroid } = config;

    expect(appConfig(context(withoutAndroid))).toEqual({
      ...withoutAndroid,
      ...passkeys,
      android: { googleServicesFile: "/build/google-services.json" },
    });
  });

  it("associates the default server's domain for passkeys and keeps other domains", () => {
    vi.stubEnv("EXPO_PUBLIC_API_URL", "https://App.Example.com:8443/api");
    const existing = { ...config, ios: { ...config.ios, associatedDomains: ["applinks:x.test"] } };

    expect(appConfig(context(existing))).toEqual({
      ...config,
      ios: {
        ...config.ios,
        associatedDomains: ["applinks:x.test", "webcredentials:app.example.com"],
      },
      extra: { ...config.extra, passkeyRpIds: ["app.example.com"] },
    });
  });

  it("asks a development build to fetch the association itself in developer mode", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("ANVIQ_PASSKEY_DEVELOPER_MODE", "1");

    expect(appConfig(context(config))).toEqual({
      ...config,
      ios: { ...config.ios, associatedDomains: ["webcredentials:app.example.com?mode=developer"] },
      extra: { ...config.extra, passkeyRpIds: ["app.example.com"] },
    });
  });

  it.each([
    "http://app.example.com",
    "https://localhost:3100",
    "https://192.168.1.20",
    "https://[::1]",
    "not a url",
  ])("skips passkey domains for %s", (url) => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("EXPO_PUBLIC_API_URL", url);
    vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);

    const resolved = appConfig(context(config));
    expect(resolved.ios).toEqual(config.ios);
    expect(resolved.extra).toEqual(config.extra);
    expect(resolved.android).toEqual(config.android);
  });

  it("allows cleartext traffic for an http server without passkey domains", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("EXPO_PUBLIC_API_URL", "http://app.example.com");
    vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);

    expect(appConfig(context(config))).toEqual({
      ...config,
      plugins: [...(config.plugins ?? []), "./plugins/with-lan-cleartext"],
    });
  });

  it("moves iOS bundle ID, team ID, share app group, and EAS extensions, and detaches upstream Expo defaults when no project ID is given", () => {
    vi.stubEnv("ANVIQ_IOS_BUNDLE_ID", "com.example.anviq");
    vi.stubEnv("ANVIQ_APPLE_TEAM_ID", "TEAM123456");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      ios: { bundleIdentifier: "com.anviq.app", supportsTablet: true },
      plugins: [
        "expo-router",
        [
          "expo-sharing",
          {
            ios: { enabled: true, appGroupId: "group.com.anviq.app" },
            android: { enabled: true },
          },
        ],
      ],
      extra: {
        ...config.extra,
        eas: {
          projectId: "upstream-project",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "AnviqWidgets",
                    bundleIdentifier: "com.anviq.app.widgets",
                  },
                  {
                    targetName: "expo-sharing-extension",
                    bundleIdentifier: "com.anviq.app.expo-sharing-extension",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.com.anviq.app"],
                    },
                  },
                  {
                    targetName: "OtherExt",
                    bundleIdentifier: "org.other.ext",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.org.other"],
                    },
                  },
                ],
              },
            },
          },
        },
      },
      updates: { url: "https://u.expo.dev/upstream-project", fallbackToCacheTimeout: 0 },
    };

    const actual = appConfig(context(upstream));
    expect(actual).toEqual({
      name: upstream.name,
      slug: upstream.slug,
      android: upstream.android,
      ios: {
        bundleIdentifier: "com.example.anviq",
        supportsTablet: true,
        appleTeamId: "TEAM123456",
        associatedDomains: ["webcredentials:app.example.com"],
      },
      plugins: [
        "expo-router",
        [
          "expo-sharing",
          {
            ios: { enabled: true, appGroupId: "group.com.example.anviq" },
            android: { enabled: true },
          },
        ],
      ],
      extra: {
        ...passkeys.extra,
        iosAppGroup: "group.com.example.anviq",
        eas: {
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "AnviqWidgets",
                    bundleIdentifier: "com.example.anviq.widgets",
                  },
                  {
                    targetName: "expo-sharing-extension",
                    bundleIdentifier: "com.example.anviq.expo-sharing-extension",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.com.example.anviq"],
                    },
                  },
                  {
                    targetName: "OtherExt",
                    bundleIdentifier: "org.other.ext",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.org.other"],
                    },
                  },
                ],
              },
            },
          },
        },
      },
      updates: { enabled: false, fallbackToCacheTimeout: 0 },
    });
    expect(actual).not.toHaveProperty("owner");
    expect(upstream.ios?.bundleIdentifier).toBe("com.anviq.app");
  });

  it("points push tokens and OTA updates at a self-built app's own Expo project", () => {
    vi.stubEnv("ANVIQ_EXPO_PROJECT_ID", "own-project");
    vi.stubEnv("ANVIQ_EXPO_OWNER", "own-owner");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      extra: { ...config.extra, eas: { projectId: "upstream-project", build: { keep: true } } },
      updates: { url: "https://u.expo.dev/upstream-project", fallbackToCacheTimeout: 0 },
    };

    expect(appConfig(context(upstream))).toEqual({
      ...upstream,
      ...passkeys,
      owner: "own-owner",
      extra: {
        ...passkeys.extra,
        eas: { projectId: "own-project", build: { keep: true } },
      },
      updates: { url: "https://u.expo.dev/own-project", fallbackToCacheTimeout: 0 },
    });
  });

  it("drops upstream owner when ANVIQ_EXPO_PROJECT_ID is set without ANVIQ_EXPO_OWNER", () => {
    vi.stubEnv("ANVIQ_EXPO_PROJECT_ID", "own-project");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      extra: { ...config.extra, eas: { projectId: "upstream-project" } },
      updates: { url: "https://u.expo.dev/upstream-project" },
    };

    const actual = appConfig(context(upstream));
    expect(actual).toEqual({
      name: upstream.name,
      slug: upstream.slug,
      android: upstream.android,
      ...passkeys,
      extra: {
        ...passkeys.extra,
        eas: { projectId: "own-project" },
      },
      updates: { url: "https://u.expo.dev/own-project" },
    });
    expect(actual).not.toHaveProperty("owner");
  });

  it("combines self-signed iOS bundle and Expo project overrides without clobbering EAS config", () => {
    vi.stubEnv("ANVIQ_IOS_BUNDLE_ID", "com.example.anviq");
    vi.stubEnv("ANVIQ_EXPO_PROJECT_ID", "own-project");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      ios: { bundleIdentifier: "com.anviq.app" },
      extra: {
        ...config.extra,
        eas: {
          projectId: "upstream-project",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "AgentNotifications",
                    bundleIdentifier: "com.anviq.app.notifications",
                  },
                ],
              },
            },
          },
        },
      },
      updates: { url: "https://u.expo.dev/upstream-project" },
    };

    const actual = appConfig(context(upstream));
    expect(actual).toEqual({
      name: upstream.name,
      slug: upstream.slug,
      android: upstream.android,
      ios: {
        bundleIdentifier: "com.example.anviq",
        associatedDomains: ["webcredentials:app.example.com"],
      },
      extra: {
        ...passkeys.extra,
        iosAppGroup: "group.com.example.anviq",
        eas: {
          projectId: "own-project",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "AgentNotifications",
                    bundleIdentifier: "com.example.anviq.notifications",
                  },
                ],
              },
            },
          },
        },
      },
      updates: { url: "https://u.expo.dev/own-project" },
    });
    expect(actual).not.toHaveProperty("owner");
  });

  it("rejects malformed bundle IDs, team IDs, and Expo project IDs", () => {
    vi.stubEnv("ANVIQ_IOS_BUNDLE_ID", "not a bundle id");
    expect(() => appConfig(context(config))).toThrow(
      "ANVIQ_IOS_BUNDLE_ID must be a reverse-DNS bundle identifier.",
    );

    vi.stubEnv("ANVIQ_IOS_BUNDLE_ID", undefined);
    vi.stubEnv("ANVIQ_APPLE_TEAM_ID", "Team (ABC123)");
    expect(() => appConfig(context(config))).toThrow(
      "ANVIQ_APPLE_TEAM_ID must be a 10-character Apple Developer Team ID.",
    );

    vi.stubEnv("ANVIQ_APPLE_TEAM_ID", undefined);
    vi.stubEnv("ANVIQ_EXPO_PROJECT_ID", "https://u.expo.dev/abc");
    expect(() => appConfig(context(config))).toThrow(
      "ANVIQ_EXPO_PROJECT_ID must be an Expo project ID.",
    );
  });

  describe("physical-device API URL guard", () => {
    it.each([
      {
        label: "EAS production environment",
        env: { EAS_BUILD_PROFILE: "production" },
      },
      {
        label: "EAS preview environment",
        env: { EAS_BUILD_PROFILE: "preview" },
      },
      {
        label: "EAS android-apk environment",
        env: { EAS_BUILD_PROFILE: "android-apk" },
      },
      {
        label: "EAS diagnostic environment",
        env: { EAS_BUILD_PROFILE: "diagnostic" },
      },
      {
        label: "Xcode iOS device Release build",
        env: { EAS_BUILD_PROFILE: undefined, CONFIGURATION: "Release", PLATFORM_NAME: "iphoneos" },
      },
    ])("requires a reachable https:// API URL for $label", ({ label, env }) => {
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);

      vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
      expect(() => appConfig(context(config))).toThrow(label);

      vi.stubEnv("EXPO_PUBLIC_API_URL", "http://127.0.0.1:3100");
      expect(() => appConfig(context(config))).toThrow("must use HTTPS");

      vi.stubEnv("EXPO_PUBLIC_API_URL", "https:app.example.com");
      expect(() => appConfig(context(config))).toThrow("must be a valid https:// URL.");

      vi.stubEnv("EXPO_PUBLIC_API_URL", "https://localhost:3100");
      expect(() => appConfig(context(config))).toThrow("localhost or a loopback address");

      vi.stubEnv("EXPO_PUBLIC_API_URL", "https://app.example.com");
      expect(() => appConfig(context(config))).not.toThrow();
    });

    it.each([
      "https://localhost",
      "https://localhost:3100",
      "https://localhost.",
      "https://api.localhost:3100",
      "https://127.0.0.1:3100",
      "https://127.0.0.2",
      "https://[::1]:3100",
      "https://[::ffff:127.0.0.1]",
      "https://0.0.0.0:3100",
      "https://[::]:3100",
      "https://[::ffff:0.0.0.0]",
    ])("rejects loopback API URL %s for device builds", (url) => {
      vi.stubEnv("EXPO_PUBLIC_API_URL", url);
      expect(() => appConfig(context(config))).toThrow("localhost or a loopback address");
    });

    it.each([
      "https:app.example.com",
      "https:/app.example.com",
      "https:///app.example.com",
      "https:\\\\app.example.com",
      " https://app.example.com ",
    ])("rejects non-explicit HTTPS URL spelling %s", (url) => {
      vi.stubEnv("EXPO_PUBLIC_API_URL", url);
      expect(() => appConfig(context(config))).toThrow("must be a valid https:// URL.");
    });

    it("allows Release iOS Simulator and Debug builds without a remote HTTPS API URL", () => {
      vi.stubEnv("EAS_BUILD_PROFILE", undefined);
      vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);

      // Unsigned iOS Simulator CI builds Release with no API URL.
      vi.stubEnv("CONFIGURATION", "Release");
      vi.stubEnv("PLATFORM_NAME", "iphonesimulator");
      vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
      expect(appConfig(context(config))).toBe(config);

      // Local Release simulator benchmarks target a loopback HTTP API.
      vi.stubEnv("EXPO_PUBLIC_API_URL", "http://127.0.0.1:3120");
      expect(appConfig(context(config))).toEqual({
        ...config,
        plugins: [...(config.plugins ?? []), "./plugins/with-lan-cleartext"],
      });

      // Debug builds on physical devices remain open for local development.
      vi.stubEnv("CONFIGURATION", "Debug");
      vi.stubEnv("PLATFORM_NAME", "iphoneos");
      vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
      expect(appConfig(context(config))).toBe(config);
    });
  });
});
