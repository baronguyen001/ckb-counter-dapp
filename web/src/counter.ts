import { ccc } from '@ckb-ccc/ccc';

export type Code = {
  codeHash: ccc.Hex;
  hashType: ccc.HashType;
  cellDep: ccc.CellDepLike;
};
export type Deployment = { network: 'testnet'; vm: Code; counter: Code };
export const MAX_COUNT = (1n << 64n) - 1n;
// CCC interprets the other script's serialized length as zero for an absent type.
// Both ranges are half-open. Use this explicitly for *every* fee/input collection.
export const PLAIN_CELLS = { scriptLenRange: [0, 1], outputDataLenRange: [0, 1] } satisfies Parameters<ccc.Signer['findCells']>[0];

export function encodeCount(value: bigint): ccc.Hex {
  if (typeof value !== 'bigint' || value < 0n || value > MAX_COUNT) throw new RangeError('Count must be a u64.');
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return ccc.hexFrom(bytes);
}

export function decodeCount(data: ccc.BytesLike): bigint {
  const bytes = ccc.bytesFrom(data);
  if (bytes.length !== 8) throw new RangeError('Counter data must be exactly 8 bytes.');
  return new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true);
}

export function counterTypeScript(deployment: Deployment, id: ccc.Hex): ccc.Script {
  if (ccc.bytesFrom(id).length !== 32) throw new Error('Counter ID must be 32 bytes.');
  return ccc.Script.from({
    codeHash: deployment.vm.codeHash,
    hashType: deployment.vm.hashType,
    args: ccc.hexFrom(ccc.bytesConcat('0x0000', deployment.counter.codeHash, ccc.hashTypeToBytes(deployment.counter.hashType), id)),
  });
}

function transaction(deployment: Deployment): ccc.Transaction {
  if (deployment.network !== 'testnet' || !deployment.counter) throw new Error('A testnet deployment is required.');
  return ccc.Transaction.from({ cellDeps: [deployment.vm.cellDep, deployment.counter.cellDep] });
}

function checkNetwork(signer: ccc.Signer): void {
  if (signer.client.addressPrefix !== 'ckt') throw new Error('Wrong network. Connect a testnet wallet.');
}

function checkCounter(deployment: Deployment, cell: ccc.Cell): void {
  const type = cell.cellOutput.type;
  if (!type || !type.eq(counterTypeScript(deployment, ccc.hexFrom(ccc.bytesFrom(type.args).slice(35))))) {
    throw new Error('Cell does not match this counter deployment.');
  }
}

export async function buildCreate(signer: ccc.Signer, deployment: Deployment): Promise<ccc.Transaction> {
  checkNetwork(signer);
  const tx = transaction(deployment);
  const { script: lock } = await signer.getRecommendedAddressObj();
  tx.addOutput({ lock, type: counterTypeScript(deployment, `0x${'00'.repeat(32)}`) }, encodeCount(0n));
  await tx.completeInputsByCapacity(signer, undefined, PLAIN_CELLS);
  await tx.completeFeeBy(signer, undefined, PLAIN_CELLS);
  // All input selection and signer preparation is finished. Changing these 32 bytes
  // changes neither occupied capacity nor fee. Never complete/reorder inputs hereafter.
  const outputIndex = tx.outputs.findIndex((output) => output.type?.eq(counterTypeScript(deployment, `0x${'00'.repeat(32)}`)));
  if (!tx.inputs[0] || outputIndex < 0) throw new Error('Wallet preparation removed the counter output or first input.');
  tx.outputs[outputIndex].type = counterTypeScript(deployment, ccc.hashTypeId(tx.inputs[0], outputIndex));
  return tx;
}

export async function buildIncrement(signer: ccc.Signer, deployment: Deployment, cell: ccc.Cell): Promise<ccc.Transaction> {
  checkNetwork(signer);
  checkCounter(deployment, cell);
  const count = decodeCount(cell.outputData);
  if (count === MAX_COUNT) throw new RangeError('This counter is at the u64 maximum and cannot be incremented.');
  const tx = transaction(deployment);
  tx.addInput(cell);
  tx.addOutput(cell.cellOutput.clone(), encodeCount(count + 1n));
  await tx.completeFeeBy(signer, undefined, PLAIN_CELLS);
  return tx;
}

export async function buildDestroy(signer: ccc.Signer, deployment: Deployment, cell: ccc.Cell): Promise<ccc.Transaction> {
  checkNetwork(signer);
  checkCounter(deployment, cell);
  const tx = transaction(deployment);
  tx.addInput(cell);
  await tx.completeFeeBy(signer, undefined, PLAIN_CELLS);
  return tx;
}

export async function listCounters(client: Pick<ccc.Client, 'findCells'>, deployment: Deployment, lock: ccc.ScriptLike): Promise<ccc.Cell[]> {
  const prefix = counterTypeScript(deployment, `0x${'00'.repeat(32)}`).args.slice(0, 72);
  const result: ccc.Cell[] = [];
  for await (const cell of client.findCells({ script: lock, scriptType: 'lock', scriptSearchMode: 'exact', withData: true })) {
    const type = cell.cellOutput.type;
    if (type && type.codeHash === deployment.vm.codeHash && type.hashType === deployment.vm.hashType &&
      type.args.length === 136 && type.args.startsWith(prefix)) {
      decodeCount(cell.outputData);
      result.push(cell);
    }
  }
  return result;
}
