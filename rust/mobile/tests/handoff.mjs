// Exercise real device adapters with the browser's encrypted format. The random
// password and encrypted fixture are disposable and travel only through stdin.
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {join, resolve} from 'node:path';
import {createWallet} from '../../../client/browser.js';
import {authenticatedSigner, keyVersion, verifyTx} from '../../../ledger/signatures.mjs';

const directory=resolve(process.argv[2]);
const classes=resolve(process.argv[3]);
const password=randomBytes(16).toString('hex');
const sender=await createWallet(password,4);
const recipient=await createWallet(randomBytes(16).toString('hex'),4);
sender.wallet.secretKey.fill(0);
recipient.wallet.secretKey.fill(0);
const order={
  format:'OTH-REQUEST-1',chainId:'orethium-local-1',from:sender.vault.address,nonce:3,
  action:{type:'transfer',amount:1_100_001,to:recipient.vault.address,
    memo:'Offline ✓',network:randomBytes(32).toString('hex')},
};
const json=Buffer.from(JSON.stringify([sender.vault,order]));
const bytes=Buffer.alloc(34+json.length);
bytes.write(password,0,32,'utf8');
bytes.writeUInt16BE(json.length,32);
json.copy(bytes,34);
try {
  const cases=[
    [join(directory,'BindingCheck.exe')],
    ['java','-Xss4m','-Djava.library.path='+directory,'-cp',classes,'dev.orethium.wallet.BindingCheck'],
  ];
  for(const [program,...args] of cases){
    const child=spawnSync(program,[...args,'--handoff'],{
      input:bytes,windowsHide:true,timeout:20000,maxBuffer:65536,
    });
    assert.equal(child.status,0,'Device binding failed');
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
console.log('Encrypted browser transfer accepted through C# and Java. Review edits and either signature edit rejected.');
