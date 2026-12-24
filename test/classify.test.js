// The verdict for one (address, chain) pair, from facts read on every chain. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, kindOfCode } from "../src/classify.js";

const A = "0xd8b17dbd34391993ee11b501e6275bbc715e2529";
const EMPTY = { code: "0x", nonce: 0 };
// Facts on four chains; `over` replaces some of them. Chain IDs: 1 Ethereum, 56 BNB, 8453 Base, 324 ZKsync Era.
const facts = (target, over = {}, extra = {}) => ({
  address: A,
  target,
  chains: { 1: EMPTY, 56: EMPTY, 8453: EMPTY, 324: EMPTY, ...over },
  abstractWallet: false,
  ...extra,
});
const DELEGATED = "0xef0100" + "63c0c19a282a1b52b07dd5a65b58948a07dae32b";
const CONTRACT = "0x6080604052" + "00".repeat(200);

test("code kinds: none, an EIP-7702 delegation (a key wallet), or a contract", () => {
  assert.equal(kindOfCode("0x"), "none");
  assert.equal(kindOfCode(DELEGATED), "eip7702");
  assert.equal(kindOfCode(CONTRACT), "contract");
  assert.equal(kindOfCode(null), "unknown");
});

test("an Abstract Global Wallet on BNB Chain: stop, funds sent there are lost for good", () => {
  const v = classify(facts(56, {}, { abstractWallet: true }));
  assert.equal(v.level, "stop");
  assert.equal(v.kind, "abstract-wallet");
  assert.match(v.title, /Abstract/);
  assert.equal(v.recovery, "none");
  assert.ok(v.reasons.some((r) => /EraVM/.test(r)));
});

test("an Abstract Global Wallet on ZKsync Era: don't send, but its owner can most likely recover it there", () => {
  const v = classify(facts(324, {}, { abstractWallet: true }));
  assert.equal(v.level, "caution");
  assert.equal(v.kind, "abstract-wallet");
  assert.equal(v.recovery, "owner");
  assert.ok(v.reasons.some((r) => /same addresses on ZKsync Era/.test(r)));
});

