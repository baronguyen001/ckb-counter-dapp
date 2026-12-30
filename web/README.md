# CKB counter web

Run from `web/` with the existing dependencies:

```sh
pnpm run build
pnpm run typecheck
pnpm run test
pnpm run dev
```

The local development URL is http://127.0.0.1:5178. No wallet is connected until
the user selects one. All chain access uses CCC's public testnet client.

The counter fields in `src/deployment.testnet.json` are intentionally null.
The app disables transactions until all counter deployment fields are filled.

## Maintainer publishing

Open `/deploy.html` explicitly; it is not linked from the counter page. Select
the compiled `../contract/dist/counter.bc`. The page shows the file size and,
after a wallet is connected, the exact capacity the code cell will lock. The
wallet also needs plain testnet CKB for change and fees. Publishing requires
the user to click **Publish code cell** and approve the wallet request.

After commitment, paste the displayed complete JSON into
`src/deployment.testnet.json`, then rebuild. Keep the code cell live: spending
it removes the dependency required by counters using that deployment.

The optional offline compatibility check uses the sibling contract's existing
test tools, its built bytecode, and the installed `ckb-debugger`:

```sh
node scripts/check-data1.mjs
```

This checks creation through ckb-js-vm with `data1` in the resource hash-type
byte. The installed test helper normally chooses `data2`; this check explicitly
overrides it to `data1`. It never connects to a wallet or sends a transaction.

## Transaction behavior

Every capacity and fee collection explicitly selects cells with no type script
and empty data. Counters and published code cells cannot become fee inputs.
Create completes fee selection and wallet preparation before deriving the
type ID from the final first input and counter output index. The UI signs that
completed transaction without preparing it again and verifies its body hash
before submitting it. Increment preserves the input's lock, type, and capacity.

Only one transaction is active at a time, since separate counters can still
share fee cells. Confirmation polling retains this lock during RPC outages.
Wallet rejection, insufficient spendable capacity, and wrong network errors
are shown in the transaction area. The balance includes capacity locked in
typed and data-bearing cells; a positive balance does not guarantee enough
plain cells for a fee.

Testnet only. Never use a wallet that holds real funds.
