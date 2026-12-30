import * as bindings from '@ckb-js-std/bindings';
import { HighLevel, hashTypeId, bytesEq } from '@ckb-js-std/core';

const ERROR_BAD_ARGS = 10;
const ERROR_BAD_CELL_COUNT = 11;
const ERROR_BAD_DATA_SIZE = 12;
const ERROR_INITIAL_COUNT = 13;
const ERROR_COUNTER_ID = 14;
const ERROR_INCREMENT = 15;
const MAX_COUNT = (1n << 64n) - 1n;

function count(data: ArrayBuffer): bigint {
  const bytes = new Uint8Array(data);
  let value = 0n;
  for (let i = 7; i >= 0; i--) value = (value << 8n) | BigInt(bytes[i]);
  return value;
}

function main(): number {
  const args = HighLevel.loadScript().args;
  if (args.byteLength !== 67) return ERROR_BAD_ARGS;

  const inputs = new HighLevel.QueryIter(bindings.loadCellData, bindings.SOURCE_GROUP_INPUT).toArray();
  const outputs = new HighLevel.QueryIter(bindings.loadCellData, bindings.SOURCE_GROUP_OUTPUT).toArray();
  if (inputs.length > 1 || outputs.length > 1 || (inputs.length === 0 && outputs.length !== 1)) {
    return ERROR_BAD_CELL_COUNT;
  }
  if (inputs.length === 1 && outputs.length === 0) return 0;
  if (outputs[0].byteLength !== 8 || (inputs.length === 1 && inputs[0].byteLength !== 8)) {
    return ERROR_BAD_DATA_SIZE;
  }
  const output = count(outputs[0]);
  if (inputs.length === 0) {
    if (output !== 0n) return ERROR_INITIAL_COUNT;
    // Find the transaction-wide output index, including untyped outputs.
    const scriptHash = bindings.loadScriptHash();
    let index = 0;
    for (const typeHash of new HighLevel.QueryIter(HighLevel.loadCellTypeHash, bindings.SOURCE_OUTPUT)) {
      if (typeHash !== null && bytesEq(typeHash, scriptHash)) break;
      index++;
    }
    const id = hashTypeId(HighLevel.loadInput(0, bindings.SOURCE_INPUT), index);
    if (!bytesEq(id, args.slice(35))) return ERROR_COUNTER_ID;
    return 0;
  }
  const input = count(inputs[0]);
  // Reject overflow before comparing the incremented value.
  if (input === MAX_COUNT || output !== input + 1n) return ERROR_INCREMENT;
  return 0;
}

bindings.exit(main());
