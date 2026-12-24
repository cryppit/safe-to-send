// Real addresses, replayed from RPC answers recorded on 26 Oct 2026 (scripts/record.mjs). No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check } from "../src/check.js";
import { replaying } from "../src/rpc.js";
import { buildShards, shardOf } from "../src/archive.js";

const AGW = "0xd8b17dbd34391993ee11b501e6275bbc715e2529";
const load = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)));
// A one-wallet archive, so the tests do not depend on the full scan.
const archive = buildShards([AGW]);
const loadShard = async (key) => archive[key] ?? new Uint8Array(0);

async function replay(name) {
  const fx = load(name);
  return check(fx.address, fx.target, { clients: (c) => replaying(fx.store[c.id] ?? {}), loadShard });
}

test("an Abstract Global Wallet, sending on BNB Chain: stop, lost for good", async () => {
  const r = await replay("agw-on-bnb");
  assert.equal(r.verdict.level, "stop");
  assert.equal(r.verdict.kind, "abstract-wallet");
  assert.equal(r.facts.abstractWallet, true);
  assert.equal(r.facts.abstractSource, "archive");
  assert.equal(r.facts.chains[56].code, "0x");
  assert.notEqual(r.facts.chains[2741].code, "0x");
});

test("the same wallet, sending on ZKsync Era: don't send, but its owner can most likely recover it", async () => {
  const r = await replay("agw-on-zksync");
  assert.equal(r.verdict.level, "caution");
  assert.equal(r.verdict.recovery, "owner");
});

test("an Abstract Global Wallet missing from the archive is still caught live, through Abstract's AGW registry", async () => {
  const fx = load("agw-on-bnb");
  const r = await check(fx.address, fx.target, { clients: (c) => replaying(fx.store[c.id] ?? {}), loadShard: async () => new Uint8Array(0) });
  assert.equal(r.verdict.kind, "abstract-wallet");
  assert.equal(r.facts.abstractSource, "registry");
});

test("an EIP-7702 account, sending on Base: safe, it is still a key wallet", async () => {
  const r = await replay("eip7702-on-base");
  assert.equal(r.verdict.level, "safe");
  assert.equal(r.verdict.kind, "eip7702");
});

test("a key wallet used for years (Binance's hot wallet), sending on BNB Chain: safe", async () => {
  const r = await replay("key-wallet-on-bnb");
  assert.equal(r.verdict.level, "safe");
  assert.equal(r.verdict.kind, "key-wallet");
});

test("vitalik.eth, with EIP-7702 delegations on Ethereum, OP, BNB Chain and Base: safe, not mistaken for a contract", async () => {
  const r = await replay("vitalik-7702-on-bnb");
  assert.equal(r.verdict.level, "safe");
  assert.equal(r.verdict.kind, "eip7702");
  assert.match(r.facts.chains[56].code, /^0xef0100/);
});

test("a 3-of-5 Safe created on Ethereum only, sending on BNB Chain: stop, with the redeploy risk", async () => {
  const r = await replay("safe-eth-only-on-bnb");
  assert.equal(r.verdict.level, "stop");
  assert.equal(r.verdict.kind, "safe-elsewhere");
  assert.equal(r.facts.chains[1].safe.threshold, 3);
  assert.equal(r.facts.chains[1].safe.signers.length, 5);
});

test("the USDC contract itself on Ethereum: stop, it is the token's own contract", async () => {
  const r = await replay("usdc-contract-on-ethereum");
  assert.equal(r.verdict.level, "stop");
  assert.equal(r.verdict.kind, "token-contract");
  assert.equal(r.facts.chains[1].token.symbol, "USDC");
});

test("an address never used anywhere: can't tell, send a small test first", async () => {
  const r = await replay("unused-on-bnb");
  assert.equal(r.verdict.level, "unknown");
  assert.equal(r.verdict.kind, "unused");
});

test("a malformed address is refused before any RPC call", async () => {
  const r = await check("0x1234", 56, { clients: () => { throw new Error("no RPC expected"); }, loadShard });
  assert.equal(r.error, "bad-address");
});

test("an unknown chain is refused", async () => {
  const r = await check(AGW, 12345, { clients: () => { throw new Error("no RPC expected"); }, loadShard });
  assert.equal(r.error, "bad-chain");
});

