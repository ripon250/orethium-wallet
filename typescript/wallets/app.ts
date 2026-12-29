/// <reference path="./platform.d.ts" />
import { createWallet, sign, qr, unlock, validAddress, importPrivateSeed, exportPrivateSeed, recoverPhrase, normalizePhrase, newRecoveryPhrase } from '../client/browser.js'
import { parseEnvelope } from '../web/envelope.js'
type Vault = Parameters<typeof unlock>[0]
type Snapshot = {network:string;tip:string;available:number;staked:number;height:number;tokens:[string,number][]}
type Prompt = {resolve:(text:string)=>void;reject:(reason:Error)=>void}
import type { Handoff } from '../web/portable.js'
import { readRequest, readHandoff } from '../web/portable.js'
import lockIcon from 'lucide-static/icons/lock-keyhole.svg'
import copyIcon from 'lucide-static/icons/copy.svg'
import arrowIcon from 'lucide-static/icons/arrow-up-right.svg'
import qrIcon from 'lucide-static/icons/qr-code.svg'
import backIcon from 'lucide-static/icons/arrow-left.svg'
import keyIcon from 'lucide-static/icons/key-round.svg'
import saveIcon from 'lucide-static/icons/download.svg'

const $ = (id: string) => document.getElementById(id)!
function field(id:string) {
  const element = $(id)
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
    throw Error('Missing wallet field '+id)
  }
  return element
}
function submitButton(form: HTMLFormElement) {
  const button=form.querySelector('button[type=submit]')
  if (!(button instanceof HTMLButtonElement)) throw Error('Missing wallet submit button')
  return button
}
const main = $('view')
const storeKey = 'orethium/offline/v1'
const ios = window.webkit?.messageHandlers?.oth
const android = window.OthNative
const mobile = !!(ios || android)
const chain = 'orethium-local-1'
// A request cannot select a signing suite. Only an authenticated backup can
// reopen an older wallet. New keys always use the current two-key format.
const current = 4
const policies = new Map([
  ['OTH-LOCAL-2-4', {tag:4, label:'Hybrid 04', description:'ML-DSA-65 + SLH-DSA-SHA2-192f'}],
  ['OTH-LOCAL-2-3', {tag:3, label:'Hybrid 03', description:'ML-DSA-65 + SLH-DSA-SHA2-128s'}],
  ['OTH-LOCAL-1', {tag:undefined, label:'Legacy only', description:'Single ML-DSA-65 signature'}]
])
const bytes = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0))
function activeVault(){
  if (!vault) throw Error('Wallet locked.')
  return vault
}
const policy = () => policies.get(activeVault().format)!
function suiteBadge() {
  const {tag,label,description} = policy()
  return '<div class="suite'+(!tag?' legacy':'')+'"><b>'+label+'</b><span>'+description+'</span></div>' +
    (!tag ? '<p class="caution">Legacy networks only. This key cannot sign for a hybrid account.</p>' : '')
}
function validateVault(item: Vault) {
  check(item && Object.keys(item).sort().join(',')==='address,data,format,iv,salt' &&
    Object.values(item).every(v=>typeof v==='string') && policies.has(item.format),
    'Choose a complete encrypted Hybrid 04, Hybrid 03 or legacy OTH backup.')
  return item
}
function assertWallet(item: Vault,wallet: Awaited<ReturnType<typeof unlock>>) {
  const tag = policies.get(item.format)!.tag
  check(wallet.algorithm===tag,'The key and wallet format differ.')
  if(tag) parseEnvelope(bytes(wallet.publicKey),'publicKey',tag)
}
async function openVault(item: Vault,pass: string) {
  const wallet = await unlock(item,pass)
  try {
    assertWallet(item,wallet)
    return wallet
  } catch (e) {
    wallet.secretKey.fill(0)
    throw e
  }
}
const btn = (id: string,label: string,icon='',cls='') =>
  '<button type="button" id="'+id+'" class="'+cls+'">'+icon+label+'</button>'
