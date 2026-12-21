// Copied from Cryppit's Where's My Swap (MIT, github.com/cryppit/wheres-my-swap), src/core/zcash-address.ts, with its types removed.
// Zcash address classification, with no dependencies: which kind of address a refund would go to, and which of the
// Zcash connector's two refund paths can pay it.
//
// - Transparent t1/t3 (and testnet tm/t2): Base58Check, verified with our own SHA-256.
// - TEX (ZIP-320): Bech32m, a 20-byte P2PKH hash.
// - Unified addresses (ZIP-316): Bech32m without the 90-character limit, then F4Jumble⁻¹ (BLAKE2b, personalised
//   "UA_F4Jumble_H"/"UA_F4Jumble_G"), then typecode-length-value items: 0x00 P2PKH, 0x01 P2SH, 0x02 Sapling,
//   0x03 Orchard, ending in the HRP padded to 16 bytes. Tested against the zcash-test-vectors.
// - Sapling zs1 (Bech32) and Sprout zc (Base58Check).
//
// What the deployed connector (Near-One/btc-bridge v0.9.7-rc.3, zcash_utils + network.rs) can pay:
// - a transparent refund (`execute_refund` with no Orchard bundle) needs a scriptPubKey: a t-address, a TEX address
//   or a unified address with a P2PKH/P2SH receiver;
// - a shielded refund (`execute_refund` with an Orchard bundle) needs a unified address with an Orchard receiver;
// - a Sapling or Sprout address, or a unified address with neither, cannot be refunded at all: the contract's address
//   parser has no Sapling/Sprout conversion, and it reads only transparent and Orchard receivers.

// ---------- BLAKE2b (RFC 7693), BigInt words: inputs here are a few hundred bytes ----------

const MASK64 = (1n << 64n) - 1n;
const IV = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

const rotr64 = (x        , n        )         => ((x >> n) | (x << (64n - n))) & MASK64;
const le64 = (b            , at        )         => {
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[at + i] ?? 0);
  return v;
};

function compress(h          , block            , t        , last         )       {
  const m = Array.from({ length: 16 }, (_, i) => le64(block, i * 8));
  const v = [...h, ...IV];
  v[12] = (v[12]          ) ^ (t & MASK64);
  v[13] = (v[13]          ) ^ (t >> 64n);
  if (last) v[14] = (v[14]          ) ^ MASK64;
  const g = (a        , b        , c        , d        , x        , y        )       => {
    v[a] = ((v[a]          ) + (v[b]          ) + x) & MASK64;
    v[d] = rotr64((v[d]          ) ^ (v[a]          ), 32n);
    v[c] = ((v[c]          ) + (v[d]          )) & MASK64;
    v[b] = rotr64((v[b]          ) ^ (v[c]          ), 24n);
    v[a] = ((v[a]          ) + (v[b]          ) + y) & MASK64;
    v[d] = rotr64((v[d]          ) ^ (v[a]          ), 16n);
    v[c] = ((v[c]          ) + (v[d]          )) & MASK64;
    v[b] = rotr64((v[b]          ) ^ (v[c]          ), 63n);
  };
  for (let r = 0; r < 12; r++) {
    const s = SIGMA[r % 10]            ;
    const mm = (i        )         => m[s[i]          ]          ;
    g(0, 4, 8, 12, mm(0), mm(1));
    g(1, 5, 9, 13, mm(2), mm(3));
    g(2, 6, 10, 14, mm(4), mm(5));
    g(3, 7, 11, 15, mm(6), mm(7));
    g(0, 5, 10, 15, mm(8), mm(9));
    g(1, 6, 11, 12, mm(10), mm(11));
    g(2, 7, 8, 13, mm(12), mm(13));
    g(3, 4, 9, 14, mm(14), mm(15));
  }
  for (let i = 0; i < 8; i++) h[i] = (h[i]          ) ^ (v[i]          ) ^ (v[i + 8]          );
}

