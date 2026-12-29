# Orethium desktop · Windows x64 · 0.11.0 · Build 23

These are separate local test applications. Extract the entire archive for each application to its own installation directory. Use a current WebView2 Runtime and .NET Framework 4.8. Start the application preview from the separate Orethium source archive with Start-Preview.cmd. Both desktop programs expect the trusted local node on port 19748. Close the app before changing servers. Use [Downloads](http://127.0.0.1:19748/downloads) in either app or a regular browser for other builds. Check the file digest before use.

- Open **Orethium-Wallet.exe** to create or import a test account, check holdings and send transactions.
- Open **Orethium-Miner.exe**, unlock a disposable wallet in its own profile and check the full mixed-case reward address. Choose CPU or WebGPU, review power settings and press **Start**. The worker repeats eligible searches and the wallet signs claims automatically. It waits when no reward is available. Check the receipt and credited amount in Explorer. If a receipt cannot be confirmed, the session stops. Reconcile the original transaction before starting again.
- Keep the window visible and supervise your hardware. Mining uses power and can heat the device. **Stop**, hiding the view, leaving Mining or explicitly locking the wallet ends the session. Ten minutes of inactivity locks spending while the authorized foreground worker can continue. Always stop work before stepping away.
- For [phone pairing](https://github.com/ripon250/orethium/blob/v0.11.0-dev.23/LOCAL-NETWORK.md#pair-a-test-device), keep the signing view open. For a shared pool use the separate [foreground worker and operator](https://github.com/ripon250/orethium/blob/v0.11.0-dev.23/pool/README.md#automatic-settlement) from the source package.
- Each app keeps a separate WebView2 profile under LocalAppData/Orethium/Devnet. A wallet in another profile requires its encrypted backup and password. Keep copies before clearing storage. No recovery service exists.
- The apps use packaged web assets and block navigation outside their local origin. They rely on the local node, system account and WebView2. Never run an untrusted node, import a production key or use real assets. These prototypes have no publisher signature or independent audit.
- Clicking Network JSON, OpenAPI JSON, a signed block or transaction JSON link, or Export snapshot opens that exact loopback URL in your default browser. The embedded view stays on its current page. Local build and offline miner downloads accept binary attachments only.
- Session lock, session disconnect and suspend notifications trigger a fresh view at the app's opening page. Unsaved form entries and foreground jobs can be lost. Always stop a job and lock the wallet yourself before stepping away. The OS may deliver notifications late or skip them.

## Review offline requests in Rust

The wallet’s top bar opens **Offline signing**. Use a trusted copy of the executable and its adjacent `oth_wallet.dll`. The Windows dialog supports the same 31 handoff actions as the Rust mobile library. Only the original Suite 04 signer can approve. The embedded web wallet continues to handle its other operations. For a mining claim, check the account, network, epoch, nonce and proof against the job you completed. The validators determine whether the proof is eligible for a reward.

1. Open the native dialog. Choose an encrypted `OTH-LOCAL-2-4` JSON backup and a separate `OTH-REQUEST-1` JSON file. Never select a plaintext key.
2. Scroll through every detail. Compare each recipient, amount, asset, operation, network ID, account nonce and public memo with a trusted source. This offline review cannot validate current balances, policy or pending payments.
3. Enter the wallet password in the native field and select **Sign request**. The native library verifies both signatures before returning the public result. The embedded website has no signing bridge.
4. Save to a new JSON file. Handoff accepts this `OTH-SIGNED-1` file for submission. Anyone with a copy can submit it. Verify finality before paying again.

## Build

Download the official Microsoft.Web.WebView2 1.0.4443.33 NuGet package. The script verifies its digest and the Microsoft signatures on the libraries. Supply a fresh folder outside the source tree.

```powershell
cargo build --locked --release --manifest-path rust/mobile/Cargo.toml
./desktop/build.ps1 -NugetZip ../webview.nupkg -Destination ../desktop-build -WalletDll rust/mobile/target/release/oth_wallet.dll
```

Use the separate Orethium-Wallet and Orethium-Miner directories in the destination. The shared Orethium directory holds intermediate build files. With the trusted local node running, pass --self-test to a compiled executable to check that its view renders and fits the window in a disposable profile. The test checks the offline miner attachment response and cancels it before saving. It never starts a mining job or enters credentials.

## Package integrity and optional publisher signing

PowerShell 7 builds embed SHA-256 hashes for the web assets, WebView2 dependencies and, for Wallet, the native signing library. At startup both applications reject missing or changed required files with exit code 5. They retain read handles on the checked libraries and serve the checked web bytes from memory. This protection depends on a trusted executable. Verify the downloaded archive independently before launching. A compile-only build without the Rust DLL cannot run Wallet.

Development builds remain unsigned. For a publisher build, supply all four additional arguments to the build command above.

- Use `-WalletSha256` with an independently reviewed SHA-256 digest of the unsigned wallet DLL.
- Use `-PublisherCertificateSha256` with the SHA-256 digest of a trusted code-signing certificate in the current user's personal store. Its private key stays with the Windows provider.
- Use `-SignTool` with a trusted Windows SDK signtool.exe path and `-TimestampUrl` with your approved HTTPS timestamp service.

The build signs the DLL before computing the package hashes, then signs each executable. Every signature must validate with the pinned publisher and include a timestamp. Discard the entire output on any error. This process is separate from transaction signatures. The development downloads have no publisher identity.

## Verify a Windows download before launch

Verify the complete ZIP against the digest from the signed download catalog. Keep the published filename. After verifying the catalog, extract into a fresh private folder. From a trusted Build 23 source tree set `$zipPath` to the archive path, `$appFolder` to the extracted directory containing the EXE and `$catalogDigest` to the independent digest. A digest computed from the same download cannot establish provenance. For a publisher-signed release also obtain its certificate pin independently.

~~~powershell
./desktop/build.ps1 -VerifyPackage $zipPath -ExtractedDirectory $appFolder -PackageSha256 $catalogDigest -PublisherCertificateSha256 $publisherPin
~~~

For the current unsigned development builds use the explicit test option instead.

~~~powershell
./desktop/build.ps1 -VerifyPackage $zipPath -ExtractedDirectory $appFolder -PackageSha256 $catalogDigest -AllowUnsignedDeveloperBuild
~~~

The verifier checks the ZIP digest, extracted file hashes, executable version, WebView2 signatures and expected signature policy for every Orethium binary. It runs no code from the ZIP. An unsigned developer check reports `PublisherVerified` as false.

After verification, run the extracted program with `--verify-package` to check its embedded file hashes without opening the wallet, miner, node or WebView. Exit code 0 means the checked files match. Exit code 5 rejects an incomplete or changed package, an additional DLL beside the executable or a WebView2 developer override. This check assumes a trusted executable and cannot establish its publisher.

Use a clean process environment. The apps reject WebView2 variables that supply browser arguments, replace the executable or profile directory, or configure a script debugger. Keep Wallet and Miner in separate extracted directories. The archive verifier requires an embedded Microsoft signature on the three WebView2 dependencies. Publisher mode also requires embedded signatures with the approved certificate and a timestamp.
