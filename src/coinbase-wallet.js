// Coinbase Smart Wallet: how to recognise one, and whether the same wallet can be created on another chain.
// Pure: no network. check.js does the reads.
//
// A Coinbase Smart Wallet is a small ERC-1967 proxy (Solady's LibClone) that a factory creates with CREATE2. Its
// address depends only on the factory, the implementation the factory deploys, and the salt keccak256(abi.encode(owners,
// nonce)): the owners it started with and a number the app picked. Nothing about the chain goes in, so the same
// factory, given the same owners and nonce, creates the same wallet at the same address on every chain it is deployed
// on, and anyone may ask it to: the wallet belongs to those owners whoever pays.
//
// Factory, implementation and init-code hash: read with implementation() and initCodeHash() on Base, 24 Dec 2026.
// The factories hold the same bytecode on every chain they are on (checked the same day).
import { keccak256 } from "./addresses.js";

export const CSW_PROXY_CODE = "0x363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc545af43d6000803e6038573d6000fd5b3d6000f3";
export const ERC1967_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

export const CSW_FACTORIES = [
  { version: "1", factory: "0x0ba5ed0c6aa8c49038f819e587e2633c4a9f428a", implementation: "0x000100abaad02f1cfc8bbe32bd5a564817339e72", initCodeHash: "0x5153041b4b8e36c84ca233b2fb610f85b8831b5e56a365618f507f8784fe034e" },
  { version: "1.1", factory: "0xba5ed110efdba3d005bfc882d75358acbbb85842", implementation: "0x00000110dcdedc9581cb5ecb8467282f2926534d", initCodeHash: "0xa53d9968113cdf38ec78edc985b30bcb1a274ddaa221624c1d15604f70b0761a" },
];
const IMPLEMENTATIONS = new Set(CSW_FACTORIES.map((f) => f.implementation));

export const CSW_SELECTOR = {
  nextOwnerIndex: "0xd948fd2e",
  ownerAtIndex: "0x8ea69029",
  createAccount: "0x3ffba36f", // createAccount(bytes[] owners, uint256 nonce)
};

/** The wallet's code is the Coinbase Smart Wallet proxy (the same proxy other Solady wallets use too). */
export const isCswProxy = (code) => typeof code === "string" && code.toLowerCase() === CSW_PROXY_CODE;

/** The ERC-1967 implementation slot names one of Coinbase's wallet implementations. */
export function cswImplementation(slotWord) {
  if (typeof slotWord !== "string" || !/^0x[0-9a-f]{64}$/i.test(slotWord)) return null;
  const impl = "0x" + slotWord.slice(26).toLowerCase();
  return IMPLEMENTATIONS.has(impl) ? impl : null;
}

const hexToBytes = (h) => Uint8Array.from((h.replace(/^0x/, "").match(/../g) ?? []).map((b) => parseInt(b, 16)));
const bytesToHex = (b) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const word = (n) => BigInt(n).toString(16).padStart(64, "0");

/** abi.encode(bytes[] owners, uint256 nonce), without the 0x. Each owner is hex without 0x. */
export function encodeOwnersNonce(owners, nonce) {
  let offsets = "", tails = "", off = owners.length * 32;
  for (const o of owners) {
    const t = word(o.length / 2) + o.padEnd(Math.ceil(o.length / 64) * 64, "0");
    offsets += word(off); tails += t; off += t.length / 2;
  }
  return word(64) + word(nonce) + word(owners.length) + offsets + tails;
}

/** The address `factory` creates for these owners and this nonce (CREATE2 over LibClone's ERC-1967 init code). */
export function predictCsw(f, owners, nonce) {
  const salt = keccak256(hexToBytes(encodeOwnersNonce(owners, nonce)));
  const pre = new Uint8Array(85);
  pre[0] = 0xff; pre.set(hexToBytes(f.factory), 1); pre.set(salt, 21); pre.set(hexToBytes(f.initCodeHash), 53);
  return "0x" + bytesToHex(keccak256(pre)).slice(26);
}

/** The bytes an ownerAtIndex(i) answer holds (hex without 0x), or "" for a removed owner. Null if malformed. */
export function decodeOwner(ret) {
  if (typeof ret !== "string" || ret.length < 130) return null;
  const len = Number(BigInt("0x" + ret.slice(66, 130)));
  if (len !== 0 && len !== 32 && len !== 64) return null; // an address (abi-encoded) or a passkey's x and y
  return ret.slice(130, 130 + len * 2).toLowerCase();
}

const NONCES = 16;

/**
 * Find the owners and nonce this wallet was created with, from its owners today: the first k owners for some k (owners
 * added later come after), a nonce below 16, and either factory. Null when none gives this address, for example
 * because an original owner was removed.
 */
export function findOrigin(address, owners) {
  const a = address.toLowerCase();
  for (let k = owners.length; k >= 1; k--) {
    const first = owners.slice(0, k);
    if (first.some((o) => !o)) continue;
    for (const f of CSW_FACTORIES) for (let n = 0; n < NONCES; n++) {
      if (predictCsw(f, first, n) === a) return { factory: f.factory, version: f.version, owners: first, nonce: n };
    }
  }
  return null;
}