/** Unkeyed BLAKE2b with an `outLen`-byte digest (1–64) and an optional 16-byte personalization. */
export function blake2b(msg            , outLen        , personal             )             {
  if (outLen < 1 || outLen > 64) throw new Error("BLAKE2b output length must be 1 to 64 bytes");
  const h = [...IV];
  h[0] = (h[0]          ) ^ BigInt(0x01010000 ^ outLen);
  if (personal) {
    const p = new Uint8Array(16);
    p.set(personal.subarray(0, 16));
    h[6] = (h[6]          ) ^ le64(p, 0);
    h[7] = (h[7]          ) ^ le64(p, 8);
  }
  const blocks = Math.max(1, Math.ceil(msg.length / 128));
  for (let i = 0; i < blocks; i++) {
    const block = new Uint8Array(128);
    block.set(msg.subarray(i * 128, i * 128 + 128));
    const last = i === blocks - 1;
    compress(h, block, BigInt(last ? msg.length : (i + 1) * 128), last);
  }
  const out = new Uint8Array(64);
  h.forEach((w, i) => {
    for (let j = 0; j < 8; j++) out[i * 8 + j] = Number((w >> BigInt(8 * j)) & 0xffn);
  });
  return out.slice(0, outLen);
}

// ---------- SHA-256 (FIPS 180-4), for Base58Check ----------

const K256 = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256(msg            )             {
  const len = msg.length;
  const padded = new Uint8Array(Math.ceil((len + 9) / 64) * 64);
  padded.set(msg);
  padded[len] = 0x80;
  const bitLen = BigInt(len) * 8n;
  for (let i = 0; i < 8; i++) padded[padded.length - 1 - i] = Number((bitLen >> BigInt(8 * i)) & 0xffn);
  const h = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x        , n        )         => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = ((padded[off + 4 * i] ?? 0) << 24) | ((padded[off + 4 * i + 1] ?? 0) << 16) | ((padded[off + 4 * i + 2] ?? 0) << 8) | (padded[off + 4 * i + 3] ?? 0);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15] ?? 0;
      const b = w[i - 2] ?? 0;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = [h[0] ?? 0, h[1] ?? 0, h[2] ?? 0, h[3] ?? 0, h[4] ?? 0, h[5] ?? 0, h[6] ?? 0, h[7] ?? 0];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + (K256[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      [hh, g, f, e, d, c, b, a] = [g, f, e, (d + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
    }
    [a, b, c, d, e, f, g, hh].forEach((x, i) => {
      h[i] = ((h[i] ?? 0) + x) >>> 0;
    });
  }
  const out = new Uint8Array(32);
  h.forEach((x, i) => {
    out[4 * i] = x >>> 24;
    out[4 * i + 1] = (x >>> 16) & 0xff;
    out[4 * i + 2] = (x >>> 8) & 0xff;
    out[4 * i + 3] = x & 0xff;
  });
  return out;
}

// ---------- F4Jumble (ZIP-316) ----------

const xor = (a            , b            )             => a.map((x, i) => x ^ (b[i] ?? 0));
const PERSONAL_H = new TextEncoder().encode("UA_F4Jumble_H");
const PERSONAL_G = new TextEncoder().encode("UA_F4Jumble_G");

function f4H(i        , u            , lenL        )             {
  return blake2b(u, lenL, Uint8Array.from([...PERSONAL_H, i, 0, 0]));
}
function f4G(i        , u            , lenR        )             {
  const out = new Uint8Array(lenR);
  for (let j = 0; j * 64 < lenR; j++) {
    const block = blake2b(u, 64, Uint8Array.from([...PERSONAL_G, i, j & 0xff, j >> 8]));
    out.set(block.subarray(0, Math.min(64, lenR - j * 64)), j * 64);
  }
  return out;
}
// ZIP-316 (and librustzcash's VALID_LENGTH) take 38..4194368 bytes; 38 fits a transparent-only Revision 2 `tu` address.
const f4Split = (m            )         => {
  if (m.length < 38 || m.length > 4_194_368) throw new Error("F4Jumble input must be 38 to 4194368 bytes");
  return Math.min(64, Math.floor(m.length / 2));
};

export function f4jumble(m            )             {
  const lenL = f4Split(m);
  const lenR = m.length - lenL;
  const a = m.subarray(0, lenL);
  const b = m.subarray(lenL);
  const x = xor(b, f4G(0, a, lenR));
  const y = xor(a, f4H(0, x, lenL));
  const d = xor(x, f4G(1, y, lenR));
  const c = xor(y, f4H(1, d, lenL));
  return Uint8Array.from([...c, ...d]);
}

export function f4jumbleInv(m            )             {
  const lenL = f4Split(m);
  const lenR = m.length - lenL;
  const c = m.subarray(0, lenL);
  const d = m.subarray(lenL);
  const y = xor(c, f4H(1, d, lenL));
  const x = xor(d, f4G(1, y, lenR));
  const a = xor(y, f4H(0, x, lenL));
  const b = xor(x, f4G(0, a, lenR));
  return Uint8Array.from([...a, ...b]);
}

// ---------- Bech32 / Bech32m (BIP-173 / BIP-350), no length limit (ZIP-316) ----------

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32_CONST = 1;
const BECH32M_CONST = 0x2bc830a3;

function polymod(values          )         {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i] ?? 0;
  }
  return chk >>> 0;
}

