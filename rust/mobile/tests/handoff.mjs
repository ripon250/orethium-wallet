// Exercise real device adapters with the browser's encrypted format. The random
// password and encrypted fixture are disposable and travel only through stdin.
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {join, resolve} from 'node:path';
import {createWallet} from '../../../client/browser.js';
import {authenticatedSigner, generateFastWallet, keyVersion, verifyTx} from '../../../ledger/signatures.mjs';

const directory=resolve(process.argv[2]);
const classes=resolve(process.argv[3]);
const password=randomBytes(16).toString('hex');
const sender=await createWallet(password,4);
const recipient=await createWallet(randomBytes(16).toString('hex'),4);
sender.wallet.secretKey.fill(0);
recipient.wallet.secretKey.fill(0);
const to=recipient.vault.address;
const network=randomBytes(32).toString('hex');
const id=randomBytes(32).toString('hex').toUpperCase();
const payments=Array.from({length:64},()=>({to:generateFastWallet().address,amount:1}));
const operations=/** @type {const} */ ([
  ['1.100001 OTH', {type:'transfer',amount:1_100_001,to,memo:'Offline ✓'}],
  ['0.000064 OTH TOTAL', {type:'multiTransfer',payments,memo:'Maximum offline batch'}],
  ['STAKE ', {type:'stake',validator:1,amount:123}],
  ['UNSTAKE ', {type:'unstake',validator:7,amount:123}],
  ['CLAIM ALL AVAILABLE STAKING REWARDS', {type:'claimRewards'}],
  ['SEND ISSUED TOKEN  O2', {type:'sendToken',symbol:'O2',amount:100,to}],
  ['REVOKE TOKEN ALLOWANCE  O2', {type:'revokeToken',symbol:'O2',spender:to,expected:4}],
  ['RELEASE MATURED O2', {type:'unlockToken',symbol:'O2',id}],
  ['TRANSFER NFT OWNERSHIP', {type:'transferNft',id,to}],
  ['CANCEL YOUR PENDING MULTISIG PAYMENT', {type:'cancelPayment',id}],
  ['CANCEL PENDING KEY ROTATION', {type:'cancelRotation'}],
  ['CANCEL PENDING ACCOUNT RECOVERY', {type:'cancelRecovery'}],
]);
const bindings=[
  [join(directory,'BindingCheck.exe')],
  ['java','-Xss4m','-Djava.library.path='+directory,'-cp',classes,'dev.orethium.wallet.BindingCheck'],
];
for(const [expected,action] of operations){
  const order={
    format:'OTH-REQUEST-1',chainId:'orethium-local-1',from:sender.vault.address,nonce:3,
    action:{...action,network},
  };
  const json=Buffer.from(JSON.stringify([sender.vault,order]));
  assert(json.length<=8192);
  if (action.type==='multiTransfer') assert(json.length>4096);
  const bytes=Buffer.alloc(34+json.length);
  bytes.write(password,0,32,'utf8');
  bytes.writeUInt16BE(json.length,32);
  json.copy(bytes,34);
  try {
    for(const [program,...args] of bindings){
      const child=spawnSync(program,[...args,'--handoff',expected],{
        input:bytes,windowsHide:true,timeout:20000,maxBuffer:65536,
      });
      assert.equal(child.status,0,'Device binding failed for '+action.type);
      const handoff=JSON.parse(child.stdout.toString('utf8'));
      assert.equal(handoff.format,'OTH-SIGNED-1');
      assert.equal(handoff.chainId,order.chainId);
      assert.equal(handoff.txs.length,1);
      const tx=handoff.txs[0];
      assert.deepEqual(tx.action,order.action);
      assert.equal(tx.nonce,order.nonce);
      assert.equal(keyVersion(tx.publicKey),4);
      assert.equal(authenticatedSigner(tx),order.from);
      for (const offset of [1,3310]){
        const sig=Buffer.from(tx.signature,'base64');
        sig[offset]^=1;
        assert(!verifyTx({...tx,signature:sig.toString('base64')}));
      }
    }
  } finally { bytes.fill(0); }
  console.log('Verified C# and Java handoffs and both signature mutation checks for '+action.type);
}
