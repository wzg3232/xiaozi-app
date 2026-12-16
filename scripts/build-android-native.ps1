param([switch]$Preview)
$ErrorActionPreference = 'Stop'
$ichatProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $ichatProjectRoot
$ichatKeystore = Join-Path $ichatProjectRoot 'build-tools\ichat-demo.keystore'
if (-not (Test-Path -LiteralPath $ichatKeystore -PathType Leaf)) { throw 'The application signing key is required: place it at build-tools\ichat-demo.keystore (not tracked in git).' }
if (-not $env:JAVA_HOME -or -not (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\javac.exe'))) {
    $ichatJdk = Get-ChildItem -LiteralPath '.\build-tools\jdk' -Directory -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $ichatJdk) { throw 'A full JDK 21 is required. Set JAVA_HOME or prepare build-tools/jdk.' }
    $env:JAVA_HOME = $ichatJdk.FullName
}
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $ichatProjectRoot 'build-tools\android-sdk' }
if (-not (Test-Path -LiteralPath (Join-Path $env:ANDROID_HOME 'platforms\android-36\android.jar'))) { throw 'Install Android SDK Platform 36.' }
$ichatTools = Join-Path $env:ANDROID_HOME 'build-tools\36.0.0'
if (-not (Test-Path -LiteralPath (Join-Path $ichatTools 'lib\apksigner.jar'))) { throw 'Install Android SDK Build-Tools 36.0.0.' }
$ichatAndroidDir = Join-Path $ichatProjectRoot 'native\android'
if (-not (Test-Path -LiteralPath (Join-Path $ichatAndroidDir 'gradlew.bat'))) { throw 'The Gradle wrapper is missing from native/android.' }
$ichatVersion = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
$ichatBuildFlavor = if ($env:ICHAT_SERVER_URL) { 'public' } else { 'debug' }
$ichatVariant = if ($Preview) { 'preview' } else { 'standard' }
if ($Preview) { $ichatBuildFlavor = 'preview' }

Write-Output '1/4 Bundle the shared Xiaozi interface'
& node '.\scripts\build-web.mjs'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Output '2/4 Build the Android APK with Gradle'
$env:ICHAT_VERSION_NAME = $ichatVersion
if (-not $env:ICHAT_KEYSTORE) { $env:ICHAT_KEYSTORE = $ichatKeystore }
Push-Location -LiteralPath $ichatAndroidDir
try {
    & '.\gradlew.bat' ('assemble' + $ichatVariant.Substring(0,1).ToUpper() + $ichatVariant.Substring(1) + 'Release') '--console=plain' '--no-daemon'
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

Write-Output '3/4 Collect the APK'
$ichatApkSource = Get-ChildItem -LiteralPath (Join-Path $ichatAndroidDir ("build\outputs\apk\" + $ichatVariant + "\release")) -Filter '*.apk' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $ichatApkSource) { throw 'Gradle did not produce an APK.' }
$ichatApkFolder = if ($Preview) { 'build-tools\native-preview' } else { 'deliverables' }
New-Item -ItemType Directory -Path (Join-Path $ichatProjectRoot $ichatApkFolder) -Force | Out-Null
$ichatApk = Join-Path $ichatProjectRoot ($ichatApkFolder + '\xiaozi-' + $ichatVersion + '-android-' + $ichatBuildFlavor + '.apk')
Copy-Item -LiteralPath $ichatApkSource.FullName -Destination $ichatApk -Force

Write-Output '4/4 Verify APK signatures'
$ichatJava = Join-Path $env:JAVA_HOME 'bin\java.exe'
$ichatSignatureReport = & $ichatJava -jar (Join-Path $ichatTools 'lib\apksigner.jar') verify --verbose --print-certs $ichatApk
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$ichatSignatureReport | Write-Output
$ichatExpectedSha = if ($env:ICHAT_CERT_SHA256) { $env:ICHAT_CERT_SHA256.Trim().ToLower() } else { '30076b3d791b32289d1703e87cdffd739964106e01321f54393c89a3b09b0e8e' }
if (($ichatSignatureReport -join "`n") -notmatch ('Signer #1 certificate SHA-256 digest: ' + [regex]::Escape($ichatExpectedSha))) { throw 'Signing certificate differs from the expected certificate. Do not publish this package.' }
Write-Output ('Android APK created: ' + $ichatApk)
