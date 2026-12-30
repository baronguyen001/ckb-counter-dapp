// End-to-end check on a local OffCKB devnet: publish, create, increment, reject +2, destroy.
// Usage: start `offckb node`, then: node scripts/devnet-e2e.mjs <system-scripts.json>
// The wallet is random, lives only in this process and is funded by the devnet faucet.
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ccc } from '@ckb-ccc/ccc';
import { PLAIN_CELLS, buildCreate, buildDestroy, buildIncrement, decodeCount, encodeCount, listCounters } from '../src/counter.ts';

const sys = JSON.parse(readFileSync(process.argv[2], 'utf8')).devnet;
const client = new ccc.ClientPublicTestnet({
  url: 'http://127.0.0.1:28114',
  fallbacks: [],
  scripts: {
    [ccc.KnownScript.Secp256k1Blake160]: sys.secp256k1_blake160_sighash_all.script,
    [ccc.KnownScript.AnyoneCanPay]: sys.anyone_can_pay.script,
    [ccc.KnownScript.NervosDao]: sys.dao.script,
  },
});
const signer = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(randomBytes(32)));
const { script: lock } = await signer.getRecommendedAddressObj();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function commit(tx) {
  const hash = await signer.sendTransaction(tx);
  const result = await client.waitTransaction(hash, 0, 60_000);
  if (result?.status !== 'committed') throw new Error(`Not committed: ${hash}`);
  await sleep(2500); // The indexer trails the node by a moment.
  return hash;
}
function check(ok, label) {
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok  ${label}`);
}

// The devnet faucet fills up from mining rewards, so a fresh chain may need a few minutes.
const address = await signer.getRecommendedAddress();
for (let i = 0; ; i++) {
  try { execSync(`offckb deposit ${address} 32000 --network devnet`, { stdio: 'pipe' }); break; } catch (error) {
    if (i === 40 || !/Insufficient CKB/.test(String(error.stderr))) throw error;
    await sleep(10_000);
  }
}
for (let i = 0; i < 15 && (await signer.getBalance()) === 0n; i++) await sleep(2000);
check((await signer.getBalance()) > 0n, 'temporary devnet wallet funded');

const code = ccc.hexFrom(readFileSync(new URL('../../contract/dist/counter.bc', import.meta.url)));
const codeTx = ccc.Transaction.from({ outputs: [{ lock }], outputsData: [code] });
await codeTx.completeInputsByCapacity(signer, undefined, PLAIN_CELLS);
await codeTx.completeFeeBy(signer, undefined, PLAIN_CELLS);
const codeTxHash = await commit(codeTx);
check(true, `published contract, ${ccc.fixedPointToString(codeTx.outputs[0].capacity)} CKB locked`);

const vm = sys.ckb_js_vm.script;
const deployment = {
  network: 'testnet', // Address prefix is the same as on testnet; the RPC above is local.
  vm: { codeHash: vm.codeHash, hashType: vm.hashType, cellDep: vm.cellDeps[0].cellDep },
  counter: { codeHash: ccc.hashCkb(code), hashType: 'data1', cellDep: { outPoint: { txHash: codeTxHash, index: 0 }, depType: 'code' } },
};
const createTx = await buildCreate(signer, deployment);
const id = createTx.outputs.find((output) => output.type).type.args.slice(72);
await commit(createTx);
const current = async () => (await listCounters(client, deployment, lock)).find((cell) => cell.cellOutput.type.args.endsWith(id));

let cell = await current();
check(cell && decodeCount(cell.outputData) === 0n, `created with count 0, ${ccc.fixedPointToString(cell.cellOutput.capacity)} CKB locked`);
for (const expected of [1n, 2n]) {
  await commit(await buildIncrement(signer, deployment, cell));
  cell = await current();
  check(decodeCount(cell.outputData) === expected, `incremented to ${expected}`);
}

const cheat = await buildIncrement(signer, deployment, cell);
cheat.outputsData[0] = encodeCount(4n);
let reason = '';
try { await signer.sendTransaction(cheat); } catch (error) { reason = `${error?.message ?? error} ${error?.data ?? ''}`; }
if (!/error code 15\b/.test(reason)) console.log(reason.slice(0, 600));
check(/error code 15\b/.test(reason), 'node rejects +2 with contract error 15');

await commit(await buildDestroy(signer, deployment, cell));
check(!(await current()), 'destroyed');
process.exit(0);
