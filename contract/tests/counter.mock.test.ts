import { hexFrom, Transaction, hashTypeToBytes, hashTypeId } from '@ckb-ccc/core';
import { readFileSync } from 'fs';
import { Resource, Verifier, DEFAULT_SCRIPT_ALWAYS_SUCCESS, DEFAULT_SCRIPT_CKB_JS_VM } from 'ckb-testtool';

const BAD_ARGS = 10,
  BAD_CELLS = 11,
  BAD_SIZE = 12,
  INITIAL_COUNT = 13,
  BAD_ID = 14,
  BAD_INCREMENT = 15;
const MAX = (1n << 64n) - 1n;
const data = (value: bigint) => {
  const bytes = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    bytes[i] = Number(value & 255n);
    value >>= 8n;
  }
  return hexFrom(bytes);
};
type Item = { id: number; value: bigint; size?: number } | null;

function buildVerifier(options: {
  inputs?: Item[];
  outputs?: Item[];
  create?: boolean;
  wrongId?: boolean;
  argsLength?: number;
}) {
  const { inputs = [], outputs = [], create = false, wrongId = false, argsLength = 67 } = options;
  const resource = Resource.default();
  const tx = Transaction.default();
  const vm = resource.deployCell(hexFrom(readFileSync(DEFAULT_SCRIPT_CKB_JS_VM)), tx, false);
  const lock = resource.deployCell(hexFrom(readFileSync(DEFAULT_SCRIPT_ALWAYS_SUCCESS)), tx, false);
  const contract = resource.deployCell(hexFrom(readFileSync('dist/counter.bc')), tx, false);
  // A creation needs an ordinary first input for the type-id preimage.
  if (create) tx.inputs.push(Resource.createCellInput(resource.mockCell(lock)));
  const prefix = '0x0000' + contract.codeHash.slice(2) + hexFrom(hashTypeToBytes(contract.hashType)).slice(2);
  const makeType = (id: number) => {
    const type = vm.clone();
    let counterId = '0x' + id.toString(16).padStart(64, '0');
    if (create && !wrongId)
      counterId = hashTypeId(
        tx.inputs[0],
        outputs.findIndex((item) => item?.id === id),
      );
    type.args = hexFrom((prefix + counterId.slice(2)).padEnd(2 + argsLength * 2, '0').slice(0, 2 + argsLength * 2));
    return type;
  };
  const cellData = (item: Exclude<Item, null>) =>
    item.size === undefined ? data(item.value) : hexFrom(new Uint8Array(item.size));
  for (const item of inputs) {
    tx.inputs.push(
      Resource.createCellInput(
        resource.mockCell(lock, item ? makeType(item.id) : undefined, item ? cellData(item) : '0x'),
      ),
    );
  }
  for (const item of outputs) {
    tx.outputs.push(Resource.createCellOutput(lock, item ? makeType(item.id) : undefined));
    tx.outputsData.push(item ? cellData(item) : '0x');
  }
  return Verifier.from(resource, tx);
}
const item = (value: bigint, id = 1) => ({ id, value });

describe('counter type script', () => {
  test('creates at output 0', async () => {
    await buildVerifier({ create: true, outputs: [item(0n)] }).verifySuccess();
  });
  test('creates at output 1 after an untyped output', async () => {
    await buildVerifier({ create: true, outputs: [null, item(0n)] }).verifySuccess();
  });
  test('rejects nonzero initial count before checking id', async () => {
    await buildVerifier({ create: true, wrongId: true, outputs: [item(1n)] }).verifyFailure(INITIAL_COUNT);
  });
  test('rejects wrong id', async () => {
    await buildVerifier({ create: true, wrongId: true, outputs: [item(0n)] }).verifyFailure(BAD_ID);
  });
  test.each([0, 7, 9])('rejects creation data of %i bytes', async (size) => {
    await buildVerifier({ create: true, wrongId: true, outputs: [{ ...item(0n), size }] }).verifyFailure(BAD_SIZE);
  });
  test('rejects two creation outputs before data validation', async () => {
    await buildVerifier({ create: true, outputs: [{ ...item(0n), size: 7 }, item(0n)] }).verifyFailure(BAD_CELLS);
  });
  test.each([
    [0n, 1n],
    [255n, 256n],
    [(1n << 32n) - 1n, 1n << 32n],
    [MAX - 1n, MAX],
  ])('increments %s to %s', async (a, b) => {
    await buildVerifier({ inputs: [item(a)], outputs: [item(b)] }).verifySuccess();
  });
  test.each([
    [1n, 1n],
    [1n, 3n],
    [1n, 0n],
    [MAX, 0n],
  ])('rejects %s to %s', async (a, b) => {
    await buildVerifier({ inputs: [item(a)], outputs: [item(b)] }).verifyFailure(BAD_INCREMENT);
  });
  test('rejects one input and two outputs', async () => {
    await buildVerifier({ inputs: [item(1n)], outputs: [item(2n), item(2n)] }).verifyFailure(BAD_CELLS);
  });
  test('rejects two inputs and one output', async () => {
    await buildVerifier({ inputs: [item(1n), item(1n)], outputs: [item(2n)] }).verifyFailure(BAD_CELLS);
  });
  test('allows destruction', async () => {
    await buildVerifier({ inputs: [item(1n)], outputs: [null] }).verifySuccess();
  });
  test.each([66, 68])('rejects %i-byte args', async (argsLength) => {
    await buildVerifier({ inputs: [item(0n)], outputs: [item(1n)], argsLength }).verifyFailure(BAD_ARGS);
  });
  test('increments two distinct counters', async () => {
    await buildVerifier({ inputs: [item(0n, 1), item(9n, 2)], outputs: [item(1n, 1), item(10n, 2)] }).verifySuccess();
  });
  test('ignores an untyped output during increment', async () => {
    await buildVerifier({ inputs: [item(0n)], outputs: [null, item(1n)] }).verifySuccess();
  });
  test.each(['input', 'output'])('rejects malformed increment %s data', async (side) => {
    await buildVerifier({
      inputs: [side === 'input' ? { ...item(0n), size: 7 } : item(0n)],
      outputs: [side === 'output' ? { ...item(1n), size: 9 } : item(1n)],
    }).verifyFailure(BAD_SIZE);
  });
});
