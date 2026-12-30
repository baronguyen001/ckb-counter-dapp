import { ccc } from '@ckb-ccc/ccc';
import config from './deployment.testnet.json';
import { readDeployment } from './config.ts';
import { buildCreate, buildIncrement, buildDestroy, decodeCount, listCounters, MAX_COUNT, type Deployment } from './counter.ts';
import { Wallet, byId, ckb, client, element, explorer, readableError, signAndSend, trackTransaction } from './ui.ts';

const deployment = readDeployment(config);
const status = byId('status');
const list = byId('counters');
const create = byId<HTMLButtonElement>('create');
const refresh = byId<HTMLButtonElement>('refresh');
let counters: ccc.Cell[] = [];
let pending = false;
let loading = false;
let armed: string | undefined;
const wallet = new Wallet(load);

byId('deployment').textContent = deployment ? 'Counter contract deployed on testnet.' : 'The contract is not deployed on testnet yet';

function render(): void {
  const disabled = pending || loading || wallet.busy || !wallet.signer || !deployment;
  create.disabled = disabled;
  refresh.disabled = pending || loading || !wallet.signer;
  byId<HTMLButtonElement>('connect').disabled = pending || loading || wallet.busy;
  list.replaceChildren();
  if (!counters.length) list.append(element('p', !wallet.signer ? 'Connect a wallet to see its counters.' : loading ? 'Loading counters…' : !deployment ? 'Counters will be available after deployment.' : 'This wallet has no counters. Create a counter with count 0.'));
  for (const cell of counters) {
    const id = cell.cellOutput.type!.args.slice(72);
    const card = element('article');
    const title = element('h3', `Counter ${id.slice(0, 8)}…${id.slice(-6)}`);
    title.title = `0x${id}`;
    card.append(title, element('p', `Count: ${decodeCount(cell.outputData)}`), element('p', `Capacity: ${ckb(cell.cellOutput.capacity)}`));
    const link = element('a', 'View cell');
    link.href = `${explorer}/transaction/${cell.outPoint.txHash}#${cell.outPoint.index}`;
    link.target = '_blank'; link.rel = 'noopener noreferrer';
    const controls = element('div'); controls.className = 'actions';
    const increment = element('button', '+1');
    increment.setAttribute('aria-label', `Increment counter ${id.slice(0, 8)}`);
    increment.disabled = disabled || decodeCount(cell.outputData) === MAX_COUNT;
    increment.onclick = () => { void transact('Increment', (signer, dep) => buildIncrement(signer, dep, cell)); };
    const key = `${cell.outPoint.txHash}:${cell.outPoint.index}`;
    const destroy = element('button', armed === key ? 'Click again to destroy' : 'Destroy');
    destroy.disabled = disabled;
    destroy.onclick = () => {
      if (armed !== key) { armed = key; render(); return; }
      void transact('Destroy', (signer, dep) => buildDestroy(signer, dep, cell));
    };
    controls.append(increment, destroy);
    card.append(link, controls);
    if (armed === key) card.append(element('p', 'Destroy this counter and return its capacity to your wallet, minus the transaction fee.'));
    if (decodeCount(cell.outputData) === MAX_COUNT) card.append(element('p', 'Maximum u64 count reached. You can still destroy this counter.'));
    list.append(card);
  }
}

async function load(): Promise<void> {
  const signer = wallet.signer;
  counters = [];
  loading = true;
  render();
  try {
    if (!signer) return;
    await wallet.assertTestnet(signer);
    await wallet.balance();
    if (!deployment) return;
    const cells = (await Promise.all((await signer.getAddressObjs()).map(({ script }) => listCounters(client, deployment, script)))).flat();
    if (wallet.signer === signer) counters = [...new Map(cells.map((cell) => [`${cell.outPoint.txHash}:${cell.outPoint.index}`, cell])).values()];
  } catch (error) {
    status.textContent = readableError(error);
  } finally { loading = false; render(); }
}

async function transact(label: string, build: (signer: ccc.Signer, dep: Deployment) => Promise<ccc.Transaction>): Promise<void> {
  if (pending || loading || !wallet.signer || !deployment) return;
  const signer = wallet.signer;
  pending = true; armed = undefined; render();
  let committed = false;
  try {
    status.textContent = `${label}: preparing transaction…`;
    await wallet.assertTestnet(signer);
    const tx = await build(signer, deployment);
    if (wallet.signer !== signer) throw new Error('Wallet changed. Reconnect before sending.');
    await wallet.assertTestnet(signer);
    status.textContent = `${label}: waiting for signature…`;
    const hash = await signAndSend(signer, tx);
    await trackTransaction(hash, status);
    committed = true;
  } catch (error) { status.append(element('p', `Failed: ${readableError(error)}`)); }
  finally {
    if (committed) await load();
    pending = false; render();
  }
}

create.onclick = () => { void transact('Create', buildCreate); };
refresh.onclick = () => { void load(); };
render();
