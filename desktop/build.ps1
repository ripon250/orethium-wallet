# Run on x64 Windows from PowerShell. Supply a fresh output directory and an official NuGet archive.
param([Parameter(Mandatory)][string]$NugetZip,[Parameter(Mandatory)][string]$Destination,[string]$WalletDll,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$PublisherCertificateSha256,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$WalletSha256,
    [string]$SignTool,[uri]$TimestampUrl)
$ErrorActionPreference='Stop'
$source=Split-Path -Parent $PSScriptRoot
if(Test-Path -LiteralPath $Destination){throw 'Choose a new build directory'}
if((Get-FileHash -LiteralPath $NugetZip).Hash -cne 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'){throw 'Require Microsoft.Web.WebView2 1.0.4443.33 package'}
$publish=$PSBoundParameters.ContainsKey('PublisherCertificateSha256')
if($WalletSha256 -and !$WalletDll){throw 'Supply the pinned wallet library'}
if(!$publish -and ($SignTool -or $TimestampUrl)){throw 'Supply a pinned publisher certificate for signing'}
if($publish) {
    if(!$SignTool -or !$WalletSha256 -or !$WalletDll -or !$TimestampUrl -or
        $TimestampUrl.Scheme -ne 'https' -or $TimestampUrl.UserInfo){throw 'Require pinned wallet, Windows SDK signtool.exe and HTTPS timestamp service'}
    $tool=Get-AuthenticodeSignature -LiteralPath $SignTool
    if((Split-Path -Leaf $SignTool) -ine 'signtool.exe' -or $tool.Status -ne 'Valid' -or
        $tool.SignerCertificate.Subject -notmatch 'Microsoft Corporation'){throw 'Require Microsoft-signed signtool.exe'}
    $SignTool=(Resolve-Path -LiteralPath $SignTool).Path
    $matchesPin=@(Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object {
        $_.HasPrivateKey -and $_.GetCertHashString('SHA256') -eq $PublisherCertificateSha256 -and $_.Verify()
    })
    if($matchesPin.Count -ne 1){throw 'Require one valid, trusted code signing certificate matching the publisher pin'}
    $publisher=$matchesPin[0]
}
function Protect-Binary([string]$Path) {
    if(!$publish){return}
    # /sha1 selects the previously SHA-256 pinned certificate from the Windows store.
    & $SignTool sign /sha1 $publisher.Thumbprint /fd SHA256 /tr $TimestampUrl.AbsoluteUri /td SHA256 $Path
    if($LASTEXITCODE -ne 0){throw 'Publisher signing or timestamp failed'}
    $proof=Get-AuthenticodeSignature -LiteralPath $Path
    if($proof.Status -ne 'Valid' -or !$proof.TimeStamperCertificate -or
        $proof.SignerCertificate.GetCertHashString('SHA256') -ne $PublisherCertificateSha256){
        throw 'Invalid publisher signature or missing timestamp'
    }
}
New-Item -ItemType Directory -Path $Destination | Out-Null
$folder=(Resolve-Path -LiteralPath $Destination).Path
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path -LiteralPath $NugetZip).Path,(Join-Path $folder 'sdk'))
$bin=Join-Path $folder 'Orethium'
New-Item -ItemType Directory -Path $bin | Out-Null
foreach($file in 'lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll'){
    $src=Join-Path "$folder/sdk" $file
    $signature=Get-AuthenticodeSignature -LiteralPath $src
    if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Microsoft Corporation'){throw 'Require Microsoft-signed WebView2 libraries'}
    Copy-Item -LiteralPath $src -Destination $bin
}
foreach($file in 'LICENSE.txt','NOTICE.txt'){Copy-Item -LiteralPath "$folder/sdk/$file" -Destination "$bin/WebView2-$file"}
Copy-Item -LiteralPath "$source/THIRD-PARTY.txt","$PSScriptRoot/README.md" -Destination $bin
if($WalletDll) {
    Copy-Item -LiteralPath $WalletDll -Destination "$bin/oth_wallet.dll"
    if($WalletSha256 -and (Get-FileHash -LiteralPath "$bin/oth_wallet.dll").Hash -ne $WalletSha256){
        throw 'Unexpected wallet digest'
    }
    Protect-Binary "$bin/oth_wallet.dll"
} else {
    Write-Warning "Compile-only build. Supply -WalletDll with the verified Rust library for packaging."
}
Copy-Item -LiteralPath "$source/web" -Recurse -Destination $bin
Add-Type -AssemblyName System.Drawing
$original=[System.Drawing.Bitmap]::FromFile("$source/web/assets/oth.png")
$bmp=[System.Drawing.Bitmap]::new($original,128,128)
$icon=[System.Drawing.Icon]::FromHandle($bmp.GetHicon())
$file=[IO.File]::Create("$folder/oth.ico")
try{$icon.Save($file)}finally{$file.Dispose();$bmp.Dispose();$original.Dispose();$icon.Dispose()}
$compiler="$env:windir/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
foreach ($product in 'Wallet','Miner') {
    $program="$bin/Orethium-$product.exe"
    $manifest="$folder/$product.pins"
    $pins=foreach($entry in (Get-ChildItem -LiteralPath $bin -Recurse -File -Force | Sort-Object FullName)) {
        $relative=$entry.FullName.Substring($bin.Length+1).Replace('\','/')
        if($relative -ceq 'oth_wallet.dll' -and $product -eq 'Miner'){continue}
        if($relative.EndsWith('.dll') -or $relative.StartsWith('web/')) {
            if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint -or
                $relative -cnotmatch '^(?:(?:web/)?(?:fonts/|assets/)?[A-Za-z0-9_.-]+)$'){throw 'Invalid package path'}
            "$((Get-FileHash -LiteralPath $entry.FullName).Hash) $relative"
        }
    }
    $pins | Set-Content -LiteralPath $manifest -Encoding ascii
    & $compiler "/resource:$manifest,orethium.pins" /nologo /target:winexe /optimize+ /platform:x64 "/define:$($product.ToUpperInvariant())" "/win32icon:$folder/oth.ico" "/out:$program" "/reference:$bin/Microsoft.Web.WebView2.Core.dll" "/reference:$bin/Microsoft.Web.WebView2.WinForms.dll" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.dll /reference:System.Core.dll "$PSScriptRoot\Orethium.cs" "$PSScriptRoot\TransferDialog.cs" "$source\rust\mobile\OthWallet.cs"
    if($LASTEXITCODE -ne 0){throw 'Desktop compile failed'}
    Protect-Binary $program
    Write-Output "Built $program"
}
