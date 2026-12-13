# Ký BidWatch.exe sau khi đóng gói. electron-packager sửa resource của exe nên Smart App Control không còn nhận ra
# file và chặn nó. Các file .dll không bị sửa nên giữ nguyên.
# Không có chứng chỉ thì thay BidWatch.exe bằng electron.exe gốc (xem bên dưới).
# Chứng chỉ ký mã phải nằm trong Cert:\CurrentUser\My; đặt BIDWATCH_SIGN_CERT = thumbprint để chọn khi có nhiều cái.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Join-Path $PSScriptRoot '..')

$Exe = 'out\BidWatch-win32-x64\BidWatch.exe'
$TimestampServer = 'http://timestamp.digicert.com'

$certs = @(Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object { $_.NotAfter -gt (Get-Date) })
if ($env:BIDWATCH_SIGN_CERT) { $certs = @($certs | Where-Object { $_.Thumbprint -eq $env:BIDWATCH_SIGN_CERT }) }
if ($certs.Count -eq 0) {
  # Chưa có chứng chỉ: dùng nguyên electron.exe gốc, chỉ đổi tên. File gốc không ký nhưng Smart App Control
  # cho chạy nhờ uy tín của chính file đó (theo nội dung), nên bản sao không sửa byte nào cũng chạy được.
  # App vẫn chạy đúng vì Electron nạp code từ resources\ bất kể tên exe; chỉ icon của file exe và mô tả trong Task Manager là của Electron
  # (icon cửa sổ, taskbar và lối tắt đặt riêng ở lib\win-icon.js).
  Copy-Item 'node_modules\electron\dist\electron.exe' $Exe -Force
  Write-Host 'Chưa có chứng chỉ ký mã: dùng nguyên electron.exe gốc làm BidWatch.exe.'
  exit 0
}
if ($certs.Count -gt 1) { throw 'Có nhiều chứng chỉ ký mã: đặt BIDWATCH_SIGN_CERT là thumbprint của cái cần dùng.' }

$result = Set-AuthenticodeSignature -FilePath $Exe -Certificate $certs[0] -HashAlgorithm SHA256 -TimestampServer $TimestampServer
if ($result.Status -ne 'Valid') { throw "Ký BidWatch.exe lỗi: $($result.StatusMessage)" }
Write-Host "Đã ký BidWatch.exe bằng $($certs[0].Subject)"
