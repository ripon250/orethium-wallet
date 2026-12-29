import {fixtureValue} from '../tools/fixture.mjs';
// A fresh temporary Chromium profile and a separate local network are used on every run.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import qrModule from 'jsqr'
import { PNG } from 'pngjs'
import { mkdtempDisposableSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { start } from '../server.mjs'
import { Orethium } from '../sdk/index.mjs'
import { generateEnvelopeWallet, validAddress, verifyTx } from '../ledger/index.mjs'
import {createWallet,unlock} from '../client/browser.js'
import {readRequest} from '../web/portable.js'
const jsQR = typeof qrModule === 'function' ? qrModule : qrModule.default
/** @param {unknown} value @returns {asserts value is import('../sdk/index.mjs').Address} */
function assertAddress(value) { assert(validAddress(value)) }
const raw = (value)=>Buffer.from(value,'base64')
const temp=mkdtempDisposableSync(join(tmpdir(),'oth-wallet-test-'))
const folder=fileURLToPath(new URL('./extension',import.meta.url)).replace(/[\\/]$/,'')
let server, context
const noErrors=[]
try {
  server=await start({dir:join(temp.path,'chain'),port:0,hybridValidators:4})
  const api=new Orethium(server.url)
  const {network,chainId}=await api.status()
  assert.match(network,/^[a-f0-9]{64}$/)
  const {keys}=await api.request('committee')
  assert.equal(keys.length,4)
  assert(keys.every(key=>raw(key)[0]===4 && raw(key).length===2001))
  context=await chromium.launchPersistentContext(join(temp.path,'profile'),{
    headless:true, channel:process.env.OTH_CHROME || 'chromium',
    args:['--disable-extensions-except='+folder,'--load-extension='+folder,'--disable-background-networking'],
    viewport:{width:390,height:600}
  })
  const manager=context.pages()[0]
  await manager.goto('chrome://extensions/')
  const item=manager.locator('extensions-item').filter({hasText:'Orethium'}).first()
  const id=await item.getAttribute('id',{timeout:4500})
  assert(id)
  assert.match(id,/^[a-p]{32}$/)
  const p=await context.newPage()
  p.setDefaultTimeout(20000)
  p.on('pageerror',e=>noErrors.push(e.message))
  p.on('request',r=>{if(/^https?:/.test(r.url()))noErrors.push('Unexpected external request')})
  const click=(id)=>p.locator('#'+id).click()
  const write=(id,value)=>p.locator('#'+id).fill(value)
  const submit=()=>p.locator('button[type=submit]').click()
  const addr=()=>p.locator('#address').textContent()
  const shot=async (name)=>{
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow on '+name)
    if(process.env.OTH_SHOTS){
      mkdirSync(process.env.OTH_SHOTS,{recursive:true})
      await p.screenshot({path:join(process.env.OTH_SHOTS,name+'.png'),fullPage:true})
    }
  }
  const pass=randomBytes(22).toString('hex')
  await p.goto('chrome-extension://'+id+'/ui/index.html')
  await p.locator('#create').waitFor()
  await shot('extension')
  await click('create')
  await write('password',pass)
  await write('confirm',pass)
  await submit()
  const from=await addr()
  assertAddress(from)
  await shot('account')
  // A second extension view may clear or replace this profile's vault.
  // The original view must drop the current review and require another unlock.
  const peer=await context.newPage()
  await peer.goto(p.url())
  await peer.locator('#password').waitFor()
  await p.bringToFront()
  if(await p.locator('#password').isVisible()){
    await write('password',pass)
    await submit()
  }
  await click('send')
  await click('manual')
  const storageKey='orethium/offline/v1'
  const encrypted=await peer.evaluate(key=>localStorage.getItem(key),storageKey)
  assert(encrypted)
  await peer.evaluate(key=>localStorage.removeItem(key),storageKey)
  await p.locator('#create').waitFor({timeout:2500})
  assert.equal(await p.locator('#nonce').count(),0)
  await peer.evaluate(key=>localStorage.setItem(key,'false'),storageKey)
  await p.locator('#error').waitFor({timeout:2500})
  assert.equal(await p.locator('#create,#password').count(),0)
  await p.evaluate(()=>{if(!window.othLock)throw Error('Missing wallet lock');window.othLock()})
  assert.equal(await p.locator('#create,#password').count(),0)
  assert.equal(await p.evaluate(key=>localStorage.getItem(key),storageKey),'false')
  await peer.evaluate(([key,text])=>localStorage.setItem(key,text),[storageKey,encrypted])
  await p.locator('#password').waitFor({timeout:2500})
  assert.equal(await p.locator('#password').inputValue(),'')
  await peer.close()
  await write('password',pass)
  await submit()
  assert.equal(await addr(),from)
  await click('receive')
  const src=await p.locator('img#qr[src]').getAttribute('src')
  const png=PNG.sync.read(Buffer.from(fixtureValue(src).split(',')[1],'base64'))
  assert.equal(jsQR(new Uint8ClampedArray(png.data),png.width,png.height)?.data,from)
  await shot('qr')
  await click('invoice')
  await write('network',network)
  await write('amount','0.0000001')
  await submit()
  await p.locator('#error').waitFor()
  await write('amount','1.000001')
  await submit()
  const invoice=JSON.parse(await p.locator('#invoiceJson').inputValue())
  const payment=readRequest(invoice,network,validAddress)
  assert.equal(payment.to,from)
  assert.equal(payment.amount,1000001)
  assert.match(payment.reference,/^oth-[0-9a-f]{20}$/)
  await shot('invoice')
  await click('done')
  await click('backup')
  const backup=await p.locator('#export').inputValue()
  const parsed=JSON.parse(backup)
  assert.deepEqual(Object.keys(parsed).sort(),['address','data','format','iv','salt'])
  assert.equal(parsed.format,'OTH-LOCAL-2-4')
  assert.equal(raw(parsed.data).length,120)
  assert(Buffer.byteLength(backup)<=512)
  const restored=await unlock(parsed,pass)
  restored.secretKey.fill(0)
  assert.equal(restored.algorithm,4)
  assert.equal(restored.address,from)
  assert(!backup.includes(pass))
  await p.reload()
  await p.clock.install()
  await write('password',pass)
  await p.clock.fastForward(120100)
  assert.equal(await p.locator('#password').inputValue().then(value=>value.length),0,'Idle unlock must clear the entered password')
  await write('password','incorrect-credential')
  await submit()
  await p.locator('#error').waitFor()
  await write('password',pass)
  await submit()
  assert.equal(await addr(),from)
  const to=generateEnvelopeWallet(4).address
  await api.faucet(from)
  const action={type:'transfer',to,amount:1000001,memo:'Wallet <b>check</b> &amp; receipt',network}
  manager.setDefaultTimeout(20000)
  await manager.setViewportSize({width:1320,height:850})
  await manager.goto(server.url+'/handoff')
  const builder=manager.locator('form[data-op="prepare"]')
  for (const [name,value] of Object.entries({from,to,amount:'1.000001',memo:action.memo})) {
    await builder.locator('[name="'+name+'"]').fill(value)
  }
  await builder.locator('button[type=submit],button:not([type])').first().click()
  const req=JSON.parse(fixtureValue(await manager.locator('dialog .example code').textContent()))
  assert.deepEqual(req,{format:'OTH-REQUEST-1',chainId,nonce:1,from,action})
  await manager.keyboard.press('Escape')
  await p.bringToFront()
  if(await p.locator('#password').isVisible()) {
    await write('password',pass)
    await submit()
  }
  await click('send')
  await write('json',JSON.stringify(req))
  const upload=(buffer)=>p.locator('#file').setInputFiles({name:'request.json',mimeType:'application/json',buffer})
  await upload(Buffer.alloc(16001,32))
  await p.locator('#error').waitFor()
  assert.equal(await p.locator('#json').inputValue(),'','An invalid replacement must clear the previous transfer')
  await upload(Buffer.from(JSON.stringify(req)))
  await p.waitForFunction(()=>{
    const input=document.getElementById('json')
    return input instanceof HTMLTextAreaElement && !input.readOnly && input.value!==''
  })
  assert.deepEqual(JSON.parse(await p.locator('#json').inputValue()),req)
  await write('json', JSON.stringify({...req,algorithm:1}))
  await submit()
  await p.locator('#error').waitFor()
  await write('json', JSON.stringify({...req,action:{...action,network:''}}))
  await submit()
  await p.locator('#error').waitFor()
  await write('json',JSON.stringify(req))
  await submit()
  await p.locator('#confirm').waitFor()
  const memoLine=p.locator('.pair').filter({hasText:'Public memo'}).locator('.key')
  assert.equal(await memoLine.textContent(),action.memo,'Review must display the exact signed memo')
  assert.equal(await memoLine.locator('*').count(),0,'A memo must only create text')
  await shot('confirm')
  // Removing storage in the same document emits no storage event there.
  // Change it while the password operation is pending, before any signature.
  await write('confirm',pass)
  await p.evaluate(key=>{
    document.querySelector('form').requestSubmit()
    localStorage.removeItem(key)
  },storageKey)
  await p.locator('#create').waitFor()
  assert.equal(await p.locator('#export,#confirm').count(),0)
  await p.evaluate(([key,record])=>localStorage.setItem(key,record),[storageKey,backup])
  await p.reload()
  await write('password',pass)
  await submit()
  assert.equal(await addr(),from)
  await click('send')
  await write('json',JSON.stringify(req))
  await submit()
  await p.locator('#confirm').waitFor()
  await write('confirm',pass)
  await submit()
  const receipt=JSON.parse(await p.locator('#export').inputValue())
  assert.equal(receipt.format,'OTH-SIGNED-1')
  assert.equal(receipt.chainId,chainId)
  assert.equal(receipt.txs.length,1)
  const [tx]=receipt.txs
  assert.equal(tx.from,from)
  assert(verifyTx(tx))
  assert.equal(tx.publicKey,restored.publicKey)
  const publicBytes=raw(tx.publicKey),sig=raw(tx.signature)
  assert.equal(publicBytes[0],4)
  assert.equal(publicBytes.length,2001)
  assert.equal(sig[0],4)
  assert.equal(sig.length,38974)
  const relayBytes=Buffer.byteLength(JSON.stringify(receipt))
  assert(relayBytes>24576 && relayBytes<=65536)
  // A handoff is invalid if any signature or its suite differs.
  for (const index of [0,1,3310,sig.length-1]) {
    const modified=Buffer.from(sig)
    modified[index]^=1
    const damaged={...tx,signature:modified.toString('base64')}
    assert(!verifyTx(damaged))
    await assert.rejects(api.submit([damaged]))
  }
  assert(!verifyTx({...tx,signature:sig.subarray(1,3310).toString('base64')}))
  assert(!verifyTx({...tx,action:{...action,amount:1000000}}))
  assert.deepEqual(tx.action,action)
  const relay=manager.locator('form[data-op="offline"]')
  await relay.locator('textarea').fill(JSON.stringify(receipt))
  await relay.locator('button[type=submit],button:not([type])').first().click()
  await manager.locator('[data-do="submitPacket"]').click()
  for(let attempt=0;attempt<80 && !(await api.account(to)).balance;attempt++) {
    await new Promise(resolve=>setTimeout(resolve,75))
  }
  assert.equal((await api.account(to)).balance,1000001)
  await assert.rejects(api.submit(receipt.txs))
  if(await p.locator('#lock').isVisible()) await click('lock')
  await p.goto(new URL('extension/ui/index.html',import.meta.url).href)
  await p.setViewportSize({width:320,height:640})
  await p.locator('#restore').waitFor()
  await shot('mobile')
  await click('restore')
  const invalid=async (value)=>{
    await write('json',JSON.stringify(value))
    await write('password',pass)
    await submit()
    await p.locator('#error').waitFor()
    assert.equal(await p.evaluate(()=>localStorage.getItem('orethium/offline/v1')),null)
  }
  const damaged=raw(parsed.data)
  damaged[0]^=1
  await invalid({...parsed,data:damaged.toString('base64')})
  await invalid({...parsed,address:to})
  await invalid({...parsed,format:'OTH-LOCAL-2-3'})
  await invalid({...parsed,format:'OTH-LOCAL-2-1'})
  await invalid({...parsed,extra:'unknown'})
  await write('json',backup)
  await write('password',pass)
  const replacing=await p.evaluate(()=>{
    document.querySelector('form').requestSubmit()
    return ['file','json','password'].filter(id=>!document.getElementById(id)?.matches(':disabled'))
  })
  assert.deepEqual(replacing,[],'The reviewed encrypted backup must remain fixed during restore')
  assert.equal(await addr(),from)
  await click('send')
  await click('manual')
  await write('to',to)
  await write('amount','0.000001')
  await write('nonce','2')
  await write('network',network)
  const manualMemo='Local <i>note</i> &amp; transfer'
  await write('memo',manualMemo)
  await submit()
  await p.locator('#confirm').waitFor()
  assert.equal(await memoLine.textContent(),manualMemo)
  assert.equal(await memoLine.locator('*').count(),0)
  await shot('narrow-review')
  await write('confirm',pass)
  await submit()
  const manual=JSON.parse(await p.locator('#export').inputValue())
  assert.equal(manual.txs[0].action.memo,manualMemo)
  await api.submit(manual.txs)
  assert.equal((await api.account(to)).balance,1000002)
  await p.setViewportSize({width:900,height:800})
  await click('done')
  await shot('desktop')
  // Independent, fresh storage for the two older formats. A legacy key
  // still signs for a legacy mesh only, and never passes a 04 committee.
  for (const algorithm of [3,undefined]) {
    const {wallet,vault}=await createWallet(pass,algorithm)
    wallet.secretKey.fill(0)
    await p.evaluate(()=>localStorage.removeItem('orethium/offline/v1'))
    await p.reload()
    await click('restore')
    await invalid(vault)
    await click('back')
    await click('previous')
    await invalid(parsed)
    await write('json',JSON.stringify(vault))
    await write('password',pass)
    await submit()
    assert.equal(await addr(),vault.address)
    assertAddress(vault.address)
    await api.faucet(vault.address)
    await click('send')
    await write('json',JSON.stringify({...req,from:vault.address}))
    await submit()
    await write('confirm',pass)
    await submit()
    const [older]=JSON.parse(await p.locator('#export').inputValue()).txs
    assert(verifyTx(older))
    assert.equal(older.publicKey,wallet.publicKey)
    if(algorithm===3){
      assert.equal(raw(older.signature)[0],3)
      assert.equal(raw(older.signature).length,11166)
      await api.submit([older])
    }else{
      assert.equal(raw(older.signature).length,3309)
      await assert.rejects(api.submit([older]),/hybrid/i)
    }
  }
  assert.equal((await api.account(to)).balance,2000003)
  // A synthetic bridge tests the browser side of the Android lock. A real
  // hardware-backed cryptographic operation must be tested separately.
  await p.addInitScript(sealed=>{
    let wrapped=false, accepted=false
    window.OthNative={
      save:()=>false, copy:()=>false,
      lockTransfer(){},cancelTransfer(){},
      reviewTransfer(id,text){
        if (JSON.parse(text).format !== 'OTH-REQUEST-1') throw Error('Unexpected mobile request')
        window.dispatchEvent(new MessageEvent('message',{data:'OTH:'+id+':'}))
      },
      load:()=>wrapped?'':sealed, protectedVault:()=>wrapped, canProtect:()=>true,
      biometric(id,enroll){
        if(enroll)wrapped=true
        if(!window.othVaultResult)throw Error('Missing biometric callback')
        window.othVaultResult(id,enroll?'protected':accepted?sealed:'')
        accepted=true
        if(enroll)accepted=false
      }
    }
  },backup)
  await p.reload()
  await write('password',pass)
  await submit()
  await click('protect')
  await write('password',pass)
  await p.check('.confirm input')
  await submit()
  await p.locator('h1',{hasText:'Device protection'}).waitFor()
  await submit() // user canceled
  await p.locator('#error').waitFor()
  assert.equal(await p.locator('#password').count(),0)
  await submit()
  await write('password','wrong-password')
  await submit()
  await p.locator('#error').waitFor()
  await write('password',pass)
  await submit()
  assert.equal(await addr(),from)
  await click('send')
  await write('json',JSON.stringify(req))
  await submit()
  await p.getByText('Review on device',{exact:true}).waitFor()
  assert.equal(await p.locator('#confirm').count(),0,'No web signing password on mobile')
  await submit()
  await p.locator('#error').waitFor()
  assert.equal(await p.locator('#export,#confirm').count(),0,'Canceled native approval must not fall back')
  await click('lock')
  assert.equal(await p.locator('#password').count(),0)
  await p.locator('h1',{hasText:'Device protection'}).waitFor()
  assert.deepEqual(noErrors,[])
  console.log(JSON.stringify({version:'0.11.0',checkedAtUtc:new Date().toISOString(),command:'node wallets/smoke.mjs',
    scope:'Disposable local mesh with four suite 04 validators and a fresh Chromium profile',
    browser:{passed:true,clients:['Chromium MV3 unpacked extension','Standalone local HTML'],
      viewportWidths:[320,390,900],mixedCaseAddressValidated:true,receivingQrDecodedAndMatched:true,
      offlineRequestParsedByConnect:true,precisionOverflowRejected:true,
      simulatedAndroidBridge:{enrollment:true,cancellation:true,passwordStillRequired:true,relock:true,hardwareTested:false},
      encryptedVaultRestoredAcrossClients:true,incorrectPasswordRejected:true,missingNetworkRejected:true,
      alteredBackupRejected:true,unknownBackupFieldsRejected:true,backupAddressAndSuiteMismatchRejected:true,
      staleRequestClearedAfterFailedFileImport:true,reselectFileAfterError:true,
      idleUnlockCleared:true,restoreInputFrozenDuringValidation:true,
      crossTabRemovalLocks:true,removalDuringDecryptAbortsSignature:true,invalidStoredRecordPreserved:true,replacementRequiresPassword:true,
      signedHandoffBuiltVerifiedSimulatedAndSubmittedThroughWebsite:true,replayRejected:true,
      manualTransferSignedAndSubmitted:true,recipientBalanceAtomic:2000003,
      publicBundleBytes:publicBytes.length,signatureBundleBytes:sig.length,relayBytes,
      suite:'04 · ML-DSA-65 + SLH-DSA-SHA2-192f',committeeSuite:4,
      tamperedComponentsRejected:true,requestSuiteOverrideRejected:true,signatureTruncationRejected:true,
      explicitHybrid03RestoreAndSubmission:true,legacyBackupRestored:true,legacyBlockedByHybridNetwork:true,
      offlineWalletHttpRequests:0,edgeTestedSeparately:false}},null,2))
} finally {
  try {await context?.close()} finally {
    try {await server?.close()} finally {temp.remove()}
  }
}
