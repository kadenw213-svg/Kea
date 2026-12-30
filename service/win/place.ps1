# Puts Kea's browser window behind the other windows without making it the active one, or reports which program's
# window is in front. Windows gives no way to do this from the browser itself, so the service runs this small script.
#   place.ps1 -ProcId <browser pid> -Left <x> -Top <y> [-Leave]   -> "placed <n>"   (-Leave: it is the active window now; hand the keyboard to the next one first)
#   place.ps1 -ProcId <browser pid> -Left <x> -Top <y> -Forward    -> "placed <n>"   (in front of everything, for the person)
#   place.ps1 -Front                                               -> the pid of the program in front
param([int]$ProcId = 0, [int]$Left = 0, [int]$Top = 0, [switch]$Leave, [switch]$Forward, [switch]$Front)
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class KeaWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static List<IntPtr> Of(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
if ($Front) {
  $p = 0
  [void][KeaWin]::GetWindowThreadProcessId([KeaWin]::GetForegroundWindow(), [ref]$p)
  Write-Output $p
  exit 0
}
$n = 0
foreach ($h in [KeaWin]::Of([uint32]$ProcId)) {
  if ($Forward) {
    if ([KeaWin]::IsIconic($h)) { [void][KeaWin]::ShowWindow($h, 9) }
    # HWND_TOPMOST then HWND_NOTOPMOST: above the other windows, without staying pinned there
    [void][KeaWin]::SetWindowPos($h, [IntPtr](-1), $Left, $Top, 0, 0, 0x0001)
    [void][KeaWin]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 0x0003)
    # (Windows hands the keyboard to another program's window only after a key press: Alt, down and up.)
    [KeaWin]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
    [KeaWin]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    [void][KeaWin]::SetForegroundWindow($h)
    $n++
    continue
  }
  if ($Leave -and [KeaWin]::GetForegroundWindow() -eq $h) {
    # (It is the active window: the next window down takes the keyboard, then this one goes to the bottom.)
    $next = [KeaWin]::GetWindow($h, 2)
    while ($next -ne [IntPtr]::Zero -and (-not [KeaWin]::IsWindowVisible($next) -or [KeaWin]::IsIconic($next) -or [KeaWin]::GetWindowTextLength($next) -eq 0)) { $next = [KeaWin]::GetWindow($next, 2) }
    if ($next -ne [IntPtr]::Zero) {
      [KeaWin]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
      [KeaWin]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
      [void][KeaWin]::SetForegroundWindow($next)
    }
  }
  # HWND_BOTTOM, SWP_NOSIZE | SWP_NOACTIVATE
  [void][KeaWin]::SetWindowPos($h, [IntPtr]1, $Left, $Top, 0, 0, 0x0011)
  $n++
}
Write-Output "placed $n"
