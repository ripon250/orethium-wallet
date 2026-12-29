// Opt-in hardware check on a temporary, isolated four-validator Devnet.
// No production RPC, wallet, pairing file or pre-existing ledger is used.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtempDisposableSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {promisify} from 'node:util';
import {verifyTx} from '../../../ledger/signatures.mjs';
import {miningChallenge,validProof} from '../../../ledger/mining.mjs';
import {Orethium,generateEnvelopeWallet,signTx} from '../../../sdk/index.mjs';
import {start} from '../../../server.mjs';

if (!process.argv[2]) throw Error('Provide the locally built oth-gpu executable path');
const cli = resolve(process.argv[2]);
const run = promisify(execFile);
const temp = mkdtempDisposableSync(join(tmpdir(), 'oth-gpu-check-'));
let server;
try {
  server = await start({
    dir: join(temp.path, 'node'), port: 0, testnetPort: 0,
    password: randomBytes(32).toString('hex'), hybridValidators: 4,
  });
  const rpc = new Orethium(server.url);
  const {network, genesis, validatorSuite} = await rpc.status();
  assert(genesis);
  assert.equal(validatorSuite, 4);
  const owner = generateEnvelopeWallet(4);
  await rpc.faucet(owner.address);
  const {id, token} = await rpc.request('mining/session', {op:'open', from:owner.address});
  const path = join(temp.path, 'pair.json');
  writeFileSync(path, JSON.stringify({
    format:'OTH-PAIR-1', from:owner.address, network, port:Number(new URL(server.url).port), token,
  }), {mode:0o600, flag:'wx'});
  const scan = (pin, start) => run(cli, ['paired', path, pin, String(start), '65536'],
    {windowsHide:true, timeout:30_000});
  await assert.rejects(scan('0'.repeat(64), 0), /pin mismatch/);
  let hit;
  for (let i = 0; i < 128; ++i) {
    const {stdout, stderr} = await scan(genesis, i * 65536);
    assert(!stdout.includes(token) && !stderr.includes(token));
    const report = JSON.parse(stdout);
    if (report.submitted) {
      hit = report;
      break;
    }
    assert.equal(report.solution, null);
  }
  assert(hit, 'No valid proof in the bounded Devnet rehearsal');
  assert.equal((await rpc.account(owner.address)).nonce, 0);
  const {job, solution} = await rpc.request('mining/session', {op:'poll',id,claims:0,earned:0});
  assert.equal(solution, hit.solution);
  assert(job);
  assert.equal(job.from, owner.address);
  assert.equal(job.network, network);
  assert(validProof(miningChallenge(network, owner.address, job.nonce, job.epoch), solution, job.networkBits ?? 18));
  const signed = signTx(owner, job.nonce, {type:'mine', network, epoch:job.epoch, solution});
  assert(verifyTx(signed));
  const before = await rpc.account(owner.address);
  const reward = (await rpc.status()).emission.reward;
  assert(reward > 0);
  await rpc.submit([signed]);
  const after = await rpc.account(owner.address);
  assert.equal(after.balance, before.balance + reward);
  assert.equal(after.mined, reward);
  const block = await rpc.block((await rpc.status()).height);
  assert.equal(block.votes.length, 4);
  assert.equal(block.txs[0].id, signed.id);
  await rpc.request('mining/session', {op:'close', id});
  await assert.rejects(scan(genesis, 0));
  console.log('PASS • Hardware GPU → paired wallet → Suite 04 claim → four votes → exact credit. Revoked pairing refused.');
} finally {
  try {
    if (server) await server.close();
  } finally {
    temp.remove();
  }
}
