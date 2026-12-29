// Read only the public result emitted by the binding tests.
import assert from 'node:assert/strict';
import { authenticatedSigner, keyVersion, verifyTx } from '../../../ledger/signatures.mjs';

let text = '';
for await (const input of process.stdin) {
  text += input.toString('ascii');
  if (text.length > 65538) throw new Error('Oversized test response');
}
const tx = JSON.parse(text);
assert.equal(tx.nonce, 3);
assert.equal(tx.action.amount, 1100001);
assert.equal(keyVersion(tx.publicKey), 4);
assert.equal(authenticatedSigner(tx), tx.from);
for (const offset of [1, 3310]) {
  const signature = Buffer.from(tx.signature, 'base64');
  signature[offset] ^= 1;
  assert.equal(verifyTx({ ...tx, signature: signature.toString('base64') }), false);
}
console.log('Native Suite 04 transfer accepted. Both single-component edits rejected.');
