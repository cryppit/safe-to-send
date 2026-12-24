// Coinbase Smart Wallet: recognising one, and finding the owners and nonce it was created with. Real wallets on Base,
// read on 24 Dec 2026. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isCswProxy, cswImplementation, predictCsw, findOrigin, decodeOwner, encodeOwnersNonce, CSW_FACTORIES, CSW_PROXY_CODE } from "../src/coinbase-wallet.js";

const [V1, V11] = CSW_FACTORIES;
const pad = (a) => a.slice(2).padStart(64, "0");

test("the proxy code and the implementation slot identify a Coinbase Smart Wallet", () => {
  assert.equal(isCswProxy(CSW_PROXY_CODE), true);
  assert.equal(isCswProxy(CSW_PROXY_CODE.toUpperCase().replace("0X", "0x")), true);
  assert.equal(isCswProxy("0x6080604052"), false);
  assert.equal(isCswProxy(null), false);
  assert.equal(cswImplementation("0x" + pad("0x000100abaad02f1cfc8bbe32bd5a564817339e72")), "0x000100abaad02f1cfc8bbe32bd5a564817339e72");
  assert.equal(cswImplementation("0x" + pad("0x00000110dcdedc9581cb5ecb8467282f2926534d")), "0x00000110dcdedc9581cb5ecb8467282f2926534d");
  // The same proxy pointing at some other implementation is another Solady wallet, not Coinbase's.
  assert.equal(cswImplementation("0x" + pad("0x1111111111111111111111111111111111111111")), null);
  assert.equal(cswImplementation("0x"), null);
});

test("abi.encode(bytes[] owners, uint256 nonce) matches the calldata Coinbase's factory was called with", () => {
  // Deployment of 0xadc9…8938 on Base (tx 0xdf9c…ceb3): createAccount([owner], nonce) after the selector.
  const owner = pad("0x36f3040be450fefcd1f7f2183ade2d09922ca339");
  const nonce = 0x1fc32ee676281eb4bf13b6580af612b6f892986358ae8c6dd245f8de77bb0350n;
  assert.equal(encodeOwnersNonce([owner], nonce),
    "0000000000000000000000000000000000000000000000000000000000000040" + nonce.toString(16).padStart(64, "0") +
    "0000000000000000000000000000000000000000000000000000000000000001" + "0000000000000000000000000000000000000000000000000000000000000020" +
    "0000000000000000000000000000000000000000000000000000000000000020" + owner);
});

test("predicts the address each factory creates, for an address owner and for a passkey owner", () => {
  // Factory 1, one address owner, nonce 0.
  assert.equal(predictCsw(V1, [pad("0x8e04b9977e5cb388b9a939059859f1223ebd503c")], 0), "0xfd7807c77fdfb9dc8f94106ced64f470fe8ffce7");
  // Factory 1.1, a passkey (64 bytes: x and y) and an address, nonce 0.
  const passkey = "a9678ccfb0035ed4d29ff7f0921f200aaad3263eab209754741d0e5a46c1bbfb0f18673d314eac78afa6e05f2f7da79f7e17a17ba0c24e6d3eb922c9e3a25409";
  assert.equal(predictCsw(V11, [passkey, pad("0xc8162579f8bd4f9546435dc5673d2409d000acbf")], 0), "0xc914bece6ab6a853379ddd9016992d6f5283e11a");
  // The same owners through the other factory give a different address.
  assert.notEqual(predictCsw(V1, [pad("0x8e04b9977e5cb388b9a939059859f1223ebd503c")], 0), predictCsw(V11, [pad("0x8e04b9977e5cb388b9a939059859f1223ebd503c")], 0));
  // A large nonce, from the 0xadc9…8938 deployment calldata (tx 0xdf9c…ceb3, AccountDeployed names this sender).
  assert.equal(predictCsw(V11, [pad("0x36f3040be450fefcd1f7f2183ade2d09922ca339")], 0x1fc32ee676281eb4bf13b6580af612b6f892986358ae8c6dd245f8de77bb0350n), "0xadc9cee2c10656ae39779d3189f3bf6a82bc8938");
});

test("finds the owners it started with when an owner was added later", () => {
  // 0x0916…ea25 has three owners today; it was created with the first two (factory 1.1, nonce 0).
  const owners = ["0xb0c4f652a6c81b9cae328c0f4b9d316a7b618a47", "0x9cea66137a6b5f9b9f27e7e0d5840c9833d92a2d", "0xfde76e26d450d6968f7f92323088d9c50179e15b"].map(pad);
  const o = findOrigin("0x091626ADC5E94046234199BF935278F4C890EA25", owners);
  assert.deepEqual({ version: o.version, nonce: o.nonce, k: o.owners.length }, { version: "1.1", nonce: 0, k: 2 });
  assert.equal(o.factory, V11.factory);
});

test("no origin when the nonce is not a small number or an original owner was removed", () => {
  assert.equal(findOrigin("0xadc9cee2c10656ae39779d3189f3bf6a82bc8938", [pad("0x36f3040be450fefcd1f7f2183ade2d09922ca339")]), null);
  // A removed owner reads back as empty bytes: that prefix can't be rebuilt.
  assert.equal(findOrigin("0xfd7807c77fdfb9dc8f94106ced64f470fe8ffce7", ["", pad("0x8e04b9977e5cb388b9a939059859f1223ebd503c")]), null);
});

test("decodes ownerAtIndex answers: an address, a passkey, a removed owner, or junk", () => {
  const ret = (hex) => "0x" + "20".padStart(64, "0") + (hex.length / 2).toString(16).padStart(64, "0") + hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
  assert.equal(decodeOwner(ret(pad("0x8e04b9977e5cb388b9a939059859f1223ebd503c"))), pad("0x8e04b9977e5cb388b9a939059859f1223ebd503c"));
  assert.equal(decodeOwner(ret("ab".repeat(64))), "ab".repeat(64));
  assert.equal(decodeOwner(ret("")), "");
  assert.equal(decodeOwner(ret("ab".repeat(20))), null);
  assert.equal(decodeOwner("0x"), null);
});
