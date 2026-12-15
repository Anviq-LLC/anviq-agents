import { describe, expect, it } from "vitest";
import {
  buildMobileServerLink,
  parseMobileServerLink,
  validateServerOrigin,
} from "./server-link.js";

describe("validateServerOrigin", () => {
  it("accepts public https origins and private/loopback http origins", () => {
    expect(validateServerOrigin("https://app.example.com", { strict: true })).toEqual({
      ok: true,
      origin: "https://app.example.com",
    });
    expect(validateServerOrigin("https://app.example.com:8443/", { strict: true })).toEqual({
      ok: true,
      origin: "https://app.example.com:8443",
    });
    expect(validateServerOrigin("http://127.0.0.1:5173", { strict: true })).toEqual({
      ok: true,
      origin: "http://127.0.0.1:5173",
    });
    expect(validateServerOrigin("http://192.168.1.20:5173", { strict: true })).toEqual({
      ok: true,
      origin: "http://192.168.1.20:5173",
    });
    expect(validateServerOrigin("http://home.local:5173", { strict: true })).toEqual({
      ok: true,
      origin: "http://home.local:5173",
    });
  });

  it("rejects plain http on public hosts and cloud metadata hosts", () => {
    expect(validateServerOrigin("http://app.example.com", { strict: true })).toEqual({
      ok: false,
      reason: "insecure_public_http",
    });
    expect(validateServerOrigin("http://169.254.169.254", { strict: true })).toEqual({
      ok: false,
      reason: "insecure_public_http",
    });
  });

  it("rejects credentials, paths, queries, and non-http protocols in strict mode", () => {
    expect(validateServerOrigin("https://user:pass@app.example.com", { strict: true })).toEqual({
      ok: false,
      reason: "credentials",
    });
    expect(validateServerOrigin("https://app.example.com/api?token=abc", { strict: true })).toEqual(
      {
        ok: false,
        reason: "invalid",
      },
    );
    expect(validateServerOrigin("javascript:alert(1)", { strict: true })).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(validateServerOrigin("ftp://app.example.com", { strict: true })).toEqual({
      ok: false,
      reason: "protocol",
    });
  });
});

describe("buildMobileServerLink and parseMobileServerLink", () => {
  it("round-trips a canonical server origin with no tokens or extra parameters", () => {
    const link = buildMobileServerLink("https://app.example.com/");
    expect(link).toBe("anviq://add-server?url=https%3A%2F%2Fapp.example.com");
    expect(parseMobileServerLink(link!)).toEqual({
      ok: true,
      origin: "https://app.example.com",
    });
    expect(parseMobileServerLink("/add-server?url=https%3A%2F%2Fapp.example.com")).toEqual({
      ok: true,
      origin: "https://app.example.com",
    });
  });

  it("returns null when building a link for a public http origin or credentialed URL", () => {
    expect(buildMobileServerLink("http://app.example.com")).toBeNull();
    expect(buildMobileServerLink("https://user:secret@app.example.com")).toBeNull();
    expect(buildMobileServerLink("https://app.example.com?token=secret")).toBeNull();
  });

  it("rejects malformed links, extra query params, fragments, and public http targets", () => {
    expect(parseMobileServerLink("")).toEqual({ ok: false, reason: "malformed" });
    expect(parseMobileServerLink("not-a-link")).toEqual({ ok: false, reason: "malformed" });
    expect(parseMobileServerLink("https://app.example.com")).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(parseMobileServerLink("anviq://other?url=https%3A%2F%2Fapp.example.com")).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(parseMobileServerLink("anviq://add-server")).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(
      parseMobileServerLink("anviq://add-server?url=https%3A%2F%2Fapp.example.com&token=secret"),
    ).toEqual({ ok: false, reason: "malformed" });
    expect(
      parseMobileServerLink("anviq://add-server?url=https%3A%2F%2Fapp.example.com#frag"),
    ).toEqual({ ok: false, reason: "malformed" });
    expect(parseMobileServerLink("anviq://add-server?url=http%3A%2F%2Fapp.example.com")).toEqual({
      ok: false,
      reason: "insecure_public_http",
    });
    expect(
      parseMobileServerLink("anviq://add-server?url=https%3A%2F%2Fuser%3Apass%40app.example.com"),
    ).toEqual({ ok: false, reason: "credentials" });
  });
});
