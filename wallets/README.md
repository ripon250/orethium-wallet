# Orethium offline wallet · 0.11.0

Use these clients with local test OTH only. The same bundled wallet runs in a Chromium extension, on a standalone HTML page and inside the Android and iPhone shells. It has no node access. The separate Orethium website reads balances, checks the sender's next nonce, simulates transfers and submits them after confirmation.

## Verify build 23 before signing

Keep the original encrypted backup separate. Compare the downloaded file with the signed catalog using a trusted checkout and its independently confirmed key pin. From the full source root run `node tools/verify-downloads.mjs ../downloads Orethium-Wallet-0.11.0-extension.zip`. Supply your own download folder, the exact file name and the matching `Orethium-0.11.0-Builds.json` in that folder. For an Android update verify build code 23 and the same local signing identity before installing over an existing wallet. Never uninstall your only copy to resolve a certificate conflict.

After an update, open the offline client and compare the full mixed-case receiving address with your verified backup. Check that a new wallet shows Hybrid 04. If another tab changes the encrypted record while you are signing, the client locks and discards the pending review. Unlock the intended wallet and review a fresh request.

## Choose the right backup

New wallets require two signatures for every transfer. Existing backups preserve their original keys. A transfer request cannot select a signing algorithm.

| Encrypted format | Restore option | Signing policy |
|---|---|---|
| `OTH-LOCAL-2-4` | Restore Hybrid 04 backup | Issued for new wallets and recovery phrases. Both ML-DSA-65 and SLH-DSA-SHA2-192f must sign. |
| `OTH-LOCAL-2-3` | Restore Hybrid 03 or legacy backup | Existing hybrid wallet with both ML-DSA-65 and SLH-DSA-SHA2-128s. |
| `OTH-LOCAL-1` | Restore Hybrid 03 or legacy backup | Original ML-DSA-65 wallet. The 04 committee rejects single-signature transfers. |

