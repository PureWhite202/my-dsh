// dsh-turn-chime 的任务栏闪烁辅助程序（编译成 flash-taskbar.exe 后由插件直接启动）。
//
// 用法：flash-taskbar.exe "DeepSeek Harness" 6
// 退出码：1 = 已触发闪烁；0 = 跳过（没有窗口 / 隐藏到托盘 / 已经在前台）。
//
// 为什么不是 PowerShell：
//   - powershell.exe 冷启动约 1.1 秒，提示音出来时按钮还要等一秒多；
//   - 独立 exe 启动约 120 毫秒，和提示音基本同步；
//   - DLL 缓存方案在 Windows PowerShell 5.1 下加载 D 盘程序集会报 0x80131515。
//
// 为什么是 FLASHW_ALL：
//   本机 Win11（10.0.28000）上只发 FLASHW_TRAY 时 FlashWindowEx 返回 false，
//   任务栏按钮完全不动；带上 FLASHW_CAPTION 才会闪。
//   闪完系统会让按钮保持强调色高亮，直到窗口被激活——这就是「保持高亮」，
//   不需要进程常驻，也不需要额外的高亮 API。

using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class Program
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

    public static int Main(string[] args)
    {
        string name = args.Length > 0 ? args[0] : "DeepSeek Harness";
        int count = 6;
        if (args.Length > 1)
        {
            int parsed;
            if (int.TryParse(args[1], out parsed)) count = parsed;
        }
        if (count < 1) count = 1;
        if (count > 20) count = 20;

        IntPtr hwnd = IntPtr.Zero;
        Process[] list = Process.GetProcessesByName(name);
        for (int i = 0; i < list.Length; i++)
        {
            IntPtr h = list[i].MainWindowHandle;
            if (h != IntPtr.Zero)
            {
                hwnd = h;
                break;
            }
        }
        if (hwnd == IntPtr.Zero) return 0;

        // 隐藏到托盘的窗口没有任务栏按钮，闪了也看不见。
        if (!IsWindowVisible(hwnd)) return 0;

        // 已经在前台：用户正看着，不需要提示。
        if (GetForegroundWindow() == hwnd) return 0;

        FLASHWINFO fw = new FLASHWINFO();
        fw.cbSize = (uint)Marshal.SizeOf(typeof(FLASHWINFO));
        fw.hwnd = hwnd;
        fw.dwFlags = 3; // FLASHW_ALL = FLASHW_CAPTION | FLASHW_TRAY
        fw.uCount = (uint)count;
        fw.dwTimeout = 0;
        FlashWindowEx(ref fw);
        return 1;
    }
}
