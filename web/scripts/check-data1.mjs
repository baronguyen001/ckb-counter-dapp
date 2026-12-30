// Optional, offline compatibility check using the existing sibling contract tools.
// Run from web/: node scripts/check-data1.mjs. No wallet or network is involved.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const contractRequire = createRequire(new URL('../../contract/package.json', import.meta.url));
const { Resource, Verifier, DEFAULT_SCRIPT_ALWAYS_SUCCESS, DEFAULT_SCRIPT_CKB_JS_VM } = contractRequire('ckb-testtool');
const { Transaction, hexFrom, hashTypeId, hashTypeToBytes } = contractRequire('@ckb-ccc/core');

const resource = Resource.default();
const tx = Transaction.default();
const vm = resource.deployCell(hexFrom(readFileSync(DEFAULT_SCRIPT_CKB_JS_VM)), tx, false);
const lock = resource.deployCell(hexFrom(readFileSync(DEFAULT_SCRIPT_ALWAYS_SUCCESS)), tx, false);
const contract = resource.deployCell(hexFrom(readFileSync(new URL('../../contract/dist/counter.bc', import.meta.url))), tx, false);
contract.hashType = 'data1';
tx.inputs.push(Resource.createCellInput(resource.mockCell(lock)));
const id = hashTypeId(tx.inputs[0], 0);
const type = vm.clone();
type.args = `0x0000${contract.codeHash.slice(2)}${hexFrom(hashTypeToBytes(contract.hashType)).slice(2)}${id.slice(2)}`;
tx.outputs.push(Resource.createCellOutput(lock, type));
tx.outputsData.push('0x0000000000000000');
await Verifier.from(resource, tx).verifySuccess();
console.log('Offline ckb-js-vm verification passed: counter bytecode loaded with data1.');
