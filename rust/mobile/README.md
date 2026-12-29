# Device wallet and hardware mining

These separate Rust builds keep validator service dependencies out of the mobile library and graphics drivers out of ordinary wallet builds. Use a complete source checkout. The GPU build embeds the shared shader from `web/gpu.js`. The JavaScript interop tests use the repository's Devnet, ledger, Node 24.21 or later and the usual locked npm install.

## Encrypted handoff API

Build 23 supports 31 encrypted wallet actions through `oth_handoff_v1`, `OthWallet.Handoff` for C#, and `OthWallet.handoff` for Java and Swift. The older unlocked-key API is unchanged.

1. Load the device’s own password-encrypted Suite 04 backup. Construct a JSON array containing exactly the encrypted backup and one `OTH-REQUEST-1` object. Limit the combined input to 8,192 UTF-8 bytes. Do not accept caller-selected key material in an embedded web view.
2. Call with an empty password. Split the raw result after 64 bytes. Retain those bytes as a review token and display all remaining UTF-8 text in native controls. Verify the account, network, balance, spending policy, next nonce, memo, recipient and amount separately. An offline signer cannot check any remote state.
3. On explicit approval prepend the token to the exact original bytes. Call with a fresh writable password buffer of 1 to 1,024 UTF-8 bytes. A changed request or token is rejected. PBKDF2-HMAC-SHA256 with 600,000 iterations and authenticated AES-256-GCM match the existing encrypted format. Rust checks the derived address and both signatures. The reply is an `OTH-SIGNED-1` submission document. No networking occurs in this API.
4. Erase mutable password buffers regardless of the result. Managed UI frameworks can retain temporary copies. Never log passwords, decrypted keys or raw vault inputs. Clear the review and pending result when the session ends. Only the host can ensure that a person actually approved the displayed details.

Compile the Java and C# binding checks, placing `BindingCheck.exe` beside the DLL and Java classes in a separate directory. On Windows, `node rust/mobile/tests/handoff.mjs PATH_TO_DLL_DIRECTORY PATH_TO_JAVA_CLASSES` generates fresh browser-encrypted accounts and exercises both native APIs. It covers all 31 action types, including a 64-recipient payment, and checks label prefixes, the full returned action, changed review tokens, password erasure and each independently altered signature.

### Allowed encrypted orders

Every order has exactly `format` set to `OTH-REQUEST-1`, `chainId` set to `orethium-local-1`, the original account `from`, a positive safe-integer `nonce` and an `action` object. Every action includes its `type` and the verified `network` of 64 lowercase hexadecimal characters. The table lists the remaining fields. Unknown fields and unsupported operations are rejected.

| Action | Required review |
|---|---|
| `transfer` | Check `to`, `amount` in micro-OTH and optional public `memo`. |
| `multiTransfer` | Check every `payments` entry with exactly `to` and `amount`. Compare the total, all 1–64 distinct recipients and optional shared `memo`. |
| `stake`, `unstake` | Check the direction, `amount` and numeric `validator` seat 1–7. Verify the actual roster and current seat owner independently. |
| `claimRewards` | No extra fields. The node determines the entire available reward. |
| `sendToken` | Check `symbol`, `to` and `amount` in raw atomic units. Verify the token issuer and decimals separately. |
| `revokeToken` | Check `symbol`, `spender` and the current positive allowance revision in `expected`. |
| `unlockToken` | Check `symbol` and the full lock transaction `id`. Verify maturity and amount on the node. |
| `transferNft` | Check the full issuance transaction `id` and `to`. This transfers ownership. |
| `cancelPayment` | Check `id` against the pending multisignature payment you proposed. |
| `cancelRotation`, `cancelRecovery` | No extra fields. Inspect the pending controller change on a trusted node before cancelling it. |
| `createEscrow` | Check the beneficiary `to`, micro-OTH `amount`, first claim time `unlockAt` and refund time `expiresAt`. |
| `claimEscrow`, `refundEscrow` | Match `id` to the creation transaction. Confirm the amount, beneficiary, refund address and current deadline. |
| `claimStream`, `refundMilestone` | Match `id` to the funding transaction. Check the asset and current amount available to claim or refund. |
| `cancelOrder` | Inspect the order referenced by `id`. Check the remaining reserved balance and any partial fills. |
| `revoke`, `revokeSponsor` | Check the grant or sponsorship transaction `id` and confirm whose authority will end. |
| `vote`, `voteChange` | Match `id` to the proposal. The boolean `yes` must be explicitly `true` for approval or `false` for opposition. Verify the ballot type and deadline. |
| `shieldAdd`, `shieldRemove` | Confirm the full contact address `to`. Adding it schedules trust after 24 hours. |
| `shieldSend` | Verify `to`, `amount` in micro-OTH and `delayMs` from 30,000 to 2,592,000,000 milliseconds. Execution reserves the funds. |
| `shieldCancel` | Check the delayed payment `id` and its release deadline. |
| `shieldVeto`, `shieldRetire` | Verify the recovery incident or standby nomination `id`. A veto blocks an incident. Retirement removes the standby authority. |
| `revokeFile` | Verify the certificate `id`. Revocation leaves the original record on the ledger. |
| `lockToken` | Check the issued-token `symbol`, `amount` in atomic units and `unlockAt`. Confirm decimals and maturity independently. |