The shared encrypted format also works in the [matching web wallet](http://127.0.0.1:19748/wallet). Use a trusted offline device for an offline key. This client excludes tagged single-algorithm formats 01 and 02 and the [independent savings key](http://127.0.0.1:19748/security/safe). Generating a new wallet leaves any prior funds at the original address.

## Open a wallet

| Client | Setup |
|---|---|
| Chrome or Edge | Extract the extension ZIP, open `chrome://extensions` or `edge://extensions`, enable Developer mode and use Load unpacked on the directory containing `manifest.json`. From the source tree select `wallets/extension`. Pin the extension for access to its popup. |
| Standalone | Extract the offline ZIP and open `index.html`, or open `wallets/extension/ui/index.html` from source, in a browser with Web Crypto and local storage. File-origin storage can vary by browser or path. Export a backup before moving the files. |
| Android | The test APK is signed with a local debug certificate. It targets API 36 and requires API 28 or later with a current system WebView. The only permission is USE_BIOMETRIC. |
| iPhone | The source ZIP includes `wallets/ios/Orethium.xcodeproj`, `wallets/extension/ui` and the `rust/mobile` bindings. Keep these together. Build the Orethium target with Xcode on macOS, select an iOS 16+ simulator or configure your own signing team for a device. |

Each portable client holds one local vault. Use a fresh profile or device to import another wallet, keeping the original installation and its backup. The web wallet supports multiple accounts. Choose **Create wallet**, set a unique password of at least 12 characters, then open **Encrypted backup**. Copy or save the encrypted JSON and keep the password separately. Use **Restore backup** on a fresh client with that JSON and password. The same encrypted file works across clients. A backup does not contain the password. Clearing browser storage, uninstalling an extension or removing the Android app can destroy the only local copy. The iOS Keychain item may survive reinstallation on the same device.

## Device protection and payment requests

On a supported Android 11+ device, export the encrypted backup first and verify that you can restore it elsewhere. Select **Device protection**, confirm your wallet password and authorize the hardware prompt. The app wraps your password-encrypted backup using an Android Keystore AES-GCM key requiring a strong biometric for each use. It requires hardware enforcement and will refuse enrollment without it. Device protection applies to this installation. An independently stored backup still works with its password. Changing biometric enrollment, resetting the device lock or losing the Keystore key can prevent access permanently. Restore a verified backup on a fresh install in that case. The app never needs your biometric data. See the Android guides to [authentication prompts](https://developer.android.com/identity/sign-in/biometric-auth) and [authentication requirements](https://developer.android.com/reference/android/security/keystore/KeyGenParameterSpec.Builder).

The iOS source requires device-owner authentication with Face ID, Touch ID or the device passcode before showing the wallet on launch and after backgrounding. Set a device passcode before opening this build. On both platforms, signing still requires the wallet password and both hybrid signatures for a current wallet. The hardware protects access to the stored backup or app. The hybrid signing keys operate in application memory.

Under **Receive**, choose **Create payment request**. Enter the network ID from a trusted node, amount and unique reference. Send the public JSON file to the payer for [Connect](http://127.0.0.1:19748/connect). The request expires in one hour. Mobile users can copy the text to a JSON file. A request is unsigned and provides no proof of payment or ownership. Verify the destination and amount independently.

## Recovery and private key handling

| Goal | Web wallet | Portable wallet |
|---|---|---|
| Start a wallet with words | Choose **New phrase**, or open **Create wallet** and choose **Use recovery words**. | Choose **New phrase** from the empty wallet. |
| Recover with words | Choose **Restore phrase** on the locked screen, or open **Manage keys**. | Choose **Restore words** on a fresh client. |
| Recover with a raw signing key | Choose **Import private key**. | Choose **Import private key** on a fresh client. |
| Export a raw signing key | Unlock, open **Manage keys**, then select **Export private key**. | Unlock and select **Export private key**. |
| View available balances | Unlock to follow local updates, or select **View balances** for a public address. | Import a public snapshot with **Import balances**. |

**Treat a recovery phrase and an OTHSK1 private key as complete access to that signing address.** Create a fresh test wallet for this project. Never use recovery material from another wallet, website, exchange or production chain. Work privately on a trusted installation. Prefer encrypted backups whenever possible.

1. Choose 12 or 24 words. The app uses cryptographic randomness. Record the phrase offline and preserve the order. Re-enter it in full, then choose an independent password of 12 to 256 characters. The phrase is shown once. Leaving the sensitive screen or allowing it to time out cancels setup.
2. On recovery, a new device password protects the same address. Comparing the entire address with an independent record is essential. Different valid phrases can open different wallets. In the web wallet, successful recovery replaces the local encrypted entry for the matching address. Existing backup files keep their original passwords.
3. The default **Create wallet** flow uses a fresh random signing seed. Its encrypted backup or a private key export is required for recovery. A phrase cannot be generated retrospectively for an existing wallet. Neither route stores recovery words. Password loss cannot be reversed by support.
4. Plaintext private export requires a second password check and explicit risk acknowledgement. It exports a hybrid signing seed in **OTHSK1** format. Keep the entire string, including the address. All parts are case-sensitive. Anyone with this key can re-encrypt it under a new password. The app provides no automatic clipboard or disk export of plaintext.
5. A wallet with a rotated controller, multisignature funds or a separate protected savings key can require additional authorizations. A backup restores the matching signing key. It does not restore other signers or their permissions.

## Balances and activity

The [web wallet](http://127.0.0.1:19748/wallet) follows the selected node over its event stream with a polling fallback. Its unlocked view includes available OTH, staked OTH, issued tokens, locked token units, rewards and recent actions. A token row links to its Explorer entry and supports a reviewed transfer. During review or an open dialog, updates wait until the dialog closes.

For the network-isolated desktop, Android, iOS or extension wallet, choose **View balances** or **Balances** in the web wallet and enter the portable wallet's public address. Copy the resulting JSON to **Import balances** on that device. Desktop and extension clients also support file selection. This exchange requires no private data. The snapshot contains the network ID, address, height, block hash, available and staked atomic OTH balances, and pairs of issued token symbols and available atomic balances. It omits locked units and is limited to 12,000 characters. Values have six decimal places on display. The portable wallet validates the format and matching address. It has no independent source of truth for these amounts. Snapshots are unsigned, can be stale or fabricated and are cleared on lock. Confirm with a trusted live node before signing. They are never used as signing instructions.

## Make a transfer

1. Choose **Receive** to share the public QR or copy the complete mixed-case OTH address. Letter case is significant. Fund it using the local test network before sending.
2. On the network computer, open [Wallet handoff](http://127.0.0.1:19748/handoff). Enter the sender, recipient, amount and optional public memo. Copy or download the unsigned request.
3. In the offline wallet select **Transfer** and paste the request. Desktop clients also accept a JSON file. Alternatively choose **Enter manually** and supply the exact network ID and next nonce shown by the node. One OTH is 1,000,000 atomic units.
4. Verify the full sender, recipient, network ID, amount, nonce and memo using your own trusted node. Confirm with the wallet password. The wallet signs one transfer and returns JSON. A signature alone cannot move the balance without submission.
5. Transfer only that signed JSON to the Handoff page. Use **Verify and simulate**, review the result again, then **Submit signed transfer**. Check the resulting transaction on the explorer. If a nonce becomes stale, inspect committed history before preparing a fresh request.

The mobile shells exchange JSON using explicit copy and paste. A Hybrid 04 packet is about 55 KB. The native clipboard bridges allow 65,536 bytes. Use a trusted local transfer method that preserves the entire payload. Anyone who obtains it can submit the transfer. The QR represents the public address only. Never put a password, private key or encrypted wallet backup into Handoff.

## What is protected

- A new random-key wallet splits 104 random bytes into 32 bytes for ML-DSA and 72 for SLH-DSA. The shared browser library signs the same transaction bytes with both keys. The public bundle is 2,001 bytes and the signature bundle is 38,974 bytes. Both start with `04`, followed by ML-DSA and then SLH-DSA. Both keys share one device and one password.
- The encrypted seed uses AES-256-GCM with a fresh 12-byte IV and PBKDF2-HMAC-SHA-256 with 600,000 iterations and a fresh 16-byte salt. Authenticated additional data binds the signing suite. Restore re-derives the public address and rejects a mismatch.
- The browser stores only the encrypted vault in local storage. Android stores it in private preferences with backups and device transfers disabled. iOS stores it in a non-synchronizing, device-only Keychain item available while unlocked. The native bridges have no operation to retrieve a plaintext seed.
- The UI drops its working signing key after each sensitive operation, asks for the password again before signing and locks after two idle minutes or when hidden. JavaScript runtimes cannot guarantee removal of every transient copy from memory.
- The extension has no host permissions or content scripts. The Android app has no internet permission, blocks network loads and accepts only bundled resources. The iOS shell uses a nonpersistent WebView, a local file URL, restricted navigation and an app-switcher cover. All clients block network connections through a content security policy.
- Mobile clipboard exports are explicit. Android marks copied text sensitive and iOS requests device-local pasteboard storage with a two-minute expiry. Clipboard managers may still retain sensitive text. Keep exported material under your control.

The browser extension supports the twelve Suite 04 requests listed below from the original account. The separate Rust encrypted handoff supports 31 operations including mining claims. See rust/mobile/README.md in the full source. Older formats remain limited to direct OTH transfers. Smart-contract calls, sponsored transactions, adding spending authority, recovery by another address and approving multisignature payments remain excluded. Checksums detect errors but do not prove identity. Network IDs bind signed actions to one installation. These local prototypes have not been independently audited.

## Implement key recovery in another wallet

Orethium uses [BIP-39](https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki) for English mnemonic encoding and its 64-byte seed. The [scure library](https://github.com/paulmillr/scure-bip39) validates the English word list and checksum. A 12-word phrase carries 128 bits of starting entropy. A 24-word phrase carries 256 bits. Prefer 24 words for the larger starting entropy. Expanding a seed cannot increase that entropy. Neither option guarantees protection against future cryptographic failures.

1. Accept only 12 or 24 English words. Normalize NFKD, lowercase and join words with single ASCII spaces. Validate the checksum. Derive the BIP-39 seed using the empty BIP-39 passphrase. The separate device password only encrypts local storage.
2. Apply [RFC 5869 HKDF](https://www.rfc-editor.org/rfc/rfc5869) with SHA-512, the 64-byte seed as input keying material, UTF-8 salt `OTH/v1/BIP39`, UTF-8 info `orethium-local-1/wallet/04/0` and output length 104 bytes. Both domain strings are literal with no trailing NUL. This is Orethium's specific derivation for a single address. It uses no BIP-32 or EVM derivation path.
3. Use the first 32 bytes as the ML-DSA-65 key generation seed and the remaining 72 bytes as the SLH-DSA-SHA2-192f seed. Follow the [envelope and address rules](https://github.com/ripon250/orethium/blob/v0.11.0-dev.23/ledger/ENVELOPES.md) for suite 04. See [browser source](https://github.com/ripon250/orethium/blob/v0.11.0-dev.23/client/browser.js) for the reference implementation and the [known-answer test](https://github.com/ripon250/orethium/blob/v0.11.0-dev.23/test/wallet-recovery.test.mjs) for the exact expected address. Never fund a test vector.
4. The plaintext format is `OTHSK1.<suite>.<seed>.<address>`. Suite is the literal string `03` or `04`. The seed is the 80-byte or 104-byte combined signing seed respectively, encoded in unpadded canonical base64url. Regenerate the full public address and reject any mismatch. The address comparison catches transcription errors. It does not authenticate the supplier.
5. Keep all key derivation local. Never pass passwords, phrases or private keys to RPC or Explorer. Signatures are domain-separated by transaction or message type. Validate the intended network ID and destination on a trusted device before approval.

## Native confirmation

The request builder supports direct and multi-recipient OTH payments. Developers can also prepare one of the following typed `OTH-REQUEST-1` actions for the original Suite 04 signer. Every action requires the full lowercase hexadecimal network ID. The signed JSON contains a single transaction.

- **Payments** support `transfer` and `multiTransfer`. Review every destination, amount, shared public memo and total. Batches support 1–64 unique recipients and exclude the sender.
- **Staking** supports `stake`, `unstake` and `claimRewards`. Verify the seat on the current committee, the amount and the direction. A claim requests all available rewards.
- **Assets** support `sendToken`, `revokeToken`, `unlockToken` and `transferNft`. Review raw token units, spender, allowance revision, lock or issuance transaction ID and recipient as applicable.
- **Cancellations** support `cancelPayment`, `cancelRotation` and `cancelRecovery`. Verify the pending request first. Rotation and recovery cancellations keep the existing controller.

The encrypted backup and order together must fit in 8,192 UTF-8 bytes including the JSON array delimiters. Each reply is limited to 65,536 bytes. The complete input contract is in the source checkout under `rust/mobile/README.md`.

On Android and iOS, use **Transfer** from a Hybrid 04 account. Paste a supported handoff request or prepare a direct transfer manually. **Review on device** opens a second, native confirmation. Check the entire recipient, network, nonce, amount and memo against a trusted node. The offline wallet does not know your available funds or active spending rules. Enter the wallet password in that native prompt. A cancellation, lock, invalid encrypted backup or missing Rust library stops the request. There is no automatic fallback signer.

The browser extension and standalone page sign in JavaScript. Device creation, unlock, backup, restore and historical wallet formats still use the bundled interface. Each Suite 04 mobile signing approval decrypts the encrypted backup again inside Rust. Only the public order and signed JSON cross the transfer bridge. The dialog never broadcasts. Use disposable test accounts and review the signed result on your own node.

## Developer notes

The shared assets already exist in `extension/ui`. Rebuild them from the Orethium project root with `npm ci` followed by `node wallets/build.mjs`. The optional `--icons` switch uses a local Chromium browser to render the Orethium mark into application icons. The Android and iOS projects reference the same directory, so keep the relative paths intact.

For Android install the Rust targets `aarch64-linux-android` and `x86_64-linux-android`, a current Android NDK and cargo-ndk. From the full source root, build the two native libraries before assembling the APK.

```sh
cd rust/mobile
cargo ndk -t arm64-v8a -t x86_64 -p 28 -o ../../wallets/android/app/build/othLibs rustc --locked --release --features android --lib --crate-type cdylib -- -C link-arg=-Wl,-z,max-page-size=16384
```

The Android app loads `liboth_wallet.so` only from its own installation. Verify both native ABIs and 16 KiB load segment alignment in the finished APK. Open the `wallets/android` directory in Android Studio with JDK 17, Android SDK 36 and a Gradle version compatible with Android Gradle Plugin 8.11.1. Build the app's debug variant. Android Studio generates a separate debug certificate. Preserve a verified encrypted backup before replacing an app signed with another certificate.

The iOS source package includes an ARM64 device archive and the Swift binding. To rebuild or use a simulator, start at the full source root. Replace the target with `aarch64-apple-ios-sim` for an Apple silicon simulator or `x86_64-apple-ios` for an Intel simulator.

```sh
rustup target add aarch64-apple-ios
cargo rustc --manifest-path rust/mobile/Cargo.toml --release --locked --target-dir rust/mobile/target --target aarch64-apple-ios --lib --crate-type staticlib
```

For the cross-client test, use Node.js 24.21+ and a Chromium build supporting development extensions. The default Playwright browser channel is Chromium. From the full Orethium source root, run the following commands.

```sh
npx playwright-core install chromium --no-shell
node wallets/smoke.mjs
```

The test uses a disposable Chromium profile and four fresh Hybrid 04 validators. It creates a wallet, decodes the receiving QR, signs and submits a website-prepared transfer and restores the backup in the standalone UI for a manual transfer. It checks both older backup formats, invalid passwords, tampered backups and signatures, replay, missing network IDs and attempts to override the suite. The recipient ends with 2.000003 test OTH after two Hybrid 04 transfers and one Hybrid 03 transfer.

The 0.8 Android debug APK upgraded an existing 0.6 test wallet in a disposable API 35 emulator. Its lock screen retained the same Hybrid 04 vault. Native recovery and transfer paths were not re-tested there. Use `node --test test/wallet-recovery.test.mjs` to reproduce the mnemonic and private-key checks, and `node tools/wallet-ui.mjs` for the web and standalone round trips, issued token transfer, balance snapshot and event-driven update checks. See `evidence/wallets.json` in the full project for recorded results. Physical devices, iOS compilation, Edge-specific behavior and store publication remain unverified.

## Native Rust portal

Use a fresh disposable Suite 04 vault for the local Rust network. The portal creates an encrypted browser backup, accepts a compatible backup file, displays holdings from a pinned replica and signs transfers and staking actions in the browser. Confirm the genesis first. The command and service boundaries are in docs/PORTAL-23.md. A balance belongs to one ledger even when an address is reused.

A mining approval binds the claimant, next nonce, network, epoch and proof. It cannot approve a payment. Check both the claim and the separate recipient list when reviewing a pool settlement. Protect private pairing files. Android qualification checks and iOS capture protection do not replace real hardware validation or publisher signing.