export function bech32Decode(s        )                                                                                        {
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return { error: "mixed case" };
  const str = s.toLowerCase();
  const sep = str.lastIndexOf("1");
  if (sep < 1 || sep + 7 > str.length) return { error: "not Bech32" };
  const hrp = str.slice(0, sep);
  const words           = [];
  for (const ch of str.slice(sep + 1)) {
    const w = CHARSET.indexOf(ch);
    if (w === -1) return { error: "not Bech32" };
    words.push(w);
  }
  const expand = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  const check = polymod([...expand, ...words]);
  const variant = check === BECH32M_CONST ? "bech32m" : check === BECH32_CONST ? "bech32" : null;
  if (!variant) return { error: "bad checksum" };
  const data = words.slice(0, -6);
  const out           = [];
  let acc = 0;
  let bits = 0;
  for (const w of data) {
    acc = ((acc << 5) | w) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  if (bits >= 5 || (acc & ((1 << bits) - 1)) !== 0) return { error: "bad padding" };
  return { hrp, bytes: Uint8Array.from(out), variant };
}

// ---------- Base58Check ----------

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58CheckEncode(payload            )         {
  const raw = Uint8Array.from([...payload, ...sha256(sha256(payload)).subarray(0, 4)]);
  let n = 0n;
  for (const b of raw) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) {
    out = `${B58[Number(n % 58n)] ?? ""}${out}`;
    n /= 58n;
  }
  for (const b of raw) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

/**
 * The t1 address of a TEX address's key hash (ZIP-320: Bech32m, HRP "tex", the 20-byte P2PKH hash): Zcash pays a TEX
 * recipient at that t1 address, so its payout shows there. Null for anything that is not a mainnet TEX address.
 */
export function texToTransparent(address        )                {
  const d = bech32Decode(address);
  if ("error" in d || d.hrp !== "tex" || d.variant !== "bech32m" || d.bytes.length !== 20) return null;
  return base58CheckEncode(Uint8Array.from([0x1c, 0xb8, ...d.bytes]));
}

function base58CheckDecode(s        )                    {
  let n = 0n;
  for (const ch of s) {
    const d = B58.indexOf(ch);
    if (d === -1) return null;
    n = n * 58n + BigInt(d);
  }
  const body           = [];
  while (n > 0n) {
    body.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const ch of s) {
    if (ch !== "1") break;
    body.unshift(0);
  }
  if (body.length < 5) return null;
  const raw = Uint8Array.from(body);
  const payload = raw.subarray(0, -4);
  const sum = sha256(sha256(payload));
  return raw.subarray(-4).every((b, i) => b === sum[i]) ? payload : null;
}

// ---------- Unified addresses ----------

// Revision 0 `u`; Revision 2 `zu` (shielded receivers only) and `tu` (transparent allowed), ZIP 316.
const UA_HRP                                                                          = {
  u: { network: "main", prefix: "u" },
  utest: { network: "test", prefix: "u" },
  zu: { network: "main", prefix: "zu" },
  zutest: { network: "test", prefix: "zu" },
  tu: { network: "main", prefix: "tu" },
  tutest: { network: "test", prefix: "tu" },
};
// 0x04: the post-quantum receiver (ZIP 273/333, 1-byte scheme + 32-byte commitment); 0xE0/0xE1: the Revision 2
// Address Expiry Height (u32) and Time (u64), little-endian.
const RECEIVER_LEN                         = { 0: 20, 1: 20, 2: 43, 3: 43, 4: 33, 0xe0: 4, 0xe1: 8 };
const isMetadata = (t        )          => t >= 0xc0 && t <= 0xfc;
const isMustUnderstand = (t        )          => t >= 0xe0 && t <= 0xfc;

function compactSize(b            , at        )                                         {
  const first = b[at];
  if (first === undefined) return null;
  if (first < 0xfd) return { value: first, next: at + 1 };
  const width = first === 0xfd ? 2 : first === 0xfe ? 4 : 8;
  if (at + 1 + width > b.length) return null;
  let v = 0;
  for (let i = width - 1; i >= 0; i--) v = v * 256 + (b[at + 1 + i] ?? 0);
  return { value: v, next: at + 1 + width };
}

/** ZIP-316 decoding: Bech32m, F4Jumble⁻¹, the HRP padding check, then the typecode-length-value items. */
export function decodeUnifiedAddress(s        )                                            {
  const d = bech32Decode(s);
  if ("error" in d) return { error: d.error === "bad checksum" ? "bad Bech32m checksum" : d.error };
  const hrp = UA_HRP[d.hrp];
  if (!hrp) return { error: `not a unified address (HRP ${d.hrp})` };
  const { network, prefix } = hrp;
  if (d.variant !== "bech32m") return { error: "a unified address uses Bech32m" };
  if (d.bytes.length < 38) return { error: "too short for a unified address" };
  const raw = f4jumbleInv(d.bytes);
  const pad = new Uint8Array(16);
  pad.set(new TextEncoder().encode(d.hrp));
  const tail = raw.subarray(raw.length - 16);
  if (!tail.every((b, i) => b === pad[i])) return { error: "bad unified address padding" };
  const body = raw.subarray(0, raw.length - 16);
  const items                = [];
  for (let at = 0; at < body.length; ) {
    const t = compactSize(body, at);
    const l = t && compactSize(body, t.next);
    if (!t || !l || l.next + l.value > body.length) return { error: "truncated unified address item" };
    const last = items[items.length - 1];
    if (last && last.typecode >= t.value) return { error: "unified address items out of order" };
    const want = RECEIVER_LEN[t.value];
    if (want !== undefined && want !== l.value) return { error: `wrong length for typecode ${t.value}` };
    items.push({ typecode: t.value, data: body.slice(l.next, l.next + l.value) });
    at = l.next + l.value;
  }
  const codes = items.map((i) => i.typecode);
  const has = (t        )          => codes.includes(t);
  const get = (t        )                         => items.find((i) => i.typecode === t)?.data;
  const revision        = prefix === "u" ? 0 : 2;
  if (has(0) && has(1)) return { error: "a unified address cannot hold both P2PKH and P2SH" };
  if (revision === 0 && !items.some((i) => i.typecode !== 0 && i.typecode !== 1)) return { error: "a unified address needs a non-transparent item" };
  if (revision === 2 && !items.some((i) => !isMetadata(i.typecode))) return { error: "a unified address needs at least one receiver" };
  if (prefix === "zu" && (has(0) || has(1) || has(4))) return { error: "a zu address cannot hold transparent receivers" };
  if (has(4) && (has(0) || has(1) || has(2))) return { error: "a post-quantum receiver can only be combined with Orchard (ZIP 273)" };
  const out                        = {
    network,
    revision,
    items,
    unknownMustUnderstand: codes.filter((t) => isMustUnderstand(t) && RECEIVER_LEN[t] === undefined),
  };
  const eh = get(0xe0);
  if (eh) out.expiryHeight = new DataView(eh.buffer, eh.byteOffset, 4).getUint32(0, true);
  const et = get(0xe1);
  if (et) out.expiryTime = Number(new DataView(et.buffer, et.byteOffset, 8).getBigUint64(0, true));
  return out;
}

// ---------- Classification ----------

const T_PREFIX                                                                                  = {
  "1cb8": { kind: "p2pkh", network: "main" },
  "1cbd": { kind: "p2sh", network: "main" },
  "1d25": { kind: "p2pkh", network: "test" },
  "1cba": { kind: "p2sh", network: "test" },
  "169a": { kind: "sprout", network: "main" },
  "16b6": { kind: "sprout", network: "test" },
};
const NONE = { p2pkh: false, p2sh: false, sapling: false, orchard: false, unknown: []             };
const NO_REFUND = { transparent: false, shielded: false };

export function classifyZcashAddress(raw        )                   {
  const address = raw.trim();
  const base = { address, receivers: { ...NONE, unknown: []             } };
  const lower = address.toLowerCase();

  const unifiedHrp = /^(u|zu|tu)(test)?1/.exec(lower);
  if (unifiedHrp) {
    const ua = decodeUnifiedAddress(address);
    if ("error" in ua) return { ...base, kind: "unified", network: unifiedHrp[2] ? "test" : "main", valid: false, refund: NO_REFUND, error: ua.error };
    const has = (t        )          => ua.items.some((i) => i.typecode === t);
    const receivers = {
      p2pkh: has(0),
      p2sh: has(1),
      sapling: has(2),
      orchard: has(3),
      pq: has(4),
      unknown: ua.items.map((i) => i.typecode).filter((t) => t > 4 && RECEIVER_LEN[t] === undefined),
    };
    // The connector (Near-One/btc-bridge network.rs, v0.9.12, zcash_address 0.15.0-pre.1) parses Revision 2 addresses
    // and pays only their P2PKH/P2SH or Orchard receiver; a post-quantum receiver needs a v7 transaction it doesn't build.
    const info                   = {
      address,
      kind: "unified",
      network: ua.network,
      valid: true,
      receivers,
      refund: { transparent: receivers.p2pkh || receivers.p2sh, shielded: receivers.orchard },
      revision: ua.revision,
      unknownMustUnderstand: ua.unknownMustUnderstand,
    };
    if (ua.expiryHeight !== undefined) info.expiryHeight = ua.expiryHeight;
    if (ua.expiryTime !== undefined) info.expiryTime = ua.expiryTime;
    return info;
  }

  if (lower.startsWith("zs1") || lower.startsWith("ztestsapling1") || lower.startsWith("tex1") || lower.startsWith("textest1")) {
    const d = bech32Decode(address);
    const isTex = lower.startsWith("tex");
    const network = lower.startsWith("zs1") || lower.startsWith("tex1") ? "main" : "test";
    const valid = !("error" in d) && d.bytes.length === (isTex ? 20 : 43) && d.variant === (isTex ? "bech32m" : "bech32");
    if (isTex) return { ...base, kind: "tex", network, valid, receivers: { ...NONE, unknown: [], p2pkh: valid }, refund: { transparent: valid, shielded: false } };
    return { ...base, kind: "sapling", network, valid, receivers: { ...NONE, unknown: [], sapling: valid }, refund: NO_REFUND };
  }

  if (/^(t1|t3|tm|t2|zc|zt)/.test(address)) {
    const payload = base58CheckDecode(address);
    const prefix = payload ? [...payload.subarray(0, 2)].map((b) => b.toString(16).padStart(2, "0")).join("") : null;
    const t = prefix ? T_PREFIX[prefix] : undefined;
    const guess                   = address.startsWith("t3") || address.startsWith("t2") ? "p2sh" : address.startsWith("z") ? "sprout" : "p2pkh";
    if (!payload || !t || (t.kind !== "sprout" && payload.length !== 22)) {
      return { ...base, kind: guess, network: address.startsWith("t1") || address.startsWith("t3") || address.startsWith("zc") ? "main" : "test", valid: false, refund: NO_REFUND, error: "bad Base58Check checksum or length" };
    }
    const transparent = t.kind !== "sprout";
    return { ...base, kind: t.kind, network: t.network, valid: true, receivers: { ...NONE, unknown: [], p2pkh: t.kind === "p2pkh", p2sh: t.kind === "p2sh" }, refund: { transparent, shielded: false } };
  }

  return { ...base, kind: "unknown", network: null, valid: false, refund: NO_REFUND, error: "not a Zcash address" };
}

/** A short plain-English name for the address and its receivers. */
export function describeZcashAddress(a                  )         {
  if (!a.valid) return a.kind === "unknown" ? "not a Zcash address" : `an invalid ${a.kind === "unified" ? "unified" : a.kind} address (${a.error ?? "checksum"})`;
  switch (a.kind) {
    case "p2pkh":
      return "a transparent address";
    case "p2sh":
      return "a transparent address (starts with t3)";
    case "tex":
      return "a TEX address (it only takes transparent funds)";
    case "sapling":
      return "a shielded Sapling address";
    case "sprout":
      return "an old shielded Sprout address";
    case "unknown":
      return "not a Zcash address";
    case "unified": {
      const r = a.receivers;
      const names = [r.orchard && "Orchard", r.sapling && "Sapling", r.p2pkh && "transparent", r.p2sh && "transparent P2SH", r.pq && "post-quantum"].filter((x)              => typeof x === "string");
      return `a unified address (${names.join(" + ") || "no known"} receiver${names.length === 1 ? "" : "s"})`;
    }
  }
}

/** Can a sender pay this address, from a transparent-only wallet or from a shielded balance, and what to do next. */
export function zcashSendAdvice(a                  )                  {
  const no = (why        )             => ({ can: "no", why });
  if (!a.valid) {
    const why = a.kind === "unknown" ? "No. This is not a Zcash address." : "No. A character in this address is wrong, so nothing should be sent to it.";
    return { next: `Don't send: ${a.kind === "unknown" ? "this is not a Zcash address" : "a character in this address is wrong (it fails its built-in typo check)"}. Copy it again from the source.`, transparent: no(why), shielded: no(why) };
  }
  if (a.network === "test") {
    const why = "It is a test-network address; real ZEC sent to it is lost.";
    return { next: "This is a test-network address. Don't send real ZEC to it.", transparent: no(why), shielded: no(why) };
  }
  const publicly = "Yes, but the amount and this address become public on the chain.";
  switch (a.kind) {
    case "p2pkh":
    case "p2sh":
      return {
        next: "This is a regular transparent address. Any Zcash wallet can send to it.",
        transparent: { can: "yes", why: "Yes." },
        shielded: { can: "yes", why: publicly },
      };
    case "tex":
      return {
        next: "This is a TEX address, so send from a transparent balance.",
        transparent: { can: "if-supported", why: "Yes, if your wallet accepts TEX addresses; it sends from transparent funds. If it rejects the address, ask the recipient for a regular transparent address (starts with t1)." },
        shielded: no("No. A TEX address must only be paid from transparent funds; move the ZEC to a transparent address first."),
      };
    case "sapling":
      return {
        next: "This is a Sapling address. Since NU8 (December 2026) it can only be paid from Sapling funds, so ask the recipient for a unified address.",
        transparent: no("No. A transparent-only wallet can't pay a shielded address; ask the recipient for a transparent address (starts with t1)."),
        shielded: { can: "if-supported", why: SAPLING_ONLY_WHY },
      };
    case "sprout":
      return {
        next: "Don't send: this is an old Sprout address, and Zcash stopped accepting new funds into Sprout in 2020.",
        transparent: no("No: Sprout no longer accepts new funds."),
        shielded: no("No: Sprout no longer accepts new funds."),
      };
    case "unified":
      return revision2Advice(a, unifiedAdvice(a));
    case "unknown":
      return { next: "Don't send: this is not a Zcash address.", transparent: no("This is not a Zcash address."), shielded: no("This is not a Zcash address.") };
  }
}

const PQ_WHY = "Yes, if your wallet supports post-quantum receivers (added in NU8); it pays the post-quantum part, and the amount becomes public.";
// ZIP 219: since NU8 (Mainnet block 3,685,000, 17 Dec 2026) new Sapling notes can only be funded from Sapling notes.
const SAPLING_ONLY_WHY =
  "Only from Sapling funds. Since NU8 (December 2026), a Sapling address can't be paid from Orchard or transparent funds, which is what most wallets hold now. If your wallet refuses, ask the recipient for a unified address with an Orchard part.";

function unifiedAdvice(a                  )                  {
  const no = (why        )             => ({ can: "no", why });
  const r = a.receivers;
  const starts = a.address.toLowerCase().slice(0, a.address.indexOf("1"));
  if (a.unknownMustUnderstand && a.unknownMustUnderstand.length > 0) {
    // ZIP 316: a Sender that doesn't understand a MUST-understand item must not pay the address. It is still valid.
    const unread = "Only if your wallet accepts this address: it carries a part this check can't read, and a wallet that can't read it must not pay it.";
    return {
      next: "This is a valid unified address, but it carries a part this check can't read. Send only if your wallet accepts it.",
      transparent: r.p2pkh || r.p2sh ? { can: "if-supported", why: unread } : no("No. It has no transparent part; ask the recipient for a transparent address (starts with t1)."),
      shielded: r.orchard || r.sapling ? { can: "if-supported", why: unread } : no("No. It has no shielded part you can pay."),
    };
  }
  // ZIP 316: a wallet pays the most preferred receiver it supports (Orchard, then Sapling, then transparent). Without an
  // Orchard receiver, a shielded wallet must use the Sapling one, which since NU8 only Sapling funds can pay (ZIP 219).
  const saplingFirst = r.sapling && !r.orchard;
  const shielded             = r.orchard
    ? { can: "yes", why: "Yes: it pays the Orchard part." }
    : saplingFirst
      ? { can: "if-supported", why: SAPLING_ONLY_WHY }
      : { can: "yes", why: "Yes, but the amount and this address become public on the chain." };
  if (r.p2pkh || r.p2sh) {
    const saplingNote = saplingFirst ? " A wallet that also supports Sapling must pay the Sapling part instead, which since NU8 only Sapling funds can do." : "";
    return {
      next: saplingFirst
        ? "This unified address has Sapling and transparent parts but no Orchard part. A transparent-only wallet pays the transparent part; a shielded wallet can only pay it from Sapling funds since NU8."
        : "This unified address has a transparent part, so a transparent wallet that reads unified addresses can pay it.",
      transparent: { can: "if-supported", why: `Yes, if your wallet reads unified addresses (starting ${starts}1): it pays the transparent part. If it doesn't, ask the recipient for their transparent address (starts with t1).${saplingNote}` },
      shielded,
    };
  }
  if (r.pq && !r.orchard) {
    return {
      next: "This unified address only has a post-quantum part, so send from a wallet that supports post-quantum receivers (NU8).",
      transparent: { can: "if-supported", why: PQ_WHY },
      shielded: { can: "if-supported", why: PQ_WHY },
    };
  }
  if (r.orchard && !r.sapling) {
    // Orchard only: a shielded wallet that predates Orchard (NU5, 2022) knows Sapling alone and cannot pay it.
    return {
      next: "This unified address only has an Orchard part, so send from a wallet that supports Orchard.",
      transparent: r.pq ? { can: "if-supported", why: PQ_WHY } : no("No. It has no transparent part; ask the recipient for a transparent address (starts with t1), or send from a wallet that supports Orchard."),
      shielded: { can: "if-supported", why: "Yes, if your wallet supports Orchard (added in 2022). An older wallet that only knows Sapling can't pay it, and since NU8 a Sapling part could only be paid from Sapling funds anyway: update the wallet, or ask the recipient for an address with a transparent part." },
    };
  }
  return {
    next: saplingFirst
      ? "This unified address has only a Sapling part. Since NU8 (December 2026) it can only be paid from Sapling funds, so ask the recipient for a new unified address."
      : "This unified address has no transparent part, so only a shielded wallet can pay it.",
    transparent: no("No. A transparent-only wallet can't pay it; ask the recipient for a transparent address (starts with t1), or send from a shielded wallet."),
    shielded,
  };
}

/** A Revision 2 address (zu/tu) needs a wallet that reads it, and may carry an expiry the sender must respect. */
function revision2Advice(a                  , advice                 )                  {
  if (a.revision !== 2) return advice;
  const needsR2 = (s            )             =>
    s.can === "yes" ? { can: "if-supported", why: `${s.why} Your wallet must read the newer unified addresses (starting zu or tu).` } : s;
  let next = advice.next;
  if (a.expiryHeight !== undefined) next += ` It expires at block ${a.expiryHeight}: don't send if the payment could confirm after that block.`;
  if (a.expiryTime !== undefined) {
    const when = new Date(a.expiryTime * 1000).toISOString().slice(0, 16).replace("T", " ");
    next += ` It expires on ${when} UTC: don't send after that.`;
  }
  return { next, transparent: needsR2(advice.transparent), shielded: needsR2(advice.shielded) };
}
