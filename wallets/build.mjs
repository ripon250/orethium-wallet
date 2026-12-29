import { qrBundle } from '../tools/qr-bundle.mjs'
// Rebuild the static UI from the checkout's browser wallet primitives.
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { readFile, copyFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
const path = (name) => fileURLToPath(new URL(name,import.meta.url))
await mkdir(path('extension/ui'), {recursive:true})
await build({
  plugins:[qrBundle],entryPoints:[path('app.js')],bundle:true,format:'iife',platform:'browser',
  loader:{'.svg':'text'},target:['chrome100','safari16'], minify:true,
  outfile:path('extension/ui/wallet.js')
})
for(const f of ['plex-400.woff2','plex-700.woff2','OFL.txt']) {
  await copyFile(path('../web/fonts/'+f),path('extension/ui/'+f))
}
await copyFile(path('../web/assets/oth.png'),path('extension/ui/oth.png'))
await copyFile(path('../web/assets/mark.svg'),path('extension/ui/mark.svg'))
await copyFile(path('../THIRD-PARTY.txt'),path('extension/ui/THIRD-PARTY.txt'))
if(process.argv.includes('--icons')){
  const mark=(await readFile(path('extension/ui/oth.png'))).toString('base64')
  const browser=await chromium.launch({channel:process.env.OTH_CHROME || 'chrome',headless:true})
  try {
    const page=await browser.newPage({offline:true})
    /** @type {[number, string][]} */
    const icons = [
      [16,'extension/icons/16.png'], [48,'extension/icons/48.png'], [128,'extension/icons/128.png'],
      [192,'android/app/src/main/res/drawable-nodpi/oth.png'],
      [1024,'ios/Assets.xcassets/AppIcon.appiconset/AppIcon.png']
    ]
    for (const [size,file] of icons) {
      await mkdir(dirname(path(file)),{recursive:true})
      await page.setViewportSize({width:size,height:size})
      await page.setContent('<style>body{background:#101629;margin:0;display:grid;height:100vh;place-items:center}img{width:94%}</style><img alt="" src="data:image/png;base64,'+mark+'">')
      await page.locator('img').evaluate(el=>{
        if (!(el instanceof HTMLImageElement)) throw Error('Missing wallet icon')
        return el.decode()
      })
      await page.screenshot({path:path(file)})
    }
  } finally { await browser.close() }
}
console.log('Offline UI ready in wallets/extension/ui')