test("an Abstract Global Wallet on Abstract itself: caution, Abstract is closing with no final date yet", () => {
  const v = classify(facts(2741, { 2741: { code: CONTRACT, nonce: 83 } }, { abstractWallet: true }));
  assert.equal(v.level, "caution");
  assert.match(v.title, /Abstract is closing/);
  // Since 15 Dec 2026 Abstract is in limited operations and still makes blocks; no final shutdown date is announced.
  assert.ok(v.reasons.some((r) => /limited operations since 15 Dec 2026/.test(r) && /hasn't been announced/.test(r)));
  assert.doesNotMatch(v.title + v.reasons.join(" "), /until Abstract shuts down on 15 Dec|shuts down on 15 Dec 2026/);
});

test("a key wallet that has sent transactions on the target chain: safe", () => {
  const v = classify(facts(8453, { 8453: { code: "0x", nonce: 12 } }));
  assert.equal(v.level, "safe");
  assert.equal(v.kind, "key-wallet");
  assert.ok(v.reasons.some((r) => /12 transactions/.test(r)));
});

test("a key wallet used only on another chain: safe, the same key controls it everywhere", () => {
  const v = classify(facts(56, { 1: { code: "0x", nonce: 3 } }));
  assert.equal(v.level, "safe");
  assert.equal(v.kind, "key-wallet");
  assert.ok(v.reasons.some((r) => /Ethereum/.test(r)));
});

test("an EIP-7702 account (a key wallet with smart features), here or elsewhere: safe, not mistaken for a contract", () => {
  assert.equal(classify(facts(1, { 1: { code: DELEGATED, nonce: 5 } })).kind, "eip7702");
  const v = classify(facts(56, { 1: { code: DELEGATED, nonce: 5 } }));
  assert.equal(v.level, "safe");
  assert.equal(v.kind, "eip7702");
});

test("a contract on another chain only: stop, nobody may ever reach funds sent here", () => {
  const v = classify(facts(56, { 8453: { code: CONTRACT, nonce: 1 } }));
  assert.equal(v.level, "stop");
  assert.equal(v.kind, "contract-elsewhere");
  assert.ok(v.reasons.some((r) => /Base/.test(r)));
});

test("a Safe deployed on another chain only: stop, and the redeploy risk is explained", () => {
  const v = classify(facts(56, { 1: { code: CONTRACT, nonce: 1, safe: { threshold: 2, owners: 3 } } }));
  assert.equal(v.level, "stop");
  assert.equal(v.kind, "safe-elsewhere");
  assert.equal(v.recovery, "maybe");
  assert.ok(v.reasons.some((r) => /2-of-3/.test(r)));
  assert.ok(v.reasons.some((r) => /stranger/.test(r)));
});

test("a Safe on the target chain: safe to send to that Safe", () => {
  const v = classify(facts(1, { 1: { code: CONTRACT, nonce: 1, safe: { threshold: 2, owners: 3 } } }));
  assert.equal(v.level, "safe");
  assert.equal(v.kind, "safe-here");
});

test("a token's own contract on the target chain: stop, tokens sent to it are usually lost", () => {
  const v = classify(facts(1, { 1: { code: CONTRACT, nonce: 1, token: { symbol: "USDC" } } }));
  assert.equal(v.level, "stop");
  assert.equal(v.kind, "token-contract");
  assert.match(v.title, /USDC/);
});

test("some other contract on the target chain: caution, it must be a wallet that can move funds", () => {
  const v = classify(facts(1, { 1: { code: CONTRACT, nonce: 1 } }));
  assert.equal(v.level, "caution");
  assert.equal(v.kind, "contract-here");
});

test("never used on any chain checked: can't tell, send a small test first", () => {
  const v = classify(facts(56));
  assert.equal(v.level, "unknown");
  assert.equal(v.kind, "unused");
  assert.ok(v.reasons.some((r) => /small test/.test(r)));
});

test("the target chain could not be read: can't tell, and it says so", () => {
  const v = classify(facts(56, { 56: { code: null, nonce: null } }));
  assert.equal(v.level, "unknown");
  assert.equal(v.kind, "unreadable");
});

test("chains that could not be read are listed, and a key wallet verdict still holds", () => {
  const v = classify(facts(8453, { 8453: { code: "0x", nonce: 2 }, 324: { code: null, nonce: null } }));
  assert.equal(v.level, "safe");
  assert.deepEqual(v.unread, [324]);
});

// The same Safe address can have different owners on different chains: that is how Wintermute lost 20M OP.
const O1 = "0x" + "aa".repeat(20), O2 = "0x" + "bb".repeat(20), O3 = "0x" + "cc".repeat(20);
const safeOn = (threshold, signers) => ({ code: "0x6080", nonce: 1, safe: { threshold, owners: signers.length, signers } });

test("a Safe whose owners differ on another chain: caution, naming both", () => {
  const v = classify({ address: A, target: 56, abstractWallet: false, chains: { 56: safeOn(1, [O3]), 1: safeOn(2, [O1, O2]) } });
  assert.equal(v.level, "caution");
  assert.equal(v.kind, "safe-differs");
  assert.match(v.title, /different owners/);
  assert.match(v.reasons.join(" "), /1-of-1 Safe on BNB Chain/);
  assert.match(v.reasons.join(" "), /2-of-2 Safe on Ethereum/);
});

test("a Safe with the same owners on every chain stays safe, whatever order they are listed in", () => {
  const v = classify({ address: A, target: 56, abstractWallet: false, chains: { 56: safeOn(2, [O1, O2]), 1: safeOn(2, [O2, O1]) } });
  assert.equal(v.level, "safe");
  assert.equal(v.kind, "safe-here");
});

test("the same owners with a different threshold count as different", () => {
  const v = classify({ address: A, target: 56, abstractWallet: false, chains: { 56: safeOn(1, [O1, O2]), 1: safeOn(2, [O1, O2]) } });
  assert.equal(v.kind, "safe-differs");
});

test("a chain that has shut down: stop, nothing sent there can arrive", () => {
  const v = classify(facts(81457));
  assert.equal(v.level, "stop");
  assert.equal(v.kind, "chain-retired");
  assert.match(v.title, /Blast shut down on 4 Nov 2026/);
});

// Coinbase Smart Wallet. `csw` on a chain: its code is Coinbase's wallet proxy. facts.csw: what check.js found when it
// tried to create the same wallet on the target chain (an eth_call, nothing sent).
const CSW = { code: "0x363d3d37", nonce: 1, csw: { implementation: "0x000100abaad02f1cfc8bbe32bd5a564817339e72" } };
const cswFacts = (target, csw, chains = { 8453: CSW }) => facts(target, chains, { csw });

test("a Coinbase Smart Wallet on the target chain: safe, its owners can move what it receives", () => {
  const v = classify(facts(8453, { 8453: CSW }));
  assert.equal(v.level, "safe");
  assert.equal(v.kind, "csw-here");
  assert.equal(v.recovery, "owner");
  assert.match(v.title, /Coinbase Smart Wallet deployed on Base/);
});

test("a Coinbase Smart Wallet on Base, sending on BNB Chain, and BNB's factory gives this address: caution, the owner can reach it", () => {
  const v = classify(cswFacts(56, { home: 8453, recreate: "same-address", origin: { version: "1", nonce: 0, owners: 1, ownersNow: 1 } }));
  assert.equal(v.level, "caution");
  assert.equal(v.kind, "csw-elsewhere");
  assert.equal(v.recovery, "owner");
  assert.match(v.title, /Coinbase Smart Wallet on Base, not created on BNB Chain yet/);
  assert.ok(v.reasons.some((r) => /Checked on BNB Chain/.test(r) && /same wallet at this address/.test(r)));
  assert.ok(v.reasons.some((r) => /Ask them for an address/.test(r)));
  assert.ok(!v.reasons.some((r) => /added after/.test(r)));
  assert.ok(v.reasons.some((r) => /its owner can reach/.test(r) && /belongs to that owner\./.test(r)));
});

test("owners added after the wallet was created are said to be missing from the new copy", () => {
  const v = classify(cswFacts(56, { home: 8453, recreate: "same-address", origin: { version: "1.1", nonce: 0, owners: 2, ownersNow: 3 } }));
  assert.equal(v.level, "caution");
  assert.ok(v.reasons.some((r) => /2 owners it started with/.test(r)));
  assert.ok(v.reasons.some((r) => /added after it was created/.test(r)));
  assert.ok(v.reasons.some((r) => /its owners can reach/.test(r) && /belongs to those owners\./.test(r)));
});

test("no factory at all and no origin found: Coinbase's wallet factories aren't on that chain", () => {
  const v = classify(cswFacts(1329, { home: 8453, recreate: "no-factory", origin: null }, { 8453: CSW, 1329: EMPTY }));
  assert.equal(v.level, "stop");
  assert.ok(v.reasons.some((r) => /wallet factories aren't on Sei/.test(r)));
});

test("a Coinbase Smart Wallet whose original owners or nonce can't be found: stop, but the owner may still create it", () => {
  const v = classify(cswFacts(56, { home: 8453, recreate: "unconfirmed", origin: null }));
  assert.equal(v.level, "stop");
  assert.equal(v.kind, "csw-elsewhere");
  assert.equal(v.recovery, "maybe");
  assert.ok(v.reasons.some((r) => /couldn't confirm/.test(r)));
});

test("a Coinbase Smart Wallet, sending on a chain without Coinbase's wallet factory: stop, it can't be created there today", () => {
  const v = classify(cswFacts(1329, { home: 8453, recreate: "no-factory", origin: { version: "1", nonce: 0, owners: 1, ownersNow: 1 } }, { 8453: CSW, 1329: EMPTY }));
  assert.equal(v.level, "stop");
  assert.equal(v.recovery, "none");
  assert.ok(v.reasons.some((r) => /factory that created this wallet isn't on Sei/.test(r) && /today/.test(r)));
});

test("the factory on the target chain would create a different address: stop", () => {
  const v = classify(cswFacts(56, { home: 8453, recreate: "different", origin: { version: "1", nonce: 0, owners: 1, ownersNow: 1 } }));
  assert.equal(v.level, "stop");
  assert.equal(v.recovery, "none");
});

test("the target chain's factory could not be asked: stop, and it says the check could not be done", () => {
  const v = classify(cswFacts(56, { home: 8453, recreate: "unread", origin: { version: "1", nonce: 0, owners: 1, ownersNow: 1 } }));
  assert.equal(v.level, "stop");
  assert.equal(v.recovery, "maybe");
  assert.ok(v.reasons.some((r) => /could not ask/.test(r)));
});

test("a Coinbase Smart Wallet elsewhere without the extra check (older facts): the plain contract-elsewhere stop", () => {
  const v = classify(facts(56, { 8453: CSW }));
  assert.equal(v.level, "stop");
  assert.equal(v.kind, "contract-elsewhere");
});
