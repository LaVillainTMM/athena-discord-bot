# Reuse the already-installed, verified Stage 2AH13 Java/Gradle/SDK tools.
# No driver/model downloads, signing key changes or APK installation.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$BuildRoot = Join-Path $env:LOCALAPPDATA "AthenaBuild"
$Sdk = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, (Join-Path $env:LOCALAPPDATA "Android\Sdk")) |
    Where-Object { $_ -and (Test-Path (Join-Path $_ "platforms\android-35\android.jar")) -and (Test-Path (Join-Path $_ "build-tools\34.0.0\apksigner.bat")) } | Select-Object -First 1
if (!$Sdk) { throw "Android SDK Platform 35 and Build-Tools 34.0.0 required." }
$Gradle = Get-ChildItem $BuildRoot -Filter gradle.bat -File -Recurse -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '[\\/]gradle-8\.9[\\/]bin[\\/]' } | Select-Object -First 1
if (!$Gradle) { throw "Existing verified Gradle 8.9 not found under AthenaBuild." }
$Java = @()
if ($env:JAVA_HOME) { $Java += $env:JAVA_HOME }
$Java += @(Get-ChildItem $BuildRoot -Filter java.exe -File -Recurse -ErrorAction SilentlyContinue |
    ForEach-Object { Split-Path -Parent (Split-Path -Parent $_.FullName) })
$Jdk = $Java | Where-Object {
    $release = Join-Path $_ "release"
    (Test-Path (Join-Path $_ "bin\javac.exe")) -and (Test-Path $release) -and
    ((Get-Content $release -Raw) -match '(?m)^JAVA_VERSION="17\.')
} | Select-Object -First 1
if (!$Jdk) { throw "Existing JDK 17 not found. Use the previously verified portable Java 17." }
$OldJava = $env:JAVA_HOME; $OldSdk = $env:ANDROID_HOME; $OldRoot = $env:ANDROID_SDK_ROOT
$OldPath = $env:Path
try {
    $env:JAVA_HOME=$Jdk; $env:ANDROID_HOME=$Sdk; $env:ANDROID_SDK_ROOT=$Sdk
    $env:Path=(Join-Path $Jdk "bin")+";"+$OldPath
    $Classes = Join-Path $env:TEMP ("Athena-JavaPolicy-" + [Guid]::NewGuid().ToString())
    New-Item -ItemType Directory -Path $Classes | Out-Null
    try {
        $Src = Join-Path $Root "android\app\src\main\java\com\athena\companion"
        & (Join-Path $Jdk "bin\javac.exe") --release 17 -d $Classes (Join-Path $Src "LaunchPolicy.java") (Join-Path $Src "TaskTicket.java") (Join-Path $Src "PracticeMatch.java") (Join-Path $Root "android\tests\LaunchPolicyTest.java")
        if ($LASTEXITCODE -ne 0) { throw "Android policy test compilation failed." }
        & (Join-Path $Jdk "bin\java.exe") -cp $Classes LaunchPolicyTest
        if ($LASTEXITCODE -ne 0) { throw "Android policy regression failed." }
    } finally { Remove-Item -LiteralPath $Classes -Recurse -Force }
    Push-Location (Join-Path $Root "android")
    try {
        & $Gradle.FullName --no-daemon --offline assembleDebug
        if ($LASTEXITCODE -ne 0) {
            if ((Read-Host "Offline build failed. Allow Gradle dependency downloads and retry? Type YES") -cne "YES") { throw "Android build not completed." }
            & $Gradle.FullName --no-daemon assembleDebug
            if ($LASTEXITCODE -ne 0) { throw "Android APK compilation failed." }
        }
        $Apk=Join-Path $Root "android\app\build\outputs\apk\debug\app-debug.apk"
        if (!(Test-Path $Apk -PathType Leaf)) { throw "Compiled APK not found." }
        & (Join-Path $Sdk "build-tools\34.0.0\apksigner.bat") verify --verbose $Apk
        if ($LASTEXITCODE -ne 0) { throw "APK signature verification failed." }
        $Dest=Join-Path "$env:USERPROFILE\Downloads" ("AthenaAI-2AH36-40.9-"+(Get-Date -Format yyyyMMdd-HHmmss)+".apk")
        Copy-Item -LiteralPath $Apk -Destination $Dest
        Write-Host "SUCCESS: Android APK compiled and signature verified." -ForegroundColor Green
        Get-FileHash -LiteralPath $Dest -Algorithm SHA256
    } finally { Pop-Location }
} finally {
    $env:JAVA_HOME=$OldJava; $env:ANDROID_HOME=$OldSdk; $env:ANDROID_SDK_ROOT=$OldRoot; $env:Path=$OldPath
}
