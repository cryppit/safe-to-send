// ZIP 316 Revision 2 unified addresses (zu/tu): valid addresses must never be reported as "not a Zcash address".
// Addresses from zcash/zcash-test-vectors (unified_address_r2) and zcash-send-guard's vectors
// (github.com/cryppit/zcash-send-guard, vectors/payability.json). No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyZcashAddress, describeZcashAddress, zcashSendAdvice } from "../src/zcash-address.js";
import { lookup } from "../src/lookup.js";

const noNetwork = () => async () => { throw new Error("this check must not touch the network"); };
const ZU_EXPIRY_TIME = "zu1848rp0ju5kncc274k587nz9qhdgppw2p8e0hh5sf6g58fattlas5wdv5lry058zq807dvzs3pgfyv5wuk3jcwqp3mg9aaaknxwd7fez757dwcf54pchrlxsn";
const ZU_EXPIRY_HEIGHT = "zu1jn75qa00cea69xtz3ncl6d4lvxqzzyxq500km3jd4g3gupc5s5hf00gxf9truqgf7n32vhwy0qg3qevvcdgk2e0my9fn269hcjvzsf2umpwq8ew2d2";
const TU_P2PKH = "tu1y9xmxqf57nx9puzezv72ktwuppt49az5zswpjhr3uj7695werkearnejf64xu6qa25x";
const TU_ORCHARD_PQ = "tu1tygzf20yvmem7yztyp2j3kzg3stht2wncaadduv84z8ru9auh0gwwj4jg20y9vym4uwpr7jhmtpe2nr27h8rkg02jt6787t7qyhus5at6jesfcvwndmul6nzkc3kwny3sxulga4twn25gtfg9lp7u27gdy0lwpfc";
const ZU_MUST_UNDERSTAND = "zu1xvtv50fccl5mapu7nyhd8zhy8wjuer38dd3n48tzc6drvqs89h43pufevukp03dvt2qgmm0qm49ra4s4yur9qxcjul6s9jjr4hfzm2g4znu7y";

test("zu and tu addresses are valid unified addresses", () => {
  for (const a of [ZU_EXPIRY_TIME, ZU_EXPIRY_HEIGHT, TU_P2PKH, TU_ORCHARD_PQ, ZU_MUST_UNDERSTAND]) {
    const c = classifyZcashAddress(a);
    assert.equal(c.valid, true, a);
    assert.equal(c.kind, "unified", a);
    assert.equal(c.revision, 2, a);
  }
});

test("the expiry is read and told to the sender", () => {
  assert.equal(classifyZcashAddress(ZU_EXPIRY_HEIGHT).expiryHeight, 2296784);
  assert.match(zcashSendAdvice(classifyZcashAddress(ZU_EXPIRY_TIME)).next, /2027-01-15 08:00 UTC/);
});

test("a post-quantum receiver is named", () => {
  assert.equal(describeZcashAddress(classifyZcashAddress(TU_ORCHARD_PQ)), "a unified address (Orchard + post-quantum receivers)");
});

test("an unknown MUST-understand item: valid, and nobody is told to send without their wallet accepting it", () => {
  const advice = zcashSendAdvice(classifyZcashAddress(ZU_MUST_UNDERSTAND));
  assert.doesNotMatch(advice.next, /typo|not a Zcash address/);
  assert.equal(advice.shielded.can, "if-supported");
});

test("a zu address checked on Zcash is a Zcash address, not a wrong network or a typo", async () => {
  const r = await lookup(ZU_EXPIRY_TIME, "zcash", { clients: noNetwork });
  assert.notEqual(r.verdict.kind, "wrong-network");
  assert.doesNotMatch(r.verdict.reasons.join(" "), /typo|not a Zcash address/);
});

// NU8 (Mainnet block 3,685,000, 17 Dec 2026), ZIP 219: a Sapling receiver can only be paid from Sapling funds.
test("a Sapling + transparent unified address is no longer advised as payable from any shielded balance", () => {
  const SAPLING_AND_T_UA = "u1l8xunezsvhq8fgzfl7404m450nwnd76zshscn6nfys7vyz2ywyh4cc5daaq0c7q2su5lqfh23sp7fkf3kt27ve5948mzpfdvckzaect2jtte308mkwlycj2u0eac077wu70vqcetkxf";
  const advice = zcashSendAdvice(classifyZcashAddress(SAPLING_AND_T_UA));
  assert.match(advice.shielded.why, /only from Sapling funds/i);
  assert.notEqual(advice.shielded.can, "yes");
});
