# Đóng gói BidWatch cho Windows, thay bản trong %LOCALAPPDATA%\Programs\BidWatch rồi mở lại.
# Build lỗi thì app đang chạy không bị đụng tới.
#   -SkipBuild : chỉ cài bản đã build trong out\
#   -RestartOnly : chỉ thoát và mở lại bản đã cài
param([switch]$SkipBuild, [switch]$RestartOnly)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Join-Path $PSScriptRoot '..')

$Built = 'out\BidWatch-win32-x64'
$Target = Join-Path $env:LOCALAPPDATA 'Programs\BidWatch'
$Exe = Join-Path $Target 'BidWatch.exe'
$QuitAttempts = 40

function Get-Running { Get-Process -Name BidWatch -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } }

function Stop-BidWatch {
  if (-not (Get-Running)) { return }
  Write-Host 'Đang thoát BidWatch…'
  Start-Process -FilePath $Exe -ArgumentList '--quit'
  for ($i = 0; $i -lt $QuitAttempts -and (Get-Running); $i++) { Start-Sleep -Milliseconds 500 }
  if (Get-Running) { throw 'BidWatch chưa thoát, giữ nguyên bản đang cài.' }
}

function Start-BidWatch {
  # Bỏ biến môi trường của VS Code: ELECTRON_RUN_AS_NODE khiến app chạy như node rồi thoát ngay.
  foreach ($name in 'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'VSCODE_INSPECTOR_OPTIONS') {
    Remove-Item "Env:$name" -ErrorAction SilentlyContinue
  }
  try {
    Start-Process -FilePath $Exe -WorkingDirectory $Target
  } catch {
    if ($_.Exception.Message -match 'Application Control') {
      [Console]::Error.WriteLine("Windows (Smart App Control) chặn $Exe vì file chưa được ký. Đã cài xong nhưng không mở được: cần ký BidWatch.exe hoặc tắt Smart App Control.")
      exit 1
    }
    throw
  }
}

if ($RestartOnly) {
  if (-not (Test-Path $Exe)) { throw "Chưa cài BidWatch ở $Target." }
  Stop-BidWatch
  Start-BidWatch
  Write-Host 'Đã mở lại BidWatch.'
  exit 0
}

if (-not $SkipBuild) {
  npm run package:win
  if ($LASTEXITCODE -ne 0) { throw 'Build lỗi, giữ nguyên bản đang cài.' }
}
if (-not (Test-Path "$Built\BidWatch.exe")) { throw "Không thấy bản build ở $Built." }

Stop-BidWatch

# Cất bản cũ để trả lại nếu chép bản mới bị lỗi.
$Backup = "$Target.old"
if (Test-Path $Backup) { Remove-Item $Backup -Recurse -Force }
if (Test-Path $Target) { Move-Item $Target $Backup }
try {
  New-Item -ItemType Directory -Force (Split-Path $Target) | Out-Null
  Copy-Item $Built $Target -Recurse
} catch {
  Write-Warning 'Cài lỗi, trả lại bản cũ.'
  if (Test-Path $Target) { Remove-Item $Target -Recurse -Force }
  if (Test-Path $Backup) { Move-Item $Backup $Target }
  throw
}
if (Test-Path $Backup) { Remove-Item $Backup -Recurse -Force }

# Lối tắt trong Start Menu.
$Shortcut = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\BidWatch.lnk'
$Link = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
$Link.TargetPath = $Exe
$Link.WorkingDirectory = $Target
# BidWatch.exe có thể mang icon Electron (xem sign-win.ps1) nên lối tắt trỏ tới icon riêng của app.
$Link.IconLocation = (Join-Path $Target 'resources\app\assets\icon.ico') + ',0'
$Link.Save()

Start-BidWatch
Write-Host "Đã cài vào $Target và mở lại BidWatch."
