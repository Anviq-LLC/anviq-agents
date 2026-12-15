param(
  [Parameter(Mandatory)]
  [ValidateSet("github", "store")]
  [string]$Target
)

$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $true
Set-Location (Join-Path $PSScriptRoot "..")
$manifest = Get-Content package.json -Raw | ConvertFrom-Json -AsHashtable
$product = $manifest.productName
$config = $manifest.build
$config.publish = $null
$config.win.signExecutable = $false
$config.directories.output = "out/windows-$Target"

if ($Target -eq "store") {
  if (-not $env:STORE_IDENTITY_NAME -or -not $env:STORE_PUBLISHER -or -not $env:STORE_PUBLISHER_DISPLAY_NAME) {
    throw "Set STORE_IDENTITY_NAME, STORE_PUBLISHER and STORE_PUBLISHER_DISPLAY_NAME from Partner Center."
  }

  $config.appx = @{
    applicationId = $product
    identityName = $env:STORE_IDENTITY_NAME
    publisher = $env:STORE_PUBLISHER
    publisherDisplayName = $env:STORE_PUBLISHER_DISPLAY_NAME
    artifactName = '${productName}-${version}-${arch}.msix'
  }
  # Use the repository's branded icon for the required Store assets.
  Add-Type -AssemblyName System.Drawing
  $assetDir = New-Item -ItemType Directory -Path assets/appx -Force
  $icon = [Drawing.Image]::FromFile((Resolve-Path assets/icon.png).Path)
  try {
    $logos = @{
      StoreLogo = @(50, 50)
      Square44x44Logo = @(44, 44)
      Square150x150Logo = @(150, 150)
      Wide310x150Logo = @(310, 150)
    }
    foreach ($logo in $logos.GetEnumerator()) {
      $width, $height = $logo.Value
      $bitmap = [Drawing.Bitmap]::new($width, $height)
      $graphics = [Drawing.Graphics]::FromImage($bitmap)
      try {
        $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.DrawImage($icon, [int](($width - $height) / 2), 0, $height, $height)
        $bitmap.Save((Join-Path $assetDir.FullName "$($logo.Key).png"), [Drawing.Imaging.ImageFormat]::Png)
      } finally {
        $graphics.Dispose()
        $bitmap.Dispose()
      }
    }
  } finally {
    $icon.Dispose()
  }
}

$configPath = Join-Path $env:RUNNER_TEMP "desktop-windows-$Target.json"
$config | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath $configPath -Encoding utf8
$format = if ($Target -eq "store") { "appx" } else { "nsis" }
pnpm exec electron-builder --config $configPath --win $format --x64 --publish never

$output = $config.directories.output
if (Test-Path "$output/win-unpacked/resources/app-update.yml") {
  throw "This package must not use the desktop update feed."
}
if ($Target -eq "github") {
  $installer = @(Get-ChildItem "$output/*.exe")
  if ($installer.Count -ne 1 -or (Get-AuthenticodeSignature $installer[0].FullName).Status -ne "NotSigned") {
    throw "Expected one unsigned Windows installer."
  }
  exit 0
}

Add-Type -AssemblyName System.IO.Compression.ZipFile
$packages = @(Get-ChildItem "$output/*.msix")
if ($packages.Count -ne 1) { throw "Expected one Store package." }
$package = [IO.Compression.ZipFile]::OpenRead($packages[0].FullName)
try {
  $reader = [IO.StreamReader]::new($package.GetEntry("AppxManifest.xml").Open())
  try { [xml]$appx = $reader.ReadToEnd() } finally { $reader.Dispose() }
  if ($appx.Package.Identity.Name -cne $env:STORE_IDENTITY_NAME -or
      $appx.Package.Identity.Publisher -cne $env:STORE_PUBLISHER -or
      $appx.Package.Properties.PublisherDisplayName -cne $env:STORE_PUBLISHER_DISPLAY_NAME) {
    throw "The package identity does not match Partner Center."
  }
  if ($package.GetEntry("app/resources/app-update.yml")) {
    throw "Store updates must be handled by Microsoft Store."
  }
} finally {
  $package.Dispose()
}
