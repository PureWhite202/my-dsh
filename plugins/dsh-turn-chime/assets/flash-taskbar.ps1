# dsh-turn-chime 的任务栏闪烁兜底脚本。
#
# 正常情况下插件直接跑 %TEMP%\dsh-turn-chime\flash-taskbar.exe（约 120ms）；
# 这个脚本只在 exe 还没编译好或编译失败时被调用，走内存编译，约 1.5 秒。
#
# 参数：
#   -ProcessName  拥有主窗口的进程名（默认 DeepSeek Harness）
#   -Count        闪烁次数，默认 6
#
# 行为约束：
#   - 窗口隐藏到托盘（IsWindowVisible=false）时直接退出，不提示；
#   - 窗口已经在前台时直接退出，用户就在看；
#   - 只用 FLASHW_ALL：本机 Win11 上只发 FLASHW_TRAY 时 FlashWindowEx 返回 false，
#     任务栏按钮完全不动；带 FLASHW_CAPTION 才生效；
#   - 闪完系统让按钮保持强调色高亮直到窗口激活，不需要进程保活。

param(
  [string]$ProcessName = 'DeepSeek Harness',
  [int]$Count = 6
)

$ErrorActionPreference = 'SilentlyContinue'

$source = @'
using System;
using System.Runtime.InteropServices;

public static class DshTurnChimeFlash
{
    [StructLayout(LayoutKind.Sequential)]
    public struct FLASHWINFO
    {
        public uint cbSize;
        public IntPtr hwnd;
        public uint dwFlags;
        public uint uCount;
        public uint dwTimeout;
    }

    [DllImport("user32.dll")]
    public static extern bool FlashWindowEx(ref FLASHWINFO fw);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hwnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    public static bool Flash(IntPtr hwnd, uint count)
    {
        FLASHWINFO fw = new FLASHWINFO();
        fw.cbSize = (uint)Marshal.SizeOf(typeof(FLASHWINFO));
        fw.hwnd = hwnd;
        fw.dwFlags = 3; // FLASHW_ALL = FLASHW_CAPTION | FLASHW_TRAY
        fw.uCount = count;
        fw.dwTimeout = 0;
        return FlashWindowEx(ref fw);
    }
}
'@

if (-not ('DshTurnChimeFlash' -as [type])) {
  Add-Type -TypeDefinition $source -ErrorAction SilentlyContinue
}

if (-not ('DshTurnChimeFlash' -as [type])) { exit 0 }

$target = Get-Process -Name $ProcessName -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } |
  Select-Object -First 1

if ($null -eq $target) { exit 0 }

$hwnd = [IntPtr]$target.MainWindowHandle

# 隐藏到托盘的窗口没有任务栏按钮，闪了也看不见。
if (-not [DshTurnChimeFlash]::IsWindowVisible($hwnd)) { exit 0 }

# 已经在最前面，用户正看着，不需要再提示。
if ([DshTurnChimeFlash]::GetForegroundWindow() -eq $hwnd) { exit 0 }

[void][DshTurnChimeFlash]::Flash($hwnd, [uint32]$Count)