`unlockAt` and `expiresAt` use positive Unix milliseconds within the JavaScript safe-integer range. Escrow expiry must follow unlock by less than 365 days. The node also checks that unlock is in the future and that the entire term measured from creation fits within 365 days. Verify those times against the intended network before signing.

Transaction IDs use 64 uppercase hexadecimal characters. Supplied amounts must be positive integers at most 1,000,000,000,000,000. The same cap applies to the sum of a batch. An omitted memo becomes an empty string. The encrypted signer has no access to balances, committee metadata, expiry times or live authorization. Review every row on a trusted display. Check the same network and simulate before submitting. A signature does not establish that execution will succeed.

## Signing a transfer with the lower-level unlocked-key API

The device API handles direct OTH transfers signed by the account's original Suite 04 key pair. Every signature includes ML-DSA-65 and SLH-DSA-SHA2-192f. The signer verifies the result before returning it. There is no generic signing endpoint, wallet server, signing key output or broadcasting method. Rotated authorities, other suites, session keys, mining and multisig workflows use their existing clients.

Use the host app's trusted native confirmation UI and protected key storage. Keep the recovery backup separate. The host must authenticate the network and check the current account state, including pending spends, before requesting approval. Treat payment links, dApp requests and RPC responses as untrusted. Derive the sender from the selected account. Enforce spending policy in the host. Never accept a caller-supplied balance, network or spending limit.

Requests and replies use UTF-8 JSON. Pass secret bytes separately in a writable, single-use buffer. Allow up to 4,096 request bytes and allocate exactly 65,536 reply bytes for the C ABI. Read only the returned length. A zero means rejection. Bindings throw on failure. Erase private buffers after every call, including exceptions. Avoid immutable strings, logs, files, environment variables, command lines and clipboard for unlocked bytes.

1. Send `{"op":"address"}` with 104 uniformly random bytes from the system random source, obtained once for a new account or unlocked from a protected vault. Existing Suite 04 browser exports are also supported as the 211 ASCII bytes of `OTHSK1.04.<seed>.<address>`. The seed is unpadded base64url. The address must match the derived public key bundle. This checks identity, and does not replace authenticated encryption of backups.
2. Send `{"op":"review","payment":{...}}` with an empty secret buffer. Use all the following payment fields with the exact spelling shown. Values below illustrate the units. Replace the placeholders with verified data.

```json
{
  "network": "<64 lowercase hexadecimal digits>",
  "from": "<sender address>",
  "to": "<recipient address>",
  "amount": 1100001,
  "confirmedSequence": 2,
  "available": 2000000,
  "limit": 1200000,
  "memo": "Local test"
}
```

3. Display the entire network ID, full case-sensitive addresses, sequence, amount, memo and remaining balance to the user. This request spends 1.100001 OTH. All amounts other than the `displayOTH` string use integer micro-OTH. Preserve the original payment and returned `reviewId` locally.
4. Only after explicit approval send `{"op":"sign","payment":{...},"reviewId":"..."}` with the original payment, saved review identifier and freshly unlocked bytes. The identifier binds the displayed fields and local policy inputs. It is public and cannot establish consent on its own. If any detail or account state changes, discard the request and repeat the review. Do not forward the identifier as authorization to an untrusted app.
5. Submit the signed transaction through the normal pinned client. Check its ID and finality. A valid signature alone does not establish available funds or settlement.

## Platform integration

Run the following from `rust/mobile`. The outputs are developer libraries. Existing web-based apps continue using their own signing paths. A platform app still needs to implement authentication, secure storage, transfer review and RPC.

```sh
cargo test --release --locked --features android
cargo build --release --locked --features android
```

