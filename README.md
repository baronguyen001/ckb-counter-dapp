# ckb-counter-dapp

A counter you own on Nervos CKB: a type script that only lets the number go up by one, and a small web page to use it from a wallet.

It is a learning project. It shows the parts most CKB apps need: a unique id for each cell, a rule checked by a type script, and transactions that a wallet can sign.

**Page:** https://baronguyen001.github.io/ckb-counter-dapp/

**Status:** live on CKB testnet. The contract is output 0 of transaction [`0x732c574d…489d`](https://pudge.explorer.nervos.org/transaction/0x732c574dcd2a39707dc54e77025119b1513f9fbfc0df64a15c22ff78697f489d).

## How it works

A counter is one cell. Its data is the count, stored as 8 bytes (little-endian `u64`).

| Action | Counter cells in | Counter cells out | Rule |
| --- | --- | --- | --- |
| Create | 0 | 1 | count is 0, and the id is derived from the first input |
| Add one | 1 | 1 | new count = old count + 1, no overflow |
| Destroy | 1 | 0 | always allowed by the type script |

The two scripts on the cell do different jobs:

- The **lock script** is the wallet's own lock. It decides who can spend the cell, so only the owner can add one or destroy the counter.
- The **type script** is this contract. It decides how the count may change, and the owner cannot get around it.

The id uses the same method as CKB's Type ID: a hash of the first input and the output index. An input can be spent only once, so two counters cannot share an id.

## Error codes

| Code | Meaning |
| --- | --- |
| 10 | script args are not 67 bytes |
| 11 | wrong number of counter cells |
| 12 | data is not 8 bytes |
| 13 | a new counter does not start at 0 |
| 14 | the id does not match the first input |
| 15 | the new count is not the old count + 1 |

## Run it

Developed on Node.js 26 with pnpm. The contract tests also need `ckb-debugger`.

Contract, from `contract/`:

    pnpm install --frozen-lockfile
    pnpm run build          # dist/counter.bc
    pnpm exec jest          # contract tests in the CKB debugger

Web, from `web/`:

    pnpm install --frozen-lockfile
    pnpm run test           # transaction building
    pnpm run dev            # http://127.0.0.1:5178

Full round trip on a local chain (publish, create, add one twice, try to add two, destroy), with `offckb node` running in another terminal:

    node scripts/devnet-e2e.mjs <system-scripts.json>

The JSON file comes from `offckb system-scripts`. The script creates a random wallet in memory and funds it from the devnet faucet. A fresh chain may need a few minutes to mine enough CKB.

## Files

- `contract/contracts/counter/src/index.ts`: the type script, in TypeScript for ckb-js-vm
- `contract/tests/counter.mock.test.ts`: contract tests
- `web/src/counter.ts`: builds the transactions, no UI code
- `web/src/main.ts`: the page
- `web/deploy.html`: maintainer page that publishes the contract from a wallet

## Wallet window stays blank

Popup blocker extensions can break the wallet window. Turn them off for the page and try again.

## Limits

- Testnet and devnet only. The code has not been audited.
- One owner per counter. A counter that anyone can increment would need a different lock.
- The contract is about 29 KB of bytecode, so publishing it locks about 29,000 CKB until that cell is spent. Spending it breaks every counter that uses it.

## AI use

Most of this code, its tests and this README were written with AI tools, directed by the author.

## License

MIT, see [LICENSE](LICENSE).