const password = (id: string,label: string) => '<label>'+label+'<input type="password" id="'+id+'" required maxlength="256" autocomplete="off" autocapitalize="off" spellcheck="false"></label>'
const head = (title: string,text: string) => '<h1>'+title+'</h1><p>'+text+'</p>'
const hero = '<div class="solar"><img src="oth.png" alt=""></div>'
const input = (id: string, label: string, lines=4) => '<label>'+label+'<textarea id="'+id+'" rows="'+lines+'" maxlength="12000" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" required></textarea></label>'
// Imported data and signing details never become part of a page template.
function line(name: string,value: unknown) {
  const pair=document.createElement('div')
  pair.className='pair'
  const label=document.createElement('small')
  label.textContent=name
  const detail=document.createElement('div')
  detail.className='key break'
  detail.textContent=String(value)
  pair.append(label,detail)
  return pair
}
const fmt = (n: number) => String(Math.floor(n / 1e6)) + (n % 1e6 ? '.' + String(n % 1e6).padStart(6, '0').replace(/0+$/, '') : '')
let vault: Vault|null, timer: ReturnType<typeof setTimeout>, epoch = 0, unlocked = false, busy = false, snapshot: Snapshot|null = null
let loading=true, storageError='', readSequence=0, storageRecord: string|null=null
const wrapped = () => !!android?.protectedVault?.()
let sequence = 0, pending: (Prompt&{request:number})|null, approval: (Prompt&{id:number})|null
// The device supplies its own encrypted backup. No password, decrypted seed or
// signing key crosses this bridge. Native review is mandatory on Suite 04 mobile.
function cancelApproval() {
  if (!approval) return
  const active=approval
  approval=null
  active.reject(Error('Transfer approval canceled.'))
  if (android) android.cancelTransfer(active.id)
  else if (ios) void ios.postMessage({op:'cancelTransfer'}).catch(()=>{})
}
if (android) window.addEventListener('message', event=>{
  if(!approval || typeof event.data!=='string' || event.data.length>65548)return
  const prefix='OTH:'+approval.id+':'
  if(!event.data.startsWith(prefix))return
  approval.resolve(event.data.slice(prefix.length))
})
async function nativeTransfer(order:Handoff) {
  check(!approval && !document.hidden,'Unlock the app to review this transfer.')
  const id=++sequence
  try {
    const raw=await new Promise<string>((resolve,reject)=>{
      approval={id,resolve,reject}
      const text=JSON.stringify(order)
      if(android)android.reviewTransfer(id,text)
      else ios!.postMessage({op:'reviewTransfer',text}).then(resolve,reject)
    })
    check(raw && typeof raw==='string' && new TextEncoder().encode(raw).length<=65536,
      'Transfer canceled or rejected by the device.')
    const result=JSON.parse(raw)
    const tx=result?.txs?.[0]
    check(result?.format==='OTH-SIGNED-1' && result.chainId===chain && result.txs.length===1 &&
      tx?.from===order.from && tx.chainId===chain && tx.nonce===order.nonce &&
      Object.keys(tx).sort().join(',')==='action,chainId,from,id,nonce,publicKey,signature' &&
      Object.keys(tx.action).length===Object.keys(order.action).length &&
      JSON.stringify(readHandoff({...order,action:tx.action},order.from,validAddress,true))===JSON.stringify(order),
      'Device returned a different transfer.')
    parseEnvelope(bytes(tx.publicKey),'publicKey',current)
    parseEnvelope(bytes(tx.signature),'signature',current)
    return raw
  } finally {
    if(approval?.id===id)approval=null
  }
}
function biometric(enroll: boolean) {
  check(!pending && android?.biometric,'Wait for the device prompt to finish.')
  return new Promise<string>((resolve,reject)=>{
    const request=++sequence
    pending={request,reject,resolve}
    try { android!.biometric(request,enroll) }
    catch { pending=null; reject(Error('Device protection unavailable.')) }
  })
}
window.othVaultResult=(id,text)=>{
  if(pending?.request!==id)return
  const intent=pending
  pending=null
  if(!text || document.hidden)intent.reject(Error('Biometric check canceled or unavailable. A protected vault needs the original biometric enrollment.'))
  else intent.resolve(text)
}
if (location.protocol === 'chrome-extension:' && !location.search) document.body.classList.add('popup')
$('lock').innerHTML = lockIcon
function fail(message:string) {
  $('error').textContent = message
  $('error').hidden = false
  $('error').scrollIntoView({block:'nearest'})
}
function check(value: unknown,message: string) { if (!value) throw Error(message) }
async function readVault() {
  if (android) return android.load()
  if (ios) return ios.postMessage({op:'load'})
  return localStorage.getItem(storeKey)
}
async function store(value: Vault,alive: ()=>boolean) {
  const text = JSON.stringify(value)
  if (android) check(android.save(text), 'Device storage failed.')
  else if (ios) check(await ios.postMessage({op:'save',text}), 'Device storage failed.')
  else {
    const persist=()=>{
      check(alive(),'Wallet locked.')
      check(localStorage.getItem(storeKey)===null,'Another wallet already exists. Reopen the app.')
      localStorage.setItem(storeKey,text)
    }
    // Two independent extension pages can both finish setup at once.
    if(navigator.locks) await navigator.locks.request(storeKey,persist)
    else persist()
  }
  check(await readVault() === text, 'Vault could not be saved.')
  if(!mobile)storageRecord=text
}
function resetTimer() {
  clearTimeout(timer)
  if (unlocked || main.querySelector('[data-sensitive]') || Array.from(main.getElementsByTagName('input')).some(control=>control.type==='password' && control.value.length>0) ||
      (vault && wrapped())) timer = setTimeout(lock, 120000)
}
function lock() {
  epoch++
  cancelApproval()
  if(android?.lockTransfer)android.lockTransfer()
  unlocked = false
  busy = false
  clearTimeout(timer)
  snapshot=null
  if(pending)pending.reject(Error('Wallet locked.'))
  pending=null
  if(wrapped()) vault=null
  landing()
}
window.othLock = lock
$('lock').onclick = lock
document.addEventListener('visibilitychange', () => { if (document.hidden) lock() })
window.addEventListener('pagehide',lock)
document.addEventListener('pointerdown',resetTimer)
document.addEventListener('keydown',resetTimer)
document.addEventListener('input',resetTimer)
// Only application-authored markup and bundled icons go into the template.
function page(markup:string,back?:()=>void) {
  $('error').hidden = true
  $('lock').hidden = !unlocked
  const frame=document.createElement('template')
  frame.innerHTML = (back ? btn('back','Back',backIcon,'text back') : '')+markup
  main.replaceChildren(frame.content)
  if (back) $('back').onclick = back
  resetTimer()
  window.scrollTo(0,0)
}
async function copy(button: HTMLElement,value: string) {
  try {
    if (android) check(android.copy(value), 'Unable to copy.')
    else if (ios) await ios.postMessage({op:'copy',text:value})
    else await navigator.clipboard.writeText(value)
    const children=Array.from(button.childNodes)
    button.textContent='Copied'
    setTimeout(()=>{if(button.isConnected)button.replaceChildren(...children)},1300)
  } catch { fail('Select the text and copy it manually.') }
}
function form(fn: (alive:()=>boolean)=>unknown) {
  const target=main.querySelector('form')!
  target.onsubmit=async event=>{
    event.preventDefault()
    if(busy)return
    busy=true
    const token=epoch
    const submit=submitButton(target)
    if(submit.disabled){busy=false;return}
    // Changing a selected backup during asynchronous validation can show
    // one file while another is saved. Freeze the reviewed inputs only.
    const fields=Array.from(target.elements)
      .filter(element=>element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
      .filter(element=>element.matches(':enabled'))
    for(const field of fields)field.disabled=true
    submit.disabled=true
    const label=submit.textContent
    submit.textContent='Working…'
    $('error').hidden=true
    // Storage events can be delayed by the event queue and never fire in the
    // writer's own document. Check again before using a decrypted wallet.
    const alive=()=>token===epoch && target.isConnected && currentVault()
    try { if(alive())await fn(alive) }
    catch(e){ if(alive()) fail((e instanceof Error ? e.message : String(e)) || 'Operation failed.') }
    finally {
      if(token===epoch)busy=false
      for(const field of fields)field.disabled=false
      submit.disabled=false
      submit.textContent=label
    }
  }
}
function landing() {
  if(loading||storageError){
    page(head('Wallet storage',loading?'Checking this device…':'Preserve the original data. Use a verified backup on a fresh profile if needed.'))
    if(storageError)fail(storageError)
    return
  }
  if (!vault && wrapped()) {
    page(hero+head('Device protection','Use your enrolled biometric to access the encrypted backup. Your wallet password is also required.')+
      '<form><button class="primary" type="submit">Verify biometrics</button><small>Changed your biometrics? Restore an independent backup on a fresh installation.</small></form>')
    form(async alive=>{
      const sealed=await biometric(false)
      if(!alive()) return
      const next=validateVault(parseJSON(sealed))
      check(validAddress(next.address),'Invalid protected vault.')
      vault=next
      landing()
    })
    return
  }
  if (!vault) {
    page(hero+head('Your offline wallet','Use two signatures for every new OTH transfer. Both keys stay on this device.')+
      '<div class="stack">'+btn('create','Create wallet',keyIcon,'primary')+
      '<div class="row">'+btn('words','New phrase',keyIcon)+btn('recover','Restore words')+'</div>'+
      btn('restore','Restore Hybrid 04 backup')+btn('private','Import private key')+
      btn('previous','Restore Hybrid 03 or legacy backup','','text')+'</div>')
    $('create').onclick=()=>setup(false)
    $('restore').onclick=()=>setup(true)
    $('previous').onclick=()=>setup(true,true)
    $('words').onclick=words
    $('recover').onclick=()=>recover(false)
    $('private').onclick=()=>recover(true)
    return
  }
  page(hero+head('Welcome back','Unlock your local wallet to receive test OTH or sign a transfer.')+
    '<form>'+suiteBadge()+'<div class="key break" id="lockedAddress"></div>'+password('password','Wallet password')+
    '<button type="submit" class="primary">Unlock wallet</button></form>')
  $('lockedAddress').textContent=activeVault().address
  form(async alive=>{
    const pass=field('password').value
    field('password').value=''
    const wallet=await openVault(activeVault(),pass)
    wallet.secretKey.fill(0)
    if(alive()) home()
  })
}
function protect() {
  const ready=android!.canProtect()
  page(head('Device protection',ready?
    'Add a second lock using Android Keystore. Changing enrolled biometrics or your device lock may permanently prevent access on this device. The separate wallet password remains required.':
    'A hardware-backed Android 11 or newer device with strong biometrics enrolled is required. Your encrypted wallet is still password protected.')+
    (ready?'<form>'+password('password','Confirm wallet password')+
      '<label class="confirm"><input type="checkbox" required>I verified an independent encrypted backup and stored its password separately.</label>'+
      '<button type="submit" class="primary">Enable biometric lock</button></form>':''),home)
  if(!ready)return
  form(async alive=>{
    const pass=field('password').value
    field('password').value=''
    const wallet=await openVault(activeVault(),pass)
    wallet.secretKey.fill(0)
    if(!alive())return
    const result=await biometric(true)
    if(wrapped())lock()
    else check(result==='protected' && wrapped(),'Device lock unavailable.')
  })
}
function words(){
  page(head('Recovery words','Generate a new wallet in private. Record every word on paper in order. Anyone with your words can sign.')+
    '<div class="stack"><div class="row">'+btn('words12','12 words')+btn('words24','24 words','','primary')+
    '</div><small>24 words provide more randomness. The device password is separate from your phrase.</small></div>',landing)
  for(const n of [12,24]) $('words'+n).onclick=()=>{
    const phrase=newRecoveryPhrase(n)
    page(head('Write down your words','Shown once. Leaving this screen or two minutes of inactivity cancels setup.')+
      '<ol translate="no" data-sensitive id="wordsList"></ol>'+
      '<div class="stack">'+btn('recorded','I recorded every word',keyIcon,'primary')+'</div>',landing)
    for (const word of phrase.split(' ')) {
      const item=document.createElement('li')
      item.textContent=word
      $('wordsList').append(item)
    }
    $('recorded').onclick=()=>recover(false,phrase)
  }
}
function recover(isKey: boolean,expected=''){
  page(head(isKey?'Import private key':expected?'Check your backup':'Restore from words',
    'Use Orethium test keys only. A unique password of at least 12 characters protects this device. Your recovery words will not be saved.')+
    '<form data-sensitive>'+password('material',isKey?'OTHSK1 private key':expected?'Re-enter your phrase':'12 or 24 words in order')+
    password('password','New password')+password('confirm','Confirm password')+
    '<button type="submit" class="primary">'+(expected?'Create wallet':'Restore wallet')+'</button></form>',landing)
  field('material').maxLength=320
  form(async alive=>{
    const pass=field('password').value, raw=field('material').value
    check(pass===field('confirm').value,'Passwords do not match.')
    if(expected)check(normalizePhrase(raw)===expected,'The phrase does not match. Check each word.')
    main.querySelector('form')!.reset()
    const {wallet,vault:next}=await (isKey?importPrivateSeed(raw,pass):recoverPhrase(raw,pass))
    try {
      assertWallet(validateVault(next),wallet)
      if(!alive())return
      check(!(await readVault()),'A wallet already exists. Reopen the app to unlock it.')
      if(!alive())return
      await store(next,alive)
      vault=next
      if(alive())home()
      else lock()
    } finally {wallet.secretKey.fill(0)}
  })
}
function showPrivate(){
  page(head('Export private key','This key is unencrypted. Anyone with a copy controls this address. Use an encrypted backup whenever possible.')+
    '<form data-sensitive>'+password('password','Re-enter password')+
    '<label class="confirm"><input required type="checkbox">I am in private and understand the risk.</label>'+
    '<button type="submit" class="primary">Reveal private key</button></form>',home)
  form(async alive=>{
    const pass=field('password').value
    field('password').value=''
    const key=await exportPrivateSeed(activeVault(),pass)
    if(!alive())return
    page(head('Private signing key','Never share this key. Close this screen as soon as you have recorded it.')+
      '<div class="stack" data-sensitive><textarea translate="no" readonly spellcheck="false" id="plain" rows="7" aria-label="Private signing key"></textarea>'+
      btn('done','Done',lockIcon,'primary')+'</div>',home)
    field('plain').value=key
    $('done').onclick=home
  })
}
function loadBalances(){
  page(head('Import balances','In the online wallet, choose View balances and enter this public address. Copy the resulting snapshot. Balances are unverified and never authorize a transaction.')+
    '<form>'+input('json','Public balance snapshot')+fileInput()+'<button type="submit" class="primary">View snapshot</button></form>',home)
  attachFile()
  form(()=>{
    const report=parseJSON(field('json').value)
    const amount=(n: number)=>Number.isSafeInteger(n)&&n>=0
    const validHash=(v: unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
    const seen=new Set()
    check(report?.format==='OTH-BALANCES-1' && report.address===activeVault().address && validHash(report.network) &&
      validHash(report.tip) && amount(report.height) && amount(report.available) && amount(report.staked) &&
      Array.isArray(report.tokens) && report.tokens.every((t: unknown)=>Array.isArray(t)&&t.length===2&&
        typeof t[0]==='string' && /^[A-Z][A-Z0-9]{1,11}$/.test(t[0])&&t[0]!=='OTH'&&amount(t[1])&&
        !seen.has(t[0])&&seen.add(t[0])), 'Check the balance snapshot and address.')
    snapshot=report
    home()
  })
}
function balances(){
  if(!snapshot)return btn('balances','Import balances',saveIcon)
  return '<div class="panel"><div class="eyebrow" id="snapshotHeight"></div>'+
    btn('balances','Refresh snapshot',saveIcon)+'</div>'
}
function fillBalances(){
  if(!snapshot)return
  $('snapshotHeight').textContent='Unverified snapshot · #'+snapshot.height
  $('balances').before(line('Available OTH',fmt(snapshot.available)),line('Staked OTH',fmt(snapshot.staked)),
    ...snapshot.tokens.map(([symbol,n])=>line(symbol,fmt(n))),
    line('Network',snapshot.network),line('Block hash',snapshot.tip))
}
function parseJSON(text:string) {
  check(text.length <= 12000,'JSON exceeds the 12,000 character limit.')
  try { return JSON.parse(text) } catch { throw Error('Paste complete JSON or select the original file.') }
}
function fileInput() {
  return mobile ? '' : '<label>Or choose a JSON file<input id="file" type="file" accept=".json,application/json"></label>'
}
function attachFile() {
  const picker=$('file') as HTMLInputElement
  if(!picker)return
  if(!(picker instanceof HTMLInputElement) || picker.type!=='file')throw Error('Missing wallet file picker')
  const field=$('json')
  if(!(field instanceof HTMLTextAreaElement) || !field.form)throw Error('Missing wallet import field')
  const submit=submitButton(field.form)
  picker.onchange=async()=>{
    const file=picker.files![0]
    if(!file)return
    // Never leave another backup, snapshot or transfer selected on a failed read.
    field.value=''
    picker.disabled=field.readOnly=submit.disabled=true
    try{
      check(file.size<=16000,'File too large.')
      const text=await file.text()
      if(!field.isConnected)return
      check(text.length<=field.maxLength,'JSON exceeds the 12,000 character limit.')
      field.value=text
      $('error').hidden=true
    } catch(e) { if(field.isConnected)fail((e instanceof Error ? e.message : String(e))) }
    finally {
      picker.value=''
      picker.disabled=field.readOnly=submit.disabled=false
    }
  }
}
function setup(restore: boolean,previous=false) {
  page(head(previous?'Restore older keys':restore?'Restore Hybrid 04':'Create Hybrid 04',restore?
    (previous?'Use OTH-LOCAL-2-3 or OTH-LOCAL-1. Your address keeps its original signing scheme. Legacy keys work only on older networks.':
      'Use an encrypted OTH-LOCAL-2-4 backup and its original password.'):
    'Use at least 12 characters. This creates an encrypted key without a phrase. For words, go back and choose New phrase.')+
    '<form data-sensitive>'+(restore ? input('json','Encrypted backup')+fileInput() : '')+
    password('password','Wallet password')+(restore?'':password('confirm','Confirm password'))+
    '<button type="submit" class="primary">'+(restore?'Restore and unlock':'Create encrypted wallet')+'</button>'+
    '<small>Keep a secure copy of your backup. A lost password cannot be recovered here.</small></form>',landing)
  attachFile()
  form(async alive=>{
    const pass=field('password').value
    if(!restore) {
      check(pass.length>=12,'Use at least 12 characters.')
      check(pass===field('confirm').value,'Passwords do not match.')
    }
    let next
    if(restore){
      const candidate=validateVault(parseJSON(field('json').value))
      check((policies.get(candidate.format)!.tag===current)!==previous,
        previous?'Use Restore Hybrid 04 backup.':'Use the separate older backup option.')
      const wallet=await openVault(candidate,pass)
      wallet.secretKey.fill(0)
      next={...candidate,address:wallet.address}
    } else {
      const result=await createWallet(pass,current)
      try {
        next=validateVault(result.vault)
        check(policies.get(next.format)!.tag===current,'Hybrid 04 keys required.')
        assertWallet(next,result.wallet)
      } finally { result.wallet.secretKey.fill(0) }
    }
    if(!alive())return
    check(!(await readVault()),'A vault already exists. Reopen the wallet to unlock it.')
    if(!alive())return
    await store(next,alive)
    vault=next
    if(alive()) home()
    else lock()
  })
}
function home() {
  unlocked=true
  page('<div class="hero"><div class="bar">My address'+btn('copy','',copyIcon,'round')+'</div>'+
    '<div id="address" class="address"></div>'+suiteBadge()+'</div>'+
    '<div class="stack"><div class="row">'+btn('receive','Receive',qrIcon)+btn('send','Transfer',arrowIcon,'primary')+'</div>'+
    '<div class="panel"><div class="eyebrow">Offline signing</div><h2>From wallet to node</h2>'+
    '<p>Prepare a request on the local Handoff page. Review it here, then return the signed JSON to that page for submission.</p></div>'+
    balances()+btn('backup','Encrypted backup',keyIcon)+(policy().tag?btn('reveal','Export private key',lockIcon):'')+
    (android?.biometric?(wrapped()?'<div class="suite"><b>Biometric</b> Hardware lock active</div>':btn('protect','Device protection',lockIcon)):'')+
    '<small>Track live activity in Explorer. This device locks after two idle minutes.</small></div>')
  $('address').textContent=activeVault().address
  fillBalances()
  $('copy').setAttribute('aria-label','Copy address')
  $('copy').onclick=()=>copy($('copy'),activeVault().address)
  $('receive').onclick=receive
  $('send').onclick=request
  $('backup').onclick=()=>{if(currentVault())output(true,JSON.stringify(vault))}
  $('balances').onclick=loadBalances
  if($('reveal'))$('reveal').onclick=showPrivate
  if($('protect'))$('protect').onclick=protect
}
function receive() {
  page(head('Receive OTH','Share this public address exactly as shown. Letter case matters.')+
    '<img class="qr" id="qr" alt="Receiving address QR"><div class="panel key address" id="receivingAddress"></div>'+
    '<div class="stack">'+btn('copy','Copy address',copyIcon,'primary')+btn('invoice','Create payment request',qrIcon)+'</div>',home)
  $('receivingAddress').textContent=activeVault().address
  $('invoice').onclick=invoice
  const image=$('qr')
  if(!(image instanceof HTMLImageElement))throw Error('Missing address QR')
  qr(activeVault().address).then(src=>{if(image.isConnected)image.src=src}).catch(()=>{
    if(image.isConnected)fail('Use the displayed address. QR generation failed.')
  })
  $('copy').onclick=()=>copy($('copy'),activeVault().address)
}
function invoice() {
  page(head('Request OTH','Create a public request for Connect. It expires in one hour. Confirm the network ID on your own node and use a fresh reference.')+
    '<form>'+input('network','Network ID',2)+
    '<label>Amount in OTH<input id="amount" inputmode="decimal" required placeholder="0.00"></label>'+
    '<label>Reference<input id="reference" required minlength="4" maxlength="48" autocomplete="off" spellcheck="false"></label>'+
    '<button type="submit" class="primary">Create request</button></form>',receive)
  field('reference').value='oth-'+Array.from(crypto.getRandomValues(new Uint8Array(10)),b=>b.toString(16).padStart(2,'0')).join('')
  form(()=>{
    const raw=field('amount').value.trim()
    check(/^\d{1,10}(\.\d{1,6})?$/.test(raw),'Use up to six decimal places.')
    const [whole,fraction='']=raw.split('.')
    const request={format:'OTH-PAY-1',to:activeVault().address,network:field('network').value.trim(),
      amount:Number(whole)*1e6+Number(fraction.padEnd(6,'0')),reference:field('reference').value.trim(),expiresAt:Date.now()+3600000}
    readRequest(request,request.network,validAddress)
    const text=JSON.stringify(request)
    page(head('Payment request','Share this unsigned JSON with the payer. Open the file in Connect to inspect the request before paying.')+
      '<div class="stack"><div class="panel" id="invoiceDetails"></div>'+
      '<textarea aria-label="Payment request" rows="4" id="invoiceJson" readonly spellcheck="false"></textarea>'+
      btn('copy','Copy JSON',copyIcon,'primary')+(mobile?'':btn('save','Save JSON file',saveIcon))+btn('done','Done')+'</div>',receive)
    $('invoiceDetails').append(line('Recipient',request.to),line('Amount',fmt(request.amount)+' OTH'),
      line('Reference',request.reference),line('Valid until',new Date(request.expiresAt).toISOString()))
    field('invoiceJson').value=text
    $('copy').onclick=()=>copy($('copy'),text)
    if(!mobile)$('save').onclick=()=>download(text,'OTH-'+request.reference+'.json')
    $('done').onclick=home
  })
}
function request() {
  page(head('Transfer OTH','Paste an OTH-REQUEST-1 from Handoff. You will see the full transfer before signing.')+
    '<form>'+input('json','Unsigned request',5)+fileInput()+
    '<button type="submit" class="primary">Review request</button>'+btn('manual','Enter manually')+'</form>',home)
  attachFile()
  $('manual').onclick=manual
  form(()=>review(parseJSON(field('json').value)))
}
function manual() {
  page(head('New transfer','Copy the network ID and next account nonce from your own local Handoff page.')+
    '<form>'+input('to','Recipient address',2)+
    '<div class="row"><label>Amount in OTH<input id="amount" inputmode="decimal" required placeholder="0.00"></label>'+
    '<label>Next nonce<input id="nonce" inputmode="numeric" required placeholder="1"></label></div>'+
    input('network','Network ID',2)+'<label>Memo (optional)<input id="memo" maxlength="120" autocomplete="off"></label>'+
    '<button type="submit" class="primary">Review transfer</button></form>',request)
  form(()=>{
    const amount=field('amount').value.trim(),nonce=field('nonce').value.trim()
    check(/^\d{1,10}(\.\d{1,6})?$/.test(amount),'Use up to six decimal places.')
    check(/^[1-9][0-9]*$/.test(nonce),'Enter the next positive integer nonce.')
    const [whole,fraction='']=amount.split('.')
    review({format:'OTH-REQUEST-1',chainId:chain,from:activeVault().address,nonce:Number(nonce),
      action:{type:'transfer',to:field('to').value.trim(),amount:Number(whole)*1e6+Number(fraction.padEnd(6,'0')),
        network:field('network').value.trim(),memo:field('memo').value}})
  })
}
function review(req:unknown) {
  const order=readHandoff(req,activeVault().address,validAddress,policy().tag===current)
  const {nonce,action}=order
  const native=mobile && policy().tag===current
  page('<div class="eyebrow">Review action</div><h1 id="transferAmount"></h1>'+
    '<p>Check all fields and the network against a trusted local node. The wallet cannot verify balances offline.</p>'+
    '<form><div class="panel">'+btn('copyNet','Copy network ID',copyIcon,'text')+
    '</div>'+suiteBadge()+
    (native?'<p>Check the full details again in the device prompt. Enter your password there to approve both signatures.</p>':password('confirm','Confirm wallet password'))+
    '<button type="submit" class="primary">'+(native?'Review on device':'Sign action')+'</button>'+btn('cancel','Cancel')+'</form>',request)
  const details=[line('From',order.from),line('Network ID',action.network),line('Next nonce',nonce)]
  let heading:string=action.type.replace(/([A-Z])/g,' $1')
  if(action.type==='multiTransfer'){
    const total=action.payments.reduce((sum,row)=>sum+row.amount,0)
    heading=fmt(total)+' OTH · '+action.payments.length+' recipients'
    action.payments.forEach(({amount,to},index)=>details.push(line('#'+(index+1)+' · '+fmt(amount)+' OTH',to)))
  }
  if('amount' in action){
    const amount=action.type==='sendToken'?action.amount+' atomic units':fmt(action.amount)+' OTH'
    heading=action.type==='transfer'?amount:heading+' · '+amount
  }
  if('symbol' in action)details.push(line('Issued token',action.symbol))
  if('to' in action)details.push(line('Recipient',action.to))
  if('validator' in action)details.push(line('Validator',action.validator))
  if('spender' in action)details.push(line('Spender',action.spender),line('Allowance revision',action.expected))
  if('id' in action)details.push(line('Transaction ID',action.id))
  if('memo' in action)details.push(line('Public memo',action.memo||'No memo'))
  $('transferAmount').textContent=heading
  $('copyNet').before(...details)
  $('copyNet').onclick=()=>copy($('copyNet'),action.network)
  $('cancel').onclick=()=>{cancelApproval();home()}
  form(async alive=>{
    if(native){
      const text=await nativeTransfer(order)
      if(alive())output(false,text)
      return
    }
    const pass=field('confirm').value
    field('confirm').value=''
    const wallet=await openVault(activeVault(),pass)
    try {
      if (!alive()) return
      const tx=sign(wallet,nonce,action)
      const {tag}=policy()
      if(tag) parseEnvelope(bytes(tx.signature),'signature',tag)
      const text=JSON.stringify({format:'OTH-SIGNED-1',chainId:chain,txs:[tx]})
      check(new TextEncoder().encode(text).length<=65536,'Signed transfer exceeds the handoff limit.')
      if(alive()) output(false,text)
    } finally { wallet.secretKey.fill(0) }
  })
}
function output(isBackup: boolean,text: string){
  page(head(isBackup?'Encrypted backup':'Signed transfer',isBackup?
    'Store the encrypted JSON and password separately. Anyone with both can sign as you.':
    'Awaiting submission. Copy this signed JSON to Handoff on your local node. Anyone holding it can submit this transfer.')+
    '<div class="stack">'+suiteBadge()+'<textarea id="export" rows="7" readonly spellcheck="false" aria-label="Export JSON"></textarea>'+
    btn('copy','Copy JSON',copyIcon,'primary')+(mobile?'':btn('save','Save JSON file',saveIcon))+
    btn('done','Done')+'</div>',home)
  field('export').value=text
  $('copy').onclick=()=>copy($('copy'),text)
  $('done').onclick=home
  if(!mobile)$('save').onclick=()=>download(text,'orethium-'+(isBackup?'encrypted':'signed')+'-'+Date.now()+'.json')
}
function download(text:string,name:string){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([text],{type:'application/json'}))
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
async function boot() {
  const token=++readSequence
  try {
    check(window.crypto?.subtle,'This device needs Web Crypto. Update your browser or system WebView.')
    const text=await readVault()
    if(text!==null&&!(mobile&&text==='')){
      const next=validateVault(parseJSON(text))
      check(validAddress(next.address),'Invalid saved vault. Restore the original encrypted backup on a fresh installation.')
      if(token!==readSequence)return
      if(!mobile)storageRecord=text
      vault=next
    }
  } catch(e) {
    if(token!==readSequence)return
    storageError=(e instanceof Error ? e.message : String(e)) || 'Encrypted storage unavailable.'
  }
  if(token!==readSequence)return
  loading=false
  landing()
}
function currentVault() {
  if(mobile || !vault)return true
  try {
    if(storageRecord!==null && localStorage.getItem(storeKey)===storageRecord)return true
  } catch { /* Reload below to show the storage error without retaining a signer. */ }
  reloadStorage()
  return false
}
function reloadStorage() {
  // A replaced or removed encrypted record invalidates all in-flight
  // operations. Read the latest value, even if storage events were queued.
  loading=true
  storageError=''
  storageRecord=null
  vault=null
  lock()
  void boot()
}
if(!mobile)window.addEventListener('storage',event=>{
  if(event.key!==storeKey&&event.key!==null)return
  reloadStorage()
})
boot()