- **Windows x64**. Use `OthWallet.cs` with the matching `oth_wallet.dll` installed in a trusted application directory. `Orethium.OthWallet.Execute(secret, request)` returns public JSON bytes. The C ABI is in `oth_wallet.h`.
- **Android ARM64**. Install the Android NDK and the Rust `aarch64-linux-android` target. Configure Cargo's target linker to the NDK Clang driver for the app's minimum API level. Run `cargo build --release --locked --target aarch64-linux-android --features android`. Bundle `liboth_wallet.so` under `jniLibs/arm64-v8a`, include `OthWallet.java` in package `dev.orethium.wallet` and preserve the JNI entry with `-keep class dev.orethium.wallet.OthWallet { *; }`. Call `OthWallet.execute(secret, request)` off the UI thread.
- **iOS ARM64**. Install the Apple device SDK and the Rust `aarch64-apple-ios` target. Run `cargo rustc --release --locked --lib --target aarch64-apple-ios --crate-type staticlib`. Link `liboth_wallet.a` into the device target. Keep `module.modulemap` beside `oth_wallet.h`, include that directory in the Swift import paths and add `OthWallet.swift`. Call `try OthWallet.execute(secret: &bytes, request: request)`. Use a unique mutable buffer to avoid Swift copy-on-write clones.
- **JVM rehearsal**. Build with `--features android` on the host. The Java test uses disposable random keys. It exercises approval, rejects an edited payment and sends only public transaction bytes to the Node verifier. The C# harness in `tests/BindingCheck.cs` exercises the same path through P/Invoke. Compile it beside the DLL with `OthWallet.cs` and pipe its output to the same verifier.

```sh
javac -d target/classes OthWallet.java tests/BindingCheck.java
java -Xss4m -Djava.library.path=target/release -cp target/classes dev.orethium.wallet.BindingCheck | node tests/verify.mjs
```

The native layer clears the seed buffer on valid C calls and zeroizes temporary copies. The Java and C# adapters also clear caller buffers on failures. Managed runtimes may keep copies. These controls cannot protect a compromised device. Signing and user approval stay within the trusted app. Do not expose the bridge directly to web content.

### ARM64 archive builds

The Android and Apple archives share the filename `liboth_wallet.a`. Keep the target directories separate. To reproduce the Android archive with JNI symbols included, run the following after installing the target.

```sh
cargo rustc --release --locked --lib --features android --target aarch64-linux-android --crate-type staticlib
```

For an Android app, link the archive into a native library named `liboth_wallet.so` using the app's NDK build. Ensure the linker retains and exports `Java_dev_orethium_wallet_OthWallet_executeNative`, even when all calls come from Java. The direct shared-library build above is simpler for a new integration. For iOS, link the Apple archive with the device SDK as described above. ARM64 archive compilation and symbol checks do not test final app linking, platform key storage, application signing or execution on a device.

## Explicit GPU work

From `rust/mobile` with a hardware Vulkan, DirectX 12 or Metal adapter, run the following. Cargo places the worker under `gpu/target/release` unless a target directory was configured.

```sh
cargo test --manifest-path gpu/Cargo.toml --locked --release
cargo build --manifest-path gpu/Cargo.toml --locked --release
gpu/target/release/oth-gpu self-test
gpu/target/release/oth-gpu scan work.json 0 65536
gpu/target/release/oth-gpu paired pair.json GENESIS_HASH 0 65536
node tests/gpu.mjs gpu/target/release/oth-gpu
```

Use the `.exe` suffix on Windows. Append `vulkan`, `dx12` or `metal` to force one backend. The self-test compares four hardware batches with the CPU scanner, including the wrapping u32 boundary. `scan` reads one public `OTH-WORK-1` file. `paired` reads a private `OTH-PAIR-1` capability from a local file and checks the pinned Suite 04 loopback Devnet. Substitute the trusted genesis hash for `GENESIS_HASH`. Keep the pairing file private and revoke it at the wallet after use.

Each command processes a single requested interval of 1 to 65,536 candidates, starting at the supplied unsigned 32-bit index. A null solution means the worker reported no match. A faulty accelerator can miss valid work. The CPU checks the first digest and independently verifies every reported solution, interval and target. For paired jobs the worker rechecks freshness before returning a candidate. `submitted` means the relay accepted it for wallet verification. Only the wallet can sign a claim. Check finality and the actual reward in the ledger.

The optional `tests/gpu.mjs` rehearsal uses a fresh, isolated four-validator Devnet, disposable wallet and local GPU. It checks the genesis pin, proof, wallet signature, votes, reward credit and revocation. Run it only when choosing to use the GPU. It does not run on startup or during ordinary tests.

## Mining approvals

The mine action takes the network, a nonnegative epoch and a 32-bit unsigned solution. The review shows the claimant, nonce, epoch and solution. A signed claim still requires validator verification. It cannot redirect the reward. Review a pool distribution separately.
