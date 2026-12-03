# 把 flash-taskbar.cs 编译成 %TEMP%\dsh-turn-chime\flash-taskbar.exe。
# 插件在 apply 时后台调一次，之后的提示直接跑 exe，启动约 120ms。
#
# 参数：
#   -OutDir  输出目录，默认 %TEMP%\dsh-turn-chime
# 已是最新（exe 比 cs 新）时直接退出，不重复编译。

param(
  [string]$OutDir = (Join-Path $env:TEMP 'dsh-turn-chime')
)

$ErrorActionPreference = 'Stop'

$here = $PSScriptRoot
$cs = Join-Path $here 'flash-taskbar.cs'
$exe = Join-Path $OutDir 'flash-taskbar.exe'

if (-not (Test-Path $cs)) { exit 1 }

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

if (Test-Path $exe) {
  $exeTime = (Get-Item $exe).LastWriteTimeUtc
  $csTime = (Get-Item $cs).LastWriteTimeUtc
  if ($exeTime -ge $csTime) { exit 0 }
}

$source = Get-Content -Raw -LiteralPath $cs
Add-Type -TypeDefinition $source -OutputAssembly $exe -OutputType ConsoleApplication -ReferencedAssemblies 'System.dll' -ErrorAction Stop
exit 0
