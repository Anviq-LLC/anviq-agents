import { describe, expect, it } from "vitest";
import { encodeQrMatrix } from "./qr-matrix.js";

describe("encodeQrMatrix", () => {
  it("builds a version-1 (21x21) matrix with valid finder and timing patterns", () => {
    const qr = encodeQrMatrix("https://a.co");
    expect(qr.size).toBe(21);
    expect(qr.modules).toHaveLength(21 * 21);
    const at = (r: number, c: number) => qr.modules[r * qr.size + c];

    // Top-left 7x7 finder outer border and center 3x3 are dark, ring at dist=2 is light.
    expect(at(0, 0)).toBe(true);
    expect(at(3, 3)).toBe(true);
    expect(at(1, 1)).toBe(false);
    // Separator around top-left finder is light.
    expect(at(0, 7)).toBe(false);
    expect(at(7, 0)).toBe(false);
    // Timing pattern alternates along row 6 and col 6.
    expect(at(6, 8)).toBe(true);
    expect(at(6, 9)).toBe(false);
    expect(at(8, 6)).toBe(true);
    expect(at(9, 6)).toBe(false);
    // Fixed dark module at (4*V + 9, 8) = (13, 8).
    expect(at(13, 8)).toBe(true);
  });

  it("scales up versions cleanly for typical server pairing links and rejects huge payloads", () => {
    const link = "anviq://add-server?url=https%3A%2F%2Fapp.example.com%3A8443";
    const qr = encodeQrMatrix(link);
    expect(qr.size).toBeGreaterThanOrEqual(29);
    expect(qr.modules).toHaveLength(qr.size * qr.size);
    expect(encodeQrMatrix(link)).toEqual(qr);

    expect(() => encodeQrMatrix("a".repeat(300))).toThrow("QR payload exceeds supported length");
  });
});
