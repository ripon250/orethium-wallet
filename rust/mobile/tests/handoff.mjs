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
  ['CLAIM MINING REWARD FOR THIS ACCOUNT', {type:'mine',epoch:0,solution:234567}],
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
  ['CLAIM MATURED ESCROW', {type:'claimEscrow',id}],
  ['REFUND EXPIRED ESCROW', {type:'refundEscrow',id}],
  ['CLAIM VESTED STREAM BALANCE', {type:'claimStream',id}],
  ['REFUND EXPIRED MILESTONE', {type:'refundMilestone',id}],
  ['CANCEL LIMIT ORDER', {type:'cancelOrder',id}],
  ['REVOKE AGENT GRANT', {type:'revoke',id}],
  ['REVOKE FEE SPONSORSHIP', {type:'revokeSponsor',id}],
  ['CANCEL DELAYED PAYMENT', {type:'shieldCancel',id}],
  ['VETO EMERGENCY RECOVERY', {type:'shieldVeto',id}],
  ['RETIRE STANDBY KEY', {type:'shieldRetire',id}],
  ['REVOKE FILE CERTIFICATE', {type:'revokeFile',id}],

  ['VOTE YES ON PROPOSAL', {type:'vote',id,yes:true}],
  ['VOTE NO ON STAKE-WEIGHTED CHANGE', {type:'voteChange',id,yes:false}],
  ['ADD SHIELD CONTACT', {type:'shieldAdd',to}],
  ['REMOVE SHIELD CONTACT', {type:'shieldRemove',to}],
  ['RESERVE 1.100001 OTH FOR DELAYED PAYMENT', {type:'shieldSend',to,amount:1_100_001,delayMs:30_000}],
  ['CREATE ESCROW FOR 1 OTH', {type:'createEscrow',to,amount:1_000_000,unlockAt:1_900_000_000_000,expiresAt:1_900_000_010_000}],
  ['LOCK ISSUED TOKEN  O2', {type:'lockToken',symbol:'O2',amount:100,unlockAt:1_900_000_000_000}],
]);
assert.equal(new Set(operations.map(([,action])=>action.type)).size,31);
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
