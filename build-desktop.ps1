$ErrorActionPreference = 'Stop'
$version = '1.0.3537.50'
$dir = Join-Path $PSScriptRoot '.local\desktop'
$cache = Join-Path $PSScriptRoot "outputs\$((Get-Date).ToString('yyyy-MM-dd'))-窗口优化\tmp"
New-Item -ItemType Directory -Force $dir,$cache | Out-Null
$zip = Join-Path $cache 'w.zip'
if (!(Test-Path $zip)) {
  Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $zip
}
if ((Get-FileHash $zip).Hash -ne '5EA526BBD728ADDA0DA4D31219267E96460494A427E4894C4E09D9F320F4B9AA') { throw 'WebView2 SDK hash mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath "$cache\sdk" -Force
Copy-Item "$cache\sdk\lib\net462\Microsoft.Web.WebView2.Core.dll","$cache\sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll","$cache\sdk\runtimes\win-x64\native\WebView2Loader.dll" -Destination $dir
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe "/win32icon:$PSScriptRoot\Emerun.ico" /platform:x64 "/out:$dir\Emerun.exe" "/reference:$dir\Microsoft.Web.WebView2.Core.dll" "/reference:$dir\Microsoft.Web.WebView2.WinForms.dll" /reference:System.Web.Extensions.dll "$PSScriptRoot\Desktop.cs"
if($LASTEXITCODE){throw 'Desktop build failed'}
