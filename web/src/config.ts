import { ccc } from '@ckb-ccc/ccc';
import type { Code, Deployment } from './counter.ts';

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid deployment configuration.');
  return value as Record<string, unknown>;
}
function code(value: unknown): Code {
  const data = record(value);
  if (typeof data.codeHash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(data.codeHash) ||
    (data.hashType !== 'data' && data.hashType !== 'data1' && data.hashType !== 'data2' && data.hashType !== 'type')) {
    throw new Error('Invalid deployment code hash or hash type.');
  }
  const dep = record(data.cellDep);
  const point = record(dep.outPoint);
  if (typeof point.txHash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(point.txHash) ||
    typeof point.index !== 'number' || !Number.isInteger(point.index) || point.index < 0 || point.index > 0xffff_ffff ||
    (dep.depType !== 'code' && dep.depType !== 'depGroup')) throw new Error('Invalid deployment cell dependency.');
  return { codeHash: ccc.hexFrom(data.codeHash), hashType: data.hashType,
    cellDep: ccc.CellDep.from({ outPoint: { txHash: point.txHash, index: point.index }, depType: dep.depType }) };
}
export function readDeployment(value: unknown): Deployment | undefined {
  const config = record(value);
  if (config.network !== 'testnet') throw new Error('Wrong network in deployment configuration. Testnet is required.');
  const vm = code(config.vm);
  if (config.counter === null) return undefined;
  const counter = record(config.counter);
  if (counter.codeHash === null || counter.hashType === null || counter.cellDep === null) return undefined;
  return { network: 'testnet', vm, counter: code(config.counter) };
}
