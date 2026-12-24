# Safe to Send?

Paste any address, or an ENS name, and pick the chain you are about to send on. On 34 EVM chains it tells you, from
public RPCs only, whether funds sent to that address on that chain can be reached, before you send. The same answer
tells you, after a mistake, whether funds already sent there can be recovered and by whom.

On 19 other networks, such as Bitcoin, Solana, TRON and Zcash, it checks the address format: it catches a wrong network or
a typo, and says so. Only XRP and Stellar are contacted, and only for whether an account asks for a tag or memo. An exact
match on the US OFAC list is a Stop, and a reserve wallet an exchange published itself gets a dated note. It is not a scam
check.

It never asks for keys, never connects a wallet and never signs anything.

## Why

A `0x…` address looks the same on every EVM chain, but it does not always mean the same thing:

- a **key wallet** address comes from a private key, and that key controls it on every EVM chain;
- a **smart wallet** (a Safe, an Abstract Global Wallet, an ERC-4337 account) is a contract. It exists only on the
  chains where it was created. On any other chain the same address has no code and no key behind it.

Send to a smart wallet on a chain where it does not exist and nobody may ever reach the funds. In October 2026 a user
reported losing about $20,000 of USDC this way, after pasting their Abstract Global Wallet address while sending on BNB
Chain. The report is their own post. On chain, the matching address holds 19,998 Binance-Peg USDC on BNB Chain, with no
code behind it and no outgoing transactions (checked 5 Nov 2026). Wallets and exchanges accept the address because it is valid; on the chain it was sent on, it looks like an unused
account. Abstract is closing: it has been in limited operations since **15 Dec 2026**, with no final shutdown date
announced yet, so its users are moving funds out.

