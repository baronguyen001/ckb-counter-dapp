import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ccc } from '@ckb-ccc/ccc';
import { buildCreate, buildIncrement, buildDestroy, counterTypeScript, decodeCount, encodeCount, listCounters, MAX_COUNT, PLAIN_CELLS, type Deployment } from '../src/counter.ts';
import { readDeployment } from '../src/config.ts';
import config from '../src/deployment.testnet.json' with { type: 'json' };

const hash = (byte: string): ccc.Hex => `0x${byte.repeat(32)}`;
const lock = ccc.Script.from({ codeHash: hash('11'), hashType: 'type', args: `0x${'22'.repeat(20)}` });
const dep = (byte: string): ccc.CellDepLike => ({ outPoint: { txHash: hash(byte), index: 0 }, depType: 'code' });
const deployment: Deployment = {
  network: 'testnet',
  vm: { codeHash: hash('33'), hashType: 'type', cellDep: dep('44') },
  counter: { codeHash: hash('55'), hashType: 'data1', cellDep: dep('66') },
};
const type = counterTypeScript(deployment, hash('77'));
function cell(index: number, count?: bigint, capacity = 500_00000000n): ccc.Cell {
  return ccc.Cell.from({ outPoint: { txHash: hash(index.toString(16).padStart(2, '0')), index: 0 },
    cellOutput: { lock: lock.clone(), type: count === undefined ? undefined : type.clone(), capacity },
    outputData: count === undefined ? '0x' : encodeCount(count) });
}

type Filter = Parameters<ccc.Signer['findCells']>[0];
class FakeClient {
  addressPrefix = 'ckt';
  cells: ccc.Cell[];
  filters: Filter[] = [];
  constructor(cells: ccc.Cell[]) { this.cells = cells; }
  async getFeeRate(): Promise<bigint> { return 1000n; }
  async getCell(point: ccc.OutPointLike): Promise<ccc.Cell | undefined> { return this.cells.find((cell) => cell.outPoint.eq(point)); }
  async getKnownScript(): Promise<{ codeHash: ccc.Hex; hashType: ccc.HashType }> { return { codeHash: hash('ff'), hashType: 'type' }; }
  async *findCells(key: ccc.ClientIndexerSearchKeyLike): AsyncGenerator<ccc.Cell> {
    const filter = key.filter ?? {};
    this.filters.push(filter);
    for (const cell of this.cells) {
      if (!cell.cellOutput.lock.eq(key.script)) continue;
      const typeLength = cell.cellOutput.type?.toBytes().length ?? 0;
      const dataLength = ccc.bytesFrom(cell.outputData).length;
      if (filter.scriptLenRange && (typeLength < Number(filter.scriptLenRange[0]) || typeLength >= Number(filter.scriptLenRange[1]))) continue;
      if (filter.outputDataLenRange && (dataLength < Number(filter.outputDataLenRange[0]) || dataLength >= Number(filter.outputDataLenRange[1]))) continue;
      yield cell;
    }
  }
}

class FakeSigner extends ccc.Signer {
  get type(): ccc.SignerType { return ccc.SignerType.CKB; }
  get signType(): ccc.SignerSignType { return ccc.SignerSignType.Unknown; }
  constructor(client: FakeClient) { super(client as unknown as ccc.Client); }
  async connect(): Promise<void> { throw new Error('Tests never connect wallets.'); }
  async isConnected(): Promise<boolean> { return true; }
  async getInternalAddress(): Promise<string> { return 'fake-wallet'; }
  async getAddressObjs(): Promise<ccc.Address[]> { return [new ccc.Address(lock, 'ckt')]; }
  override async prepareTransaction(tx: ccc.TransactionLike): Promise<ccc.Transaction> {
    const result = ccc.Transaction.from(tx);
    result.addCellDeps(dep('88'));
    result.witnesses[0] = `0x${'00'.repeat(85)}`;
    return result;
  }
  override async signOnlyTransaction(): Promise<ccc.Transaction> { throw new Error('Tests never sign or send transactions.'); }
}
function wallet(cells: ccc.Cell[]) { const client = new FakeClient(cells); return { client, signer: new FakeSigner(client) }; }

