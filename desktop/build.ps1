# Run on x64 Windows from PowerShell. Supply a fresh output directory and an official NuGet archive.
param([Parameter(Mandatory)][string]$NugetZip,[Parameter(Mandatory)][string]$Destination,[string]$WalletDll)
$ErrorActionPreference='Stop'
$source=Split-Path -Parent $PSScriptRoot
if(Test-Path -LiteralPath $Destination){throw 'Choose a new build directory'}
if((Get-FileHash -LiteralPath $NugetZip).Hash -cne 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'){throw 'Require Microsoft.Web.WebView2 1.0.4443.33 package'}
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
    & $compiler /nologo /target:winexe /optimize+ /platform:x64 "/define:$($product.ToUpperInvariant())" "/win32icon:$folder/oth.ico" "/out:$program" "/reference:$bin/Microsoft.Web.WebView2.Core.dll" "/reference:$bin/Microsoft.Web.WebView2.WinForms.dll" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.dll /reference:System.Core.dll "$PSScriptRoot\Orethium.cs" "$PSScriptRoot\TransferDialog.cs" "$source\rust\mobile\OthWallet.cs"
    if($LASTEXITCODE -ne 0){throw 'Desktop compile failed'}
    Write-Output "Built $program"
}