test("a Safe's owners are read, not just counted", async () => {
  const word = (hex) => hex.padStart(64, "0");
  const a = "aa".repeat(20), b = "bb".repeat(20);
  const client = () => async (method, params) => {
    if (method === "eth_getCode") return "0x6080";
    if (method === "eth_getTransactionCount") return "0x1";
    if (params[0].data === "0xe75235b8") return "0x" + word("2");
    if (params[0].data === "0xa0e67e2b") return "0x" + word("20") + word("2") + word(a) + word(b);
    return "0x";
  };
  const r = await check("0x" + "11".repeat(20), 1, { clients: client, chains: [{ id: 1, name: "Ethereum" }] });
  assert.deepEqual(r.facts.chains[1].safe, { threshold: 2, owners: 2, signers: ["0x" + a, "0x" + b] });
});

// Chains that have shut down (Blast, Lisk, Polygon zkEVM) are never read; a counting fake RPC shows what is asked.
const counting = () => {
  const asked = [];
  const clients = (c) => async (method) => { asked.push(c.id); return method === "eth_getCode" ? "0x" : "0x0"; };
  return { asked, clients };
};

test("a retired chain as the destination: stop, with no network calls", async () => {
  const { asked, clients } = counting();
  const r = await check("0x00000000000000000000000000000000000000aa", 81457, { clients });
  assert.equal(r.verdict.level, "stop");
  assert.equal(r.verdict.kind, "chain-retired");
  assert.deepEqual(asked, []);
});

test("a check on a live chain never asks a retired one, and lists none of them as unread", async () => {
  const { asked, clients } = counting();
  const r = await check("0x00000000000000000000000000000000000000aa", 8453, { clients });
  for (const id of [81457, 1135, 1101]) {
    assert.ok(!asked.includes(id), `asked retired chain ${id}`);
    assert.ok(!(id in r.facts.chains));
  }
  assert.deepEqual(r.verdict.unread, []);
});

test("if the destination chain does not answer, it is read once more before giving up", async () => {
  let baseCalls = 0;
  const clients = (c) => async (method) => {
    if (c.id === 8453 && ++baseCalls <= 2) throw new Error("rate limited"); // the first code + nonce pair fails
    return method === "eth_getCode" ? "0x" : "0x5";
  };
  const r = await check("0x00000000000000000000000000000000000000aa", 8453, { clients });
  assert.equal(r.facts.chains[8453].code, "0x");
  assert.equal(r.facts.chains[8453].nonce, 5);
  assert.notEqual(r.verdict.kind, "unreadable");
});

// Coinbase Smart Wallets on Base, recorded on 24 Dec 2026 (scripts/record.mjs).
test("a Coinbase Smart Wallet on Base, sending on BNB Chain: caution, BNB's factory creates this same wallet", async () => {
  const r = await replay("csw-base-on-bnb");
  assert.equal(r.verdict.level, "caution");
  assert.equal(r.verdict.kind, "csw-elsewhere");
  assert.equal(r.verdict.recovery, "owner");
  assert.equal(r.facts.chains[8453].csw.implementation, "0x000100abaad02f1cfc8bbe32bd5a564817339e72");
  assert.deepEqual(r.facts.csw, { home: 8453, recreate: "same-address", origin: { version: "1", nonce: 0, owners: 1, ownersNow: 1 } });
});

test("the same wallet, sending on Base: safe, it is deployed there", async () => {
  const r = await replay("csw-base-on-base");
  assert.equal(r.verdict.level, "safe");
  assert.equal(r.verdict.kind, "csw-here");
  assert.equal(r.facts.csw, undefined);
});

test("the same wallet, sending on Sei, which has no Coinbase wallet factory: stop", async () => {
  const r = await replay("csw-base-on-sei");
  assert.equal(r.verdict.level, "stop");
  assert.equal(r.facts.csw.recreate, "no-factory");
});

test("a Coinbase Smart Wallet created with a random nonce, sending on BNB Chain: stop, the owner may still create it", async () => {
  const r = await replay("csw-random-nonce-on-bnb");
  assert.equal(r.verdict.level, "stop");
  assert.equal(r.verdict.recovery, "maybe");
  assert.deepEqual(r.facts.csw, { home: 8453, recreate: "unconfirmed", origin: null });
});

test("a wallet from factory 1.1, sending on Scroll, which has only factory 1: stop, the factory that made it isn't there", async () => {
  const r = await replay("csw-v11-on-scroll");
  assert.equal(r.verdict.level, "stop");
  assert.equal(r.verdict.recovery, "none");
  assert.deepEqual(r.facts.csw, { home: 8453, recreate: "no-factory", origin: { version: "1.1", nonce: 0, owners: 2, ownersNow: 2 } });
  assert.ok(r.verdict.reasons.some((x) => /factory that created this wallet isn't on Scroll/.test(x)));
});