What existed on 26 Oct 2026 (notes in Cryppit's research repo): Rabby warns about contracts on other chains from its
own private index; Abstract's Migration Hub blocks this inside its own bridge flow. MetaMask, Rainbow, Zerion, the
exchanges' withdrawal screens and the address-screening APIs we checked do not catch it, and GoPlus marks an Abstract
wallet as clean on BNB Chain. Chain-specific address standards (ERC-7930, ERC-7828) reached Review in April 2026 and
no wallet ships them yet.

## Use it

Node 22 or later, no dependencies.

```sh
node cli.js 0x<address> --chain bnbchain      # or a chain ID: --chain 56
node cli.js 0x<address> --chain 8453 --json   # every fact behind the answer
node cli.js vitalik.eth --chain base          # an ENS name, resolved on Ethereum first
node cli.js bc1q... --chain bitcoin           # any other network: format only
npm test                                      # replays recorded real addresses, no network
```

As a library (`npm install @cryppit/safe-to-send`) or a command (`npx @cryppit/safe-to-send 0x<address> --chain 56`):

```js
import { checkAddress } from "@cryppit/safe-to-send";
const { verdict } = await checkAddress("0x…", "56");   // verdict.level: "safe" | "caution" | "stop" | "unknown"
```

Or the free hosted API (keyless, read-only, CORS open, no storage or logs, 60 checks a minute per IP):

```sh
curl "https://safe-to-send-api.station-wheres-my-swap.workers.dev/v1/check?address=0x<address>&chain=56"
curl "https://safe-to-send-api.station-wheres-my-swap.workers.dev/v1/chains"      # every chain and network it knows
```

The API runs on Cloudflare, whose shared IPs some public RPCs rate-limit or refuse: it retries once and falls back,
and a chain it still cannot read is listed under `verdict.unread`, never assumed safe.
The library and the page read from your own IP and are not affected. To run your own copy: `worker/` + `wrangler deploy`.

The page (`index.html`) does the same in the browser; `?address=0x…&chain=56` opens a check directly, and
`?address=bc1…&chain=bitcoin` does the same for a format check.

## How it decides

First it recognises the address: its format, and its checksum where it has one. A mixed-case `0x` address that fails
EIP-55 stops here, and so does an address from another network. For a good EVM address it reads, at the latest block of each of 34 chains: `eth_getCode` and `eth_getTransactionCount`. For a
contract it also asks `getThreshold()` and `getOwners()` (a Safe), and on the chain you picked `symbol()` and
`decimals()` (a token's own contract). It looks the address up in the archive of Abstract Global Wallets, and while
Abstract runs it also asks Abstract's AGW registry (`isAGW`).

A contract whose code is Coinbase's wallet proxy and whose ERC-1967 implementation slot names one of Coinbase's two
wallet implementations is a **Coinbase Smart Wallet**. Its address comes from CREATE2 over the factory, the
implementation and the owners and nonce it was created with, and nothing about the chain, so the same factory creates
the same wallet on any chain. When it is deployed on another chain but not on the one you picked, the check reads its
owners (`nextOwnerIndex()`, `ownerAtIndex()`), finds the owners and nonce it started with (the first owners, a nonce
below 16, either factory), and asks the factory on your chain, with `eth_call` (nothing is sent), what
`createAccount(owners, nonce)` would return. On 24 Dec 2026, 36 of 40 wallets just created on Base were found this
way; the other 4 were created with a random 256-bit nonce, which only shows in the transaction that created them.

| What it finds | Verdict | Who can reach funds already sent |
|---|---|---|
| An Abstract Global Wallet, and the chain is not Abstract or ZKsync Era | **Stop**: lost for good. Abstract runs EraVM, which derives contract addresses differently from EVM chains, so the wallet can never exist at this address there | nobody |
| An Abstract Global Wallet, and the chain is ZKsync Era | **Caution**: don't send. ZKsync Era also runs EraVM and has Abstract's wallet factory, wallet code, registry and signer validator at the same addresses (checked 26 Oct 2026), so the owner can most likely create the same wallet there | the owner, most likely |
| An Abstract Global Wallet, and the chain is Abstract | **Caution**: Abstract is closing (limited operations since 15 Dec 2026, no final date announced) | the owner, while Abstract runs |
| An EIP-7702 delegation on this chain or another (`0xef0100` + 20 bytes) | **Safe**: still a key wallet; its key works everywhere | the owner |
| No code here, but transactions sent from it here or on another chain | **Safe**: a key wallet | the owner |
| A Safe on this chain, with the same owners everywhere it was seen | **Safe** | its owners |
| A Safe on this chain, with different owners or a different threshold on another chain | **Caution**: the same address can belong to different people on different chains | its owners on this chain |
| The token's own contract on this chain | **Stop**: tokens sent to it usually stay stuck | usually nobody |
| Another contract on this chain | **Caution**: it must be a wallet that can move funds | depends on the contract |
| A Coinbase Smart Wallet on this chain | **Safe** | its owners |
| A Coinbase Smart Wallet on other chains only, and this chain's factory creates the same wallet at this address | **Caution**: don't send on purpose; its owners can create the wallet here and reach what was sent (owners added later are not in the new copy) | its owners |
| A Coinbase Smart Wallet on other chains only, and the factory that created it isn't on this chain | **Stop**: it can't be created here today | nobody, today |
| A Coinbase Smart Wallet on other chains only, and the owners and nonce it was created with can't be found | **Stop**: the owner can most likely create it here, but the check could not confirm it | maybe |
| A Safe on other chains only | **Stop**: reachable only if the same Safe is created here; for some older Safes a stranger can do it first (Wintermute lost 20M OP this way in 2022) | maybe |
| Another contract on other chains only | **Stop** | usually nobody |
| Never used on any chain checked | **Can't tell**: a new key wallet and an undeployed smart wallet look the same; send a small test | unknown |

A **Safe** verdict (shown as "Reachable" on the site) means funds sent there can be reached on that chain. It says
nothing about who owns the address or whether they are honest: check that yourself.

For networks it does not read, the answers come from the address alone:

| What it finds | Verdict |
|---|---|
| An address from a different network than the one picked | **Stop**: wrong network, with a link to check it on its own network |
| A failed checksum, or a test-network or stake address | **Stop** |
| An old-style address picked for Bitcoin Cash | **Caution**: Bitcoin and Bitcoin Cash both used this form |
| A well-formed address for that network | **Format OK**: never "Safe", because no chain was read |

Solana, Sui, Aptos, Movement, Starknet and Fogo addresses have no checksum, so a typo can still pass. The answer says so.

## Tags, memos and lists

These can only add a warning. Silence never means an address is fine.

- **XRP** (`xrplcluster.com`, `xrpl.ws`): the `requireDestinationTag` flag, then the last 200 transactions. An account counts as
  shared with at least 10 senders and over half of incoming payments tagged above 9999. Our own test of an idea Xaman uses.
- **Stellar** (`horizon.stellar.org`): `config.memo_required` (SEP-29) only. The network doesn't enforce it, and the answer says
  so. No pattern test yet: it has no false-alarm data on Stellar.
- **`data/lists/`**, rebuilt by `node scripts/update-lists.mjs <date>`: OFAC addresses via
  [0xB10C's extractor](https://github.com/0xB10C/ofac-sanctioned-digital-currency-addresses) (MIT), and exchange-published reserve
  wallets via [GraphSense](https://github.com/graphsense/graphsense-tagpacks) (MIT). The exchange list dates from 2022 and holds
  reserve wallets, not deposit addresses. See `data/lists/LICENSE`.

`index.html` forbids every connection except the RPCs and these services, and `test/privacy.test.js` keeps that list exact.
Address recognition comes from Cryppit's [Where's My Swap](https://github.com/cryppit/wheres-my-swap) (MIT).

## The Abstract wallet archive

`data/abstract/` holds every Abstract Global Wallet deployed on Abstract (chain 2741), so the check keeps working after
Abstract shuts down.

- **Source.** Every AGW is created by one factory, `0x9b947df6…6c1a` (`SMART_ACCOUNT_FACTORY_ADDRESS` in
  `@abstract-foundation/agw-client` 1.12.3; the AGW registry's only `FactorySet`, block 76,852, never unset). EraVM
  logs each deployment as `ContractDeployed(deployer, bytecodeHash, contractAddress)` from the ContractDeployer system
  contract (`0x…8006`), all indexed. `scripts/archive-abstract.mjs scan` reads those logs from block 76,851 to a pinned
  finalized block through Abstract's public RPC, in windows that shrink when the RPC refuses more than 10,000 results.
  It checkpoints after every window, so it resumes, and a later run reads only the new blocks.
- **Format.** `agw/<xx>.bin` holds the wallets whose address starts with `0x<xx>`: sorted, distinct 7-byte records
  (address bytes 2–8). A lookup matches on the first 8 bytes. With millions of wallets, a wrong match needs a 64-bit
  collision, about 1 in 3 trillion per lookup; the page fetches only the one shard it needs (about 150 KB).
  `manifest.json` records the block range, the pinned block's hash, the wallet count, the code hashes seen and a
  SHA-256 for every shard.
- **Checked.** `scripts/verify-abstract.mjs` picks wallets at random from the scan and confirms each one is registered
  in the AGW registry, has code on Abstract and is found in the shards; it also confirms random addresses are not found.
- **Mirrored** on two hosts, each verifiable from its URL with the published script:
  `node scripts/verify-archive.mjs https://cryppit.github.io/safe-to-send/data/abstract` (GitHub Pages; also attached to every
  [release](https://github.com/cryppit/safe-to-send/releases)) and `node scripts/verify-archive.mjs https://pub-0ec10ea208a948afb353c71dc315691e.r2.dev/abstract`
  (Cloudflare R2).
- **Not covered.** A counterfactual AGW (an address computed from a signer but never deployed) is not in the logs, so
  it is not in the archive. While Abstract runs, the registry covers deployed wallets the archive missed.

## Data sources

Public JSON-RPC endpoints without keys, two per chain where available, all answering browsers (CORS), checked on 26 Oct
2026: Ethereum, BNB Chain, Base, Arbitrum One, OP Mainnet, Avalanche C-Chain, Linea, ZKsync Era, Scroll, Gnosis,
Unichain, Robinhood Chain, Abstract, Sonic, Celo, Mantle, Berachain, HyperEVM and Ink (`src/chains.js`). Chains that
have shut down are kept but never read, and sending to one is a stop: Polygon zkEVM (1 Jul 2026), Lisk (2 Nov 2026)
and Blast (4 Nov 2026).
dRPC and 1RPC are never used. Kaia is left out because an account there can change its key. The endpoints are rate
limited and offered as is.

## Licence

MIT. A [Cryppit](https://cryppit.near.page/) tool. The chain logos in `logos/` are from
[web3icons](https://github.com/0xa3k5/web3icons) (MIT), unmodified; see `logos/LICENSE`.