for (const value of [0n, 255n, 256n, MAX_COUNT]) {
  test(`u64 round trip ${value}`, () => {
    const hex = encodeCount(value);
    assert.equal(ccc.bytesFrom(hex).length, 8);
    assert.equal(decodeCount(hex), value);
  });
}
test('u64 uses little-endian bytes', () => {
  assert.equal(encodeCount(255n), '0xff00000000000000');
  assert.equal(encodeCount(256n), '0x0001000000000000');
  assert.equal(decodeCount('0x0102030405060708'), 0x0807060504030201n);
});
for (const size of [7, 9]) test(`rejects ${size} bytes`, () => assert.throws(() => decodeCount(new Uint8Array(size)), /exactly 8/));
for (const value of [-1n, 1n << 64n]) test(`rejects count ${value}`, () => assert.throws(() => encodeCount(value), /u64/));
test('type script args have the exact VM/code/hash type/id layout', () => {
  assert.equal(type.codeHash, deployment.vm.codeHash);
  assert.equal(type.hashType, deployment.vm.hashType);
  assert.equal(type.args, `0x0000${'55'.repeat(32)}02${'77'.repeat(32)}`);
  assert.equal(ccc.bytesFrom(type.args).length, 67);
  assert.throws(() => counterTypeScript(deployment, '0x12'), /32 bytes/);
});

async function completed(tx: ccc.Transaction, client: FakeClient) {
  const fee = await tx.getFee(client as unknown as ccc.Client);
  assert.ok(fee > 0n);
  assert.ok(fee >= tx.estimateFee(1000n));
  assert.ok(tx.outputs.some((output) => !output.type && output.lock.eq(lock)), 'returns plain change to wallet');
  for (const code of [deployment.vm, deployment.counter]) assert.ok(tx.cellDeps.some((actual) => actual.eq(code.cellDep)));
  assert.ok(tx.cellDeps.some((actual) => actual.eq(dep('88'))), 'wallet lock dependency is prepared');
  assert.equal(tx.outputs.length, tx.outputsData.length);
  for (const [index, output] of tx.outputs.entries()) assert.ok(output.capacity >= ccc.CellOutput.from({ lock: output.lock, type: output.type }, tx.outputsData[index]).capacity);
}

test('create computes the ID from the completed first input and actual output index', async () => {
  // First plain cell covers the counter but not change. Fees force another input.
  const { signer, client } = wallet([cell(1, 99n), cell(2, undefined, 210_00000000n), cell(3)]);
  const tx = await buildCreate(signer, deployment);
  const index = tx.outputs.findIndex((output) => output.type !== undefined);
  assert.equal(tx.inputs.length, 2);
  assert.ok(tx.inputs[0].previousOutput.eq(client.cells[1].outPoint));
  // Independently serialize the type-ID preimage: since(u64 LE), outpoint,
  // and transaction-wide output index(u64 LE), then CKB-personalized Blake2b.
  const first = tx.inputs[0];
  const preimage = ccc.bytesConcat(ccc.numLeToBytes(first.since, 8), first.previousOutput.toBytes(), ccc.numLeToBytes(index, 8));
  const expectedId = new ccc.HasherCkb().update(preimage).digest();
  assert.equal(tx.outputs[index].type!.args.slice(72), expectedId.slice(2));
  assert.equal(tx.outputsData[index], '0x0000000000000000');
  assert.ok(tx.outputs[index].lock.eq(lock));
  assert.ok(client.filters.every((filter) => JSON.stringify(filter) === JSON.stringify(PLAIN_CELLS)));
  await completed(tx, client);
});

test('increment keeps lock, type and capacity and adds exactly one', async () => {
  const original = cell(1, 255n, 700_00000000n);
  const { signer, client } = wallet([original, cell(2, 32n), cell(3)]);
  const tx = await buildIncrement(signer, deployment, original);
  const output = tx.outputs.find((output) => output.type?.eq(type))!;
  assert.ok(output.lock.eq(original.cellOutput.lock));
  assert.ok(output.type!.eq(original.cellOutput.type!));
  assert.equal(output.capacity, original.cellOutput.capacity);
  assert.equal(decodeCount(tx.outputsData[tx.outputs.indexOf(output)]), 256n);
  assert.equal(decodeCount(original.outputData), 255n, 'input is not mutated');
  assert.deepEqual(tx.inputs.filter((input) => input.cellOutput?.type).map((input) => input.previousOutput.toBytes()), [original.outPoint.toBytes()]);
  await completed(tx, client);
});

test('create uses a nonzero output index when wallet preparation inserts an output', async () => {
  const { client } = wallet([cell(1), cell(2)]);
  const marker = ccc.Script.from({ ...lock, args: '0xabcd' });
  class InsertingSigner extends FakeSigner {
    override async prepareTransaction(tx: ccc.TransactionLike): Promise<ccc.Transaction> {
      const prepared = await super.prepareTransaction(tx);
      if (!prepared.outputs.some((output) => output.lock.eq(marker))) {
        prepared.outputs.unshift(ccc.CellOutput.from({ lock: marker, capacity: 100_00000000n }));
        prepared.outputsData.unshift('0x');
      }
      return prepared;
    }
  }
  const tx = await buildCreate(new InsertingSigner(client), deployment);
  const index = tx.outputs.findIndex((output) => output.type !== undefined);
  assert.equal(index, 1);
  const preimage = ccc.bytesConcat(ccc.numLeToBytes(tx.inputs[0].since, 8), tx.inputs[0].previousOutput.toBytes(), ccc.numLeToBytes(1, 8));
  assert.equal(tx.outputs[index].type!.args.slice(72), new ccc.HasherCkb().update(preimage).digest().slice(2));
  await completed(tx, client);
});

