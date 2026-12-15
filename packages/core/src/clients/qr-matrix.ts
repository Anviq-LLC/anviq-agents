/**
 * Pure TypeScript QR Code (ISO/IEC 18004) matrix encoder for UTF-8 byte mode,
 * error correction level M, versions 1–10 (up to 213 bytes).
 * Zero external dependencies so web and tests can render server pairing codes offline.
 */

export interface QrMatrix {
  readonly size: number;
  /** Row-major boolean grid of length `size * size`; `true` is a dark module. */
  readonly modules: readonly boolean[];
}

interface VersionSpec {
  readonly version: number;
  readonly totalCodewords: number;
  readonly ecPerBlock: number;
  readonly blocks: readonly [count: number, dataCodewords: number][];
  readonly alignments: readonly number[];
}

// Level M capacity & block tables from ISO/IEC 18004 Table 9 & Annex E (Versions 1..10).
const VERSIONS: readonly VersionSpec[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 10, blocks: [[1, 16]], alignments: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 16, blocks: [[1, 28]], alignments: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 26, blocks: [[1, 44]], alignments: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 18, blocks: [[2, 32]], alignments: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 24, blocks: [[2, 43]], alignments: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 16, blocks: [[4, 27]], alignments: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 18, blocks: [[4, 31]], alignments: [6, 22, 38] },
  {
    version: 8,
    totalCodewords: 242,
    ecPerBlock: 22,
    blocks: [
      [2, 38],
      [2, 39],
    ],
    alignments: [6, 24, 42],
  },
  {
    version: 9,
    totalCodewords: 292,
    ecPerBlock: 22,
    blocks: [
      [3, 36],
      [2, 37],
    ],
    alignments: [6, 26, 46],
  },
  {
    version: 10,
    totalCodewords: 346,
    ecPerBlock: 26,
    blocks: [
      [4, 43],
      [1, 44],
    ],
    alignments: [6, 28, 50],
  },
];

// Version information bitstrings for versions 7..10 (ISO/IEC 18004 Annex D).
const VERSION_INFO: Readonly<Record<number, number>> = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
};

// Format information bitstrings for EC level M (00) across masks 0..7, pre-XORed with 0x5412.
const FORMAT_INFO_M: readonly number[] = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let value = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = value;
    GF_LOG[value] = i;
    value <<= 1;
    if (value & 0x100) value ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255]!;
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j += 1) {
      rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
    }
  }
  return rem;
}

function dataCapacity(spec: VersionSpec): number {
  let total = 0;
  for (const [count, words] of spec.blocks) total += count * words;
  return total;
}

function pickVersion(byteLength: number): VersionSpec {
  for (const spec of VERSIONS) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + byteLength * 8;
    if (neededBits <= dataCapacity(spec) * 8) return spec;
  }
  throw new Error("QR payload exceeds supported length");
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const capacity = dataCapacity(spec);
  const bits: number[] = [];
  const pushBits = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  // Byte mode indicator (0100) + character count + payload bytes.
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  // Terminator (up to 4 zero bits) and pad to byte boundary.
  const maxBits = capacity * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminator; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(capacity);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let byte = 0;
    for (let bit = 0; bit < 8; bit += 1) byte = (byte << 1) | bits[i * 8 + bit]!;
    data[i] = byte;
  }
  let padIndex = bits.length / 8;
  let toggle = true;
  while (padIndex < capacity) {
    data[padIndex++] = toggle ? 0xec : 0x11;
    toggle = !toggle;
  }

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const [count, words] of spec.blocks) {
    for (let i = 0; i < count; i += 1) {
      const slice = data.subarray(offset, offset + words);
      offset += words;
      dataBlocks.push(slice);
      ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
    }
  }

  const out = new Uint8Array(spec.totalCodewords);
  let pos = 0;
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) out[pos++] = block[i]!;
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) out[pos++] = block[i]!;
  }
  return out;
}

function maskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function penaltyScore(modules: boolean[], size: number): number {
  let penalty = 0;
  const at = (r: number, c: number) => modules[r * size + c]!;

  // Rule 1: runs of 5+ same-color modules in rows and columns.
  for (let r = 0; r < size; r += 1) {
    let runColor = at(r, 0);
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      if (at(r, c) === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = at(r, c);
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = at(0, c);
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      if (at(r, c) === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = at(r, c);
        runLen = 1;
      }
    }
  }

  // Rule 2: 2x2 blocks of same color.
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = at(r, c);
      if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) penalty += 3;
    }
  }

  // Rule 3: finder-like patterns in rows/cols (10111010000 or 00001011101).
  const checkPattern = (get: (i: number) => boolean) => {
    for (let i = 0; i <= size - 11; i += 1) {
      let bits = 0;
      for (let k = 0; k < 11; k += 1) bits = (bits << 1) | (get(i + k) ? 1 : 0);
      if (bits === 0b10111010000 || bits === 0b00001011101) penalty += 40;
    }
  };
  for (let r = 0; r < size; r += 1) checkPattern((c) => at(r, c));
  for (let c = 0; c < size; c += 1) checkPattern((r) => at(r, c));

  // Rule 4: dark/light balance.
  let dark = 0;
  for (const m of modules) if (m) dark += 1;
  const k = Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size));
  penalty += k * 10;

  return penalty;
}

/** Encodes a short UTF-8 string (such as a server pairing URL) into a scannable QR matrix. */
export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = pickVersion(bytes.length);
  const size = spec.version * 4 + 17;
  const codewords = buildCodewords(bytes, spec);

  const isFunction = new Array<boolean>(size * size).fill(false);
  const base = new Array<boolean>(size * size).fill(false);
  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    isFunction[r * size + c] = true;
    base[r * size + c] = dark;
  };

  // Finder patterns + separators.
  const placeFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setFunc(top + dr, left + dc, dist !== 2 && dist !== 4);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns.
  for (let i = 8; i < size - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns.
  for (const r of spec.alignments) {
    for (const c of spec.alignments) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          setFunc(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Reserve format info areas and dark module.
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Version info for versions >= 7.
  const versionBits = VERSION_INFO[spec.version];
  if (versionBits !== undefined) {
    for (let i = 0; i < 18; i += 1) {
      const bit = ((versionBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in upward/downward two-column zigzag.
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (isFunction[r * size + c]) continue;
        let dark = false;
        if (bitIndex < totalBits) {
          dark = ((codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex += 1;
        }
        base[r * size + c] = dark;
      }
    }
    upward = !upward;
  }

  const writeFormat = (grid: boolean[], mask: number) => {
    const bits = FORMAT_INFO_M[mask]!;
    const set = (r: number, c: number, bitIndexFromLsb: number) => {
      grid[r * size + c] = ((bits >>> bitIndexFromLsb) & 1) === 1;
    };
    // Around top-left finder.
    for (let i = 0; i <= 5; i += 1) set(8, i, 14 - i);
    set(8, 7, 8);
    set(8, 8, 7);
    set(7, 8, 6);
    for (let i = 0; i <= 5; i += 1) set(5 - i, 8, 5 - i);
    // Split along bottom-left and top-right finders.
    for (let i = 0; i <= 6; i += 1) set(size - 1 - i, 8, 14 - i);
    for (let i = 0; i <= 7; i += 1) set(8, size - 8 + i, 7 - i);
  };

  // Pick mask 0..7 with lowest penalty score.
  let bestModules: boolean[] = [];
  let bestPenalty = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = base.slice();
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (!isFunction[r * size + c] && maskBit(mask, r, c)) {
          candidate[r * size + c] = !candidate[r * size + c];
        }
      }
    }
    writeFormat(candidate, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestPenalty) {
      bestPenalty = score;
      bestModules = candidate;
    }
  }

  return { size, modules: bestModules };
}