test('increment at u64 maximum refuses before collecting fees', async () => {
  const original = cell(1, MAX_COUNT);
  const { signer, client } = wallet([original, cell(2)]);
  await assert.rejects(buildIncrement(signer, deployment, original), /maximum/);
  assert.equal(client.filters.length, 0);
});

test('destroy produces no counter output and returns the released capacity less fees', async () => {
  const original = cell(1, 7n);
  const { signer, client } = wallet([original, cell(2, 99n)]);
  const tx = await buildDestroy(signer, deployment, original);
  assert.equal(tx.inputs.length, 1);
  assert.ok(tx.outputs.every((output) => !output.type));
  assert.equal(tx.getOutputsCapacity() + await tx.getFee(client as unknown as ccc.Client), original.cellOutput.capacity);
  await completed(tx, client);
});

test('a wallet with plain cells and counters never uses a counter for fees', async () => {
  const other = cell(1, 80n);
  const target = cell(2, 4n);
  for (const action of ['create', 'increment', 'destroy'] as const) {
    const { signer, client } = wallet([other, target, cell(3), cell(4)]);
    const tx = action === 'create' ? await buildCreate(signer, deployment) : action === 'increment' ? await buildIncrement(signer, deployment, target) : await buildDestroy(signer, deployment, target);
    assert.ok(!tx.inputs.some((input) => input.previousOutput.eq(other.outPoint)));
    const typedInputs = tx.inputs.filter((input) => input.cellOutput?.type);
    assert.equal(typedInputs.length, action === 'create' ? 0 : 1);
    if (typedInputs.length) assert.ok(typedInputs[0].previousOutput.eq(target.outPoint));
    assert.ok(client.filters.every((filter) => JSON.stringify(filter) === JSON.stringify(PLAIN_CELLS)));
  }
});

test('counter-only wallets report insufficient capacity instead of spending a counter', async () => {
  const { signer } = wallet([cell(1, 0n), cell(2, 9n)]);
  await assert.rejects(buildCreate(signer, deployment), ccc.ErrorTransactionInsufficientCapacity);
  await assert.rejects(buildIncrement(signer, deployment, cell(1, 0n)), ccc.ErrorTransactionInsufficientCapacity);
});

test('data-bearing untyped code cells are excluded from ordinary fee selection', async () => {
  const codeCell = cell(1);
  codeCell.outputData = '0xdeadbeef';
  const { signer, client } = wallet([codeCell, cell(2), cell(3, 7n)]);
  const tx = await buildCreate(signer, deployment);
  assert.ok(tx.inputs.every((input) => !input.previousOutput.eq(codeCell.outPoint)));
  await completed(tx, client);
});

test('listCounters selects the exact deployment and owner lock', async () => {
  const match = cell(1, 12n);
  const differentCode = cell(2, 3n);
  differentCode.cellOutput.type = counterTypeScript({ ...deployment, counter: { ...deployment.counter, codeHash: hash('99') } }, hash('77'));
  const differentLock = cell(3, 4n);
  differentLock.cellOutput.lock = ccc.Script.from({ ...lock, args: '0x1234' });
  const badArgs = cell(4, 1n); badArgs.cellOutput.type!.args += '00';
  const client = new FakeClient([match, differentCode, differentLock, badArgs, cell(5)]);
  assert.deepEqual(await listCounters(client as unknown as Pick<ccc.Client, 'findCells'>, deployment, lock), [match]);
});

test('builders reject a foreign deployment and non-testnet client', async () => {
  const { signer, client } = wallet([cell(1)]);
  await assert.rejects(buildIncrement(signer, deployment, cell(1)), /does not match/);
  client.addressPrefix = 'ckb';
  await assert.rejects(buildCreate(signer, deployment), /Wrong network/);
});

test('deployment configuration stays disabled until counter deployment is supplied', () => {
  assert.equal(readDeployment({ ...config, counter: null }), undefined);
  assert.ok(readDeployment(config));
  assert.ok(readDeployment(deployment));
  assert.throws(() => readDeployment({ ...deployment, network: 'mainnet' }), /Wrong network/);
  assert.throws(() => readDeployment({ ...deployment, counter: { ...deployment.counter, codeHash: '0x12' } }), /Invalid/);
});
