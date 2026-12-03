param(
  [Parameter(Mandatory=$true)][string]$RequestBase64
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$requestJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($RequestBase64))
$request = $requestJson | ConvertFrom-Json

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $script:uiaReady = $true
} catch {
  $script:uiaReady = $false
}

$nativeSource = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class CairnWindowInfo {
  public string handle { get; set; }
  public string title { get; set; }
  public string className { get; set; }
  public int processId { get; set; }
  public int x { get; set; }
  public int y { get; set; }
  public int width { get; set; }
  public int height { get; set; }
}

public static class CairnDesktopNative {
  [StructLayout(LayoutKind.Sequential)]
  private struct POINT { public int X; public int Y; }

  [StructLayout(LayoutKind.Sequential)]
  private struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Explicit)]
  private struct INPUTUNION {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct INPUT {
    public uint type;
    public INPUTUNION U;
  }

  private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll", SetLastError=true)]
  private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll", SetLastError=true)]
  private static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll", SetLastError=true)]
  private static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")]
  private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)]
  private static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")]
  private static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")]
  private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll", SetLastError=true)]
  private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll", SetLastError=true)]
  private static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool ShowWindow(IntPtr hWnd, int command);
  [DllImport("user32.dll")]
  private static extern bool SetProcessDPIAware();

  [StructLayout(LayoutKind.Sequential)]
  private struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  public static void EnableDpiAwareness() {
    try { SetProcessDPIAware(); } catch { }
  }

  public static string ForegroundHandle() {
    return GetForegroundWindow().ToInt64().ToString();
  }

  public static bool MoveCursor(int x, int y) {
    return SetCursorPos(x, y);
  }

  public static int[] CursorPosition() {
    POINT point;
    if (!GetCursorPos(out point)) throw new InvalidOperationException("Could not read cursor position.");
    return new int[] { point.X, point.Y };
  }

  private static void Send(INPUT[] inputs) {
    uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    if (sent != inputs.Length) throw new InvalidOperationException("Windows blocked or rejected the requested input event.");
  }

  public static void Mouse(uint flags, uint data) {
    INPUT input = new INPUT();
    input.type = 0;
    input.U.mi = new MOUSEINPUT { mouseData = data, dwFlags = flags, dwExtraInfo = IntPtr.Zero };
    Send(new INPUT[] { input });
  }

  public static void Key(ushort virtualKey, bool keyUp) {
    INPUT input = new INPUT();
    input.type = 1;
    input.U.ki = new KEYBDINPUT { wVk = virtualKey, dwFlags = keyUp ? 0x0002u : 0u, dwExtraInfo = IntPtr.Zero };
    Send(new INPUT[] { input });
  }

  public static void UnicodeText(string value) {
    if (value == null) value = "";
    List<INPUT> inputs = new List<INPUT>();
    foreach (char character in value) {
      INPUT down = new INPUT();
      down.type = 1;
      down.U.ki = new KEYBDINPUT { wVk = 0, wScan = character, dwFlags = 0x0004u, dwExtraInfo = IntPtr.Zero };
      inputs.Add(down);
      INPUT up = new INPUT();
      up.type = 1;
      up.U.ki = new KEYBDINPUT { wVk = 0, wScan = character, dwFlags = 0x0004u | 0x0002u, dwExtraInfo = IntPtr.Zero };
      inputs.Add(up);
      if (inputs.Count >= 80) { Send(inputs.ToArray()); inputs.Clear(); }
    }
    if (inputs.Count > 0) Send(inputs.ToArray());
  }

  public static bool FocusWindow(string handleText) {
    long raw;
    if (!Int64.TryParse(handleText, out raw)) throw new ArgumentException("Invalid window handle.");
    IntPtr handle = new IntPtr(raw);
    ShowWindow(handle, 9);
    return SetForegroundWindow(handle);
  }

  public static List<CairnWindowInfo> Windows() {
    List<CairnWindowInfo> result = new List<CairnWindowInfo>();
    EnumWindows(delegate(IntPtr handle, IntPtr unused) {
      if (!IsWindowVisible(handle)) return true;
      StringBuilder title = new StringBuilder(512);
      if (GetWindowText(handle, title, title.Capacity) <= 0 || String.IsNullOrWhiteSpace(title.ToString())) return true;
      StringBuilder className = new StringBuilder(256);
      GetClassName(handle, className, className.Capacity);
      uint pid;
      GetWindowThreadProcessId(handle, out pid);
      RECT rect;
      if (!GetWindowRect(handle, out rect)) rect = new RECT();
      result.Add(new CairnWindowInfo {
        handle = handle.ToInt64().ToString(),
        title = title.ToString(),
        className = className.ToString(),
        processId = (int)pid,
        x = rect.Left,
        y = rect.Top,
        width = Math.Max(0, rect.Right - rect.Left),
        height = Math.Max(0, rect.Bottom - rect.Top)
      });
      return result.Count < 80;
    }, IntPtr.Zero);
    return result;
  }
}
'@

Add-Type -TypeDefinition $nativeSource -Language CSharp
[CairnDesktopNative]::EnableDpiAwareness()

function Write-Result($value) {
  $value | ConvertTo-Json -Depth 12 -Compress
}

function Assert-Point([int]$x, [int]$y) {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  if ($x -lt $bounds.Left -or $y -lt $bounds.Top -or $x -ge $bounds.Right -or $y -ge $bounds.Bottom) {
    throw "Coordinates must be inside the visible desktop bounds ($($bounds.Left),$($bounds.Top),$($bounds.Width),$($bounds.Height))."
  }
}

function Get-UiSummary {
  $controls = @()
  $focused = $null
  $foregroundHandle = [CairnDesktopNative]::ForegroundHandle()
  $accessibilityError = $null
  if (-not $script:uiaReady) {
    return @{ controls = @(); focused = $null; accessibilityError = 'Windows UI Automation assemblies are unavailable.' }
  }
  try {
    $focusedElement = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($null -ne $focusedElement) {
      $f = $focusedElement.Current
      $r = $f.BoundingRectangle
      $focused = @{
        name = [string]$f.Name
        automationId = [string]$f.AutomationId
        controlType = [string]$f.ControlType.ProgrammaticName
        isPassword = [bool]$f.IsPassword
        x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height
      }
    }
  } catch { $accessibilityError = $_.Exception.Message }

  try {
    $handleValue = [long]::Parse($foregroundHandle)
    $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$handleValue)
    if ($null -ne $root) {
      $condition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::IsControlElementProperty, $true
      )
      $found = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
      $count = [Math]::Min(140, $found.Count)
      for ($i = 0; $i -lt $count; $i++) {
        try {
          $item = $found.Item($i).Current
          $rect = $item.BoundingRectangle
          if ($item.IsOffscreen -or $rect.Width -le 0 -or $rect.Height -le 0) { continue }
          if ([string]::IsNullOrWhiteSpace($item.Name) -and [string]::IsNullOrWhiteSpace($item.AutomationId)) { continue }
          $controls += @{
            name = ([string]$item.Name).Substring(0, [Math]::Min(100, ([string]$item.Name).Length))
            automationId = ([string]$item.AutomationId).Substring(0, [Math]::Min(80, ([string]$item.AutomationId).Length))
            controlType = [string]$item.ControlType.ProgrammaticName
            isPassword = [bool]$item.IsPassword
            x = [int]$rect.X; y = [int]$rect.Y; width = [int]$rect.Width; height = [int]$rect.Height
          }
        } catch { }
      }
    }
  } catch { if (-not $accessibilityError) { $accessibilityError = $_.Exception.Message } }

  return @{ controls = $controls; focused = $focused; accessibilityError = $accessibilityError }
}

function Get-Screenshot {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  if ($bounds.Width -le 0 -or $bounds.Height -le 0) { throw 'The desktop dimensions could not be determined.' }
  $bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bitmap.Size)
  } finally {
    $graphics.Dispose()
  }

  $maxWidth = 1600
  $rendered = $bitmap
  if ($bitmap.Width -gt $maxWidth) {
    $newWidth = $maxWidth
    $newHeight = [int][Math]::Round($bitmap.Height * ($newWidth / [double]$bitmap.Width))
    $rendered = New-Object System.Drawing.Bitmap($newWidth, $newHeight)
    $scaledGraphics = [System.Drawing.Graphics]::FromImage($rendered)
    try {
      $scaledGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $scaledGraphics.DrawImage($bitmap, 0, 0, $newWidth, $newHeight)
    } finally { $scaledGraphics.Dispose(); $bitmap.Dispose() }
  }

  try {
    $stream = New-Object System.IO.MemoryStream
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    $parameters = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]76)
    $rendered.Save($stream, $codec, $parameters)
    return [Convert]::ToBase64String($stream.ToArray())
  } finally {
    if ($stream) { $stream.Dispose() }
    $rendered.Dispose()
  }
}

function Assert-SafeTypingTarget {
  if (-not $script:uiaReady) { throw 'Keyboard typing is disabled because Windows could not verify the focused control.' }
  $element = [System.Windows.Automation.AutomationElement]::FocusedElement
  if ($null -eq $element) { throw 'Keyboard typing is disabled because the focused control could not be identified.' }
  $current = $element.Current
  if ($current.IsPassword) { throw 'Cairn will not type into a password or protected input field.' }
  $type = [string]$current.ControlType.ProgrammaticName
  if ($type -notin @('ControlType.Edit', 'ControlType.Document', 'ControlType.ComboBox')) {
    throw 'Click a normal text, document, or address input first. Cairn will not type into an unknown control.'
  }
}

function Assert-SafeKeyTarget([string[]]$keys) {
  if (-not $script:uiaReady) { throw 'Keyboard shortcuts are disabled because Windows could not verify the focused control.' }
  $element = [System.Windows.Automation.AutomationElement]::FocusedElement
  if ($null -eq $element) { throw 'Keyboard shortcuts are disabled because the focused control could not be identified.' }
  $current = $element.Current
  if ($current.IsPassword) { throw 'Cairn will not send keyboard input to a password or protected input field.' }

  $hasPrintableKey = $false
  foreach ($keyName in $keys) {
    if ($keyName -match '^[A-Z0-9]
  $key = $name.Trim().ToUpperInvariant()
  $map = @{
    'CTRL' = 0x11; 'CONTROL' = 0x11; 'SHIFT' = 0x10; 'ALT' = 0x12
    'ENTER' = 0x0D; 'RETURN' = 0x0D; 'ESC' = 0x1B; 'ESCAPE' = 0x1B
    'TAB' = 0x09; 'SPACE' = 0x20; 'BACKSPACE' = 0x08; 'DELETE' = 0x2E
    'DEL' = 0x2E; 'HOME' = 0x24; 'END' = 0x23; 'PAGEUP' = 0x21
    'PAGEDOWN' = 0x22; 'UP' = 0x26; 'DOWN' = 0x28; 'LEFT' = 0x25
    'RIGHT' = 0x27; 'INSERT' = 0x2D; 'F1' = 0x70; 'F2' = 0x71
    'F3' = 0x72; 'F4' = 0x73; 'F5' = 0x74; 'F6' = 0x75
    'F7' = 0x76; 'F8' = 0x77; 'F9' = 0x78; 'F10' = 0x79
    'F11' = 0x7A; 'F12' = 0x7B; 'WIN' = 0x5B
  }
  if ($map.ContainsKey($key)) { return [int]$map[$key] }
  if ($key.Length -eq 1) {
    $c = [int][char]$key
    if (($c -ge 65 -and $c -le 90) -or ($c -ge 48 -and $c -le 57)) { return $c }
  }
  throw "Unsupported keyboard key: $name"
}

try {
  switch ([string]$request.action) {
  'inspect' {
    $screen = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $windows = [CairnDesktopNative]::Windows()
    $foreground = [CairnDesktopNative]::ForegroundHandle()
    $active = $windows | Where-Object { $_.handle -eq $foreground } | Select-Object -First 1
    $cursor = [CairnDesktopNative]::CursorPosition()
    $uia = Get-UiSummary
    Write-Result @{
      ok = $true
      screen = @{ x = $screen.Left; y = $screen.Top; width = $screen.Width; height = $screen.Height }
      cursor = @{ x = $cursor[0]; y = $cursor[1] }
      foregroundHandle = $foreground
      foregroundWindow = $active
      windows = @($windows)
      focusedControl = $uia.focused
      controls = @($uia.controls)
      accessibilityError = $uia.accessibilityError
    }
  }
  'screenshot' {
    $screen = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $image = Get-Screenshot
    Write-Result @{ ok = $true; mimeType = 'image/jpeg'; imageBase64 = $image; width = $screen.Width; height = $screen.Height }
  }
  'launch_app' {
    $applications = @{
      'notepad' = 'notepad.exe'
      'calculator' = 'calc.exe'
      'paint' = 'mspaint.exe'
      'explorer' = 'explorer.exe'
      'edge' = 'msedge.exe'
      'chrome' = 'chrome.exe'
      'firefox' = 'firefox.exe'
    }
    $appName = ([string]$request.app).ToLowerInvariant()
    if (-not $applications.ContainsKey($appName)) { throw "This application is not in Cairn's launch allowlist." }
    Start-Process -FilePath $applications[$appName] -ErrorAction Stop | Out-Null
    Start-Sleep -Milliseconds 700
    Write-Result @{ ok = $true; message = 'Launched ' + $appName + '.' }
  }
  'focus_window' {
    $windows = [CairnDesktopNative]::Windows()
    $target = $windows | Where-Object { $_.handle -eq [string]$request.handle } | Select-Object -First 1
    if ($null -eq $target) { throw 'That window is no longer available. Refresh the window list.' }
    if (-not [CairnDesktopNative]::FocusWindow([string]$target.handle)) { throw 'Windows could not focus the selected window.' }
    Start-Sleep -Milliseconds 180
    Write-Result @{ ok = $true; message = 'Focused window: ' + $target.title }
  }
  'move' {
    $x = [int]$request.x; $y = [int]$request.y; Assert-Point $x $y
    if (-not [CairnDesktopNative]::MoveCursor($x, $y)) { throw 'Windows rejected the mouse move.' }
    Write-Result @{ ok = $true; x = $x; y = $y }
  }
  'click' {
    $x = [int]$request.x; $y = [int]$request.y; Assert-Point $x $y
    if (-not [CairnDesktopNative]::MoveCursor($x, $y)) { throw 'Windows rejected the mouse move.' }
    Start-Sleep -Milliseconds 80
    $button = ([string]$request.button).ToLowerInvariant()
    $flags = switch ($button) { 'right' { 0x0008 } 'middle' { 0x0020 } default { 0x0002 } }
    $up = switch ($button) { 'right' { 0x0010 } 'middle' { 0x0040 } default { 0x0004 } }
    [CairnDesktopNative]::Mouse([uint32]$flags, 0)
    Start-Sleep -Milliseconds 50
    [CairnDesktopNative]::Mouse([uint32]$up, 0)
    Write-Result @{ ok = $true; message = "Clicked $button at ($x,$y)." }
  }
  'double_click' {
    $x = [int]$request.x; $y = [int]$request.y; Assert-Point $x $y
    if (-not [CairnDesktopNative]::MoveCursor($x, $y)) { throw 'Windows rejected the mouse move.' }
    Start-Sleep -Milliseconds 70
    1..2 | ForEach-Object {
      [CairnDesktopNative]::Mouse([uint32]0x0002, 0); Start-Sleep -Milliseconds 35
      [CairnDesktopNative]::Mouse([uint32]0x0004, 0); Start-Sleep -Milliseconds 75
    }
    Write-Result @{ ok = $true; message = "Double-clicked at ($x,$y)." }
  }
  'scroll' {
    $x = [int]$request.x; $y = [int]$request.y; Assert-Point $x $y
    $amount = [int]$request.amount
    if ($amount -eq 0 -or [Math]::Abs($amount) -gt 10) { throw 'Scroll amount must be between -10 and 10.' }
    [CairnDesktopNative]::MoveCursor($x, $y) | Out-Null
    $wheelBytes = [BitConverter]::GetBytes([int32]($amount * 120))
    $wheelData = [BitConverter]::ToUInt32($wheelBytes, 0)
    [CairnDesktopNative]::Mouse([uint32]0x0800, $wheelData)
    Write-Result @{ ok = $true; message = "Scrolled $amount notch(s)." }
  }
  'drag' {
    $x1 = [int]$request.x1; $y1 = [int]$request.y1; $x2 = [int]$request.x2; $y2 = [int]$request.y2
    Assert-Point $x1 $y1; Assert-Point $x2 $y2
    [CairnDesktopNative]::MoveCursor($x1, $y1) | Out-Null
    [CairnDesktopNative]::Mouse([uint32]0x0002, 0)
    try {
      for ($step = 1; $step -le 12; $step++) {
        $x = [int][Math]::Round($x1 + (($x2 - $x1) * $step / 12.0))
        $y = [int][Math]::Round($y1 + (($y2 - $y1) * $step / 12.0))
        [CairnDesktopNative]::MoveCursor($x, $y) | Out-Null
        Start-Sleep -Milliseconds 18
      }
    } finally { [CairnDesktopNative]::Mouse([uint32]0x0004, 0) }
    Write-Result @{ ok = $true; message = "Dragged from ($x1,$y1) to ($x2,$y2)." }
  }
  'type' {
    $text = [string]$request.text
    if ($text.Length -gt 2000) { throw 'A single typing action is limited to 2,000 characters.' }
    Assert-SafeTypingTarget
    [CairnDesktopNative]::UnicodeText($text)
    Write-Result @{ ok = $true; message = "Typed $($text.Length) character(s)." }
  }
  'key' {
    $keys = @($request.keys | ForEach-Object { [string]$_ })
    if ($keys.Length -lt 1 -or $keys.Length -gt 3) { throw 'Use one to three keys for a shortcut.' }
    $names = @($keys | ForEach-Object { $_.Trim().ToUpperInvariant() })
    if (($names -contains 'WIN') -or (($names -contains 'CTRL') -and ($names -contains 'ALT')) -or (($names -contains 'ALT') -and ($names -contains 'F4')) -or (($names -contains 'CTRL') -and ($names -contains 'SHIFT') -and ($names -contains 'ESC'))) {
      throw 'This system-level shortcut is blocked by Cairn safety rules.'
    }
    Assert-SafeKeyTarget $names
    $codes = @($names | ForEach-Object { Get-VirtualKey $_ })
    for ($i = 0; $i -lt $codes.Length; $i++) { [CairnDesktopNative]::Key([uint16]$codes[$i], $false) }
    for ($i = $codes.Length - 1; $i -ge 0; $i--) { [CairnDesktopNative]::Key([uint16]$codes[$i], $true) }
    Write-Result @{ ok = $true; message = 'Pressed ' + ($names -join '+') + '.' }
  }
  'wait' {
    $milliseconds = [int]$request.milliseconds
    if ($milliseconds -lt 100 -or $milliseconds -gt 3000) { throw 'Wait must be between 100 and 3,000 milliseconds.' }
    Start-Sleep -Milliseconds $milliseconds
    Write-Result @{ ok = $true; message = "Waited $milliseconds ms." }
  }
  default { throw 'Unsupported desktop action.' }
  }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 2
}
) { $hasPrintableKey = $true }
  }
  if ($hasPrintableKey) {
    $type = [string]$current.ControlType.ProgrammaticName
    if ($type -notin @('ControlType.Edit', 'ControlType.Document', 'ControlType.ComboBox')) {
      throw 'Character keys are only allowed in a verified normal text, document, or address input.'
    }
  }
}

function Get-VirtualKey([string]$name) {
  $key = $name.Trim().ToUpperInvariant()
  $map = @{
    'CTRL' = 0x11; 'CONTROL' = 0x11; 'SHIFT' = 0x10; 'ALT' = 0x12
    'ENTER' = 0x0D; 'RETURN' = 0x0D; 'ESC' = 0x1B; 'ESCAPE' = 0x1B
    'TAB' = 0x09; 'SPACE' = 0x20; 'BACKSPACE' = 0x08; 'DELETE' = 0x2E
    'DEL' = 0x2E; 'HOME' = 0x24; 'END' = 0x23; 'PAGEUP' = 0x21
    'PAGEDOWN' = 0x22; 'UP' = 0x26; 'DOWN' = 0x28; 'LEFT' = 0x25
    'RIGHT' = 0x27; 'INSERT' = 0x2D; 'F1' = 0x70; 'F2' = 0x71
    'F3' = 0x72; 'F4' = 0x73; 'F5' = 0x74; 'F6' = 0x75
    'F7' = 0x76; 'F8' = 0x77; 'F9' = 0x78; 'F10' = 0x79
    'F11' = 0x7A; 'F12' = 0x7B; 'WIN' = 0x5B
  }
  if ($map.ContainsKey($key)) { return [int]$map[$key] }
  if ($key.Length -eq 1) {
    $c = [int][char]$key
    if (($c -ge 65 -and $c -le 90) -or ($c -ge 48 -and $c -le 57)) { return $c }
  }
  throw "Unsupported keyboard key: $name"
}

try {
  switch ([string]$request.action) {
  'inspect' {
    $screen = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $windows = [CairnDesktopNative]::Windows()
    $foreground = [CairnDesktopNative]::ForegroundHandle()
    $active = $windows | Where-Object { $_.handle -eq $foreground } | Select-Object -First 1
    $cursor = [CairnDesktopNative]::CursorPosition()
    $uia = Get-UiSummary
    Write-Result @{
      ok = $true
      screen = @{ x = $screen.Left; y = $screen.Top; width = $screen.Width; height = $screen.Height }
      cursor = @{ x = $cursor[0]; y = $cursor[1] }
      foregroundHandle = $foreground
      foregroundWindow = $active
      windows = @($windows)
      focusedControl = $uia.focused
      controls = @($uia.controls)
      accessibilityError = $uia.accessibilityError
    }
  }
  'screenshot' {
    $screen = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $image = Get-Screenshot
    Write-Result @{ ok = $true; mimeType = 'image/jpeg'; imageBase64 = $image; width = $screen.Width; height = $screen.Height }
  }
  'launch_app' {
    $applications = @{
      'notepad' = 'notepad.exe'
      'calculator' = 'calc.exe'
      'paint' = 'mspaint.exe'
      'explorer' = 'explorer.exe'
      'edge' = 'msedge.exe'
      'chrome' = 'chrome.exe'
      'firefox' = 'firefox.exe'
    }
    $appName = ([string]$request.app).ToLowerInvariant()
    if (-not $applications.ContainsKey($appName)) { throw "This application is not in Cairn's launch allowlist." }
    Start-Process -FilePath $applications[$appName] -ErrorAction Stop | Out-Null
    Start-Sleep -Milliseconds 700
    Write-Result @{ ok = $true; message = 'Launched ' + $appName + '.' }
  }
  'focus_window' {
    $windows = [CairnDesktopNative]::Windows()
    $target = $windows | Where-Object { $_.handle -eq [string]$request.handle } | Select-Object -First 1
    if ($null -eq $target) { throw 'That window is no longer available. Refresh the window list.' }
    if (-not [CairnDesktopNative]::FocusWindow([string]$target.handle)) { throw 'Windows could not focus the selected window.' }
    Start-Sleep -Milliseconds 180
    Write-Result @{ ok = $true; message = 'Focused window: ' + $target.title }
  }
  'move' {
    $x = [int]$request.x; $y = [int]$request.y; Assert-Point $x $y
    if (-not [CairnDesktopNative]::MoveCursor($x, $y)) { throw 'Windows rejected the mouse move.' }
    Write-Result @{ ok = $true; x = $x; y = $y }
  }
  'click' {
    $x = [int]$request.x; $y = [int]$request.y; Assert-Point $x $y
    if (-not [CairnDesktopNative]::MoveCursor($x, $y)) { throw 'Windows rejected the mouse move.' }
    Start-Sleep -Milliseconds 80
    $button = ([string]$request.button).ToLowerInvariant()
    $flags = switch ($button) { 'right' { 0x0008 } 'middle' { 0x0020 } default { 0x0002 } }
    $up = switch ($button) { 'right' { 0x0010 } 'middle' { 0x0040 } default { 0x0004 } }
    [CairnDesktopNative]::Mouse([uint32]$flags, 0)
    Start-Sleep -Milliseconds 50
    [CairnDesktopNative]::Mouse([uint32]$up, 0)
    Write-Result @{ ok = $true; message = "Clicked $button at ($x,$y)." }
  }
  'double_click' {
    $x = [int]$request.x; $y = [int]$request.y; Assert-Point $x $y
    if (-not [CairnDesktopNative]::MoveCursor($x, $y)) { throw 'Windows rejected the mouse move.' }
    Start-Sleep -Milliseconds 70
    1..2 | ForEach-Object {
      [CairnDesktopNative]::Mouse([uint32]0x0002, 0); Start-Sleep -Milliseconds 35
      [CairnDesktopNative]::Mouse([uint32]0x0004, 0); Start-Sleep -Milliseconds 75
    }
    Write-Result @{ ok = $true; message = "Double-clicked at ($x,$y)." }
  }
  'scroll' {
    $x = [int]$request.x; $y = [int]$request.y; Assert-Point $x $y
    $amount = [int]$request.amount
    if ($amount -eq 0 -or [Math]::Abs($amount) -gt 10) { throw 'Scroll amount must be between -10 and 10.' }
    [CairnDesktopNative]::MoveCursor($x, $y) | Out-Null
    [CairnDesktopNative]::Mouse([uint32]0x0800, [uint32]($amount * 120))
    Write-Result @{ ok = $true; message = "Scrolled $amount notch(s)." }
  }
  'drag' {
    $x1 = [int]$request.x1; $y1 = [int]$request.y1; $x2 = [int]$request.x2; $y2 = [int]$request.y2
    Assert-Point $x1 $y1; Assert-Point $x2 $y2
    [CairnDesktopNative]::MoveCursor($x1, $y1) | Out-Null
    [CairnDesktopNative]::Mouse([uint32]0x0002, 0)
    try {
      for ($step = 1; $step -le 12; $step++) {
        $x = [int][Math]::Round($x1 + (($x2 - $x1) * $step / 12.0))
        $y = [int][Math]::Round($y1 + (($y2 - $y1) * $step / 12.0))
        [CairnDesktopNative]::MoveCursor($x, $y) | Out-Null
        Start-Sleep -Milliseconds 18
      }
    } finally { [CairnDesktopNative]::Mouse([uint32]0x0004, 0) }
    Write-Result @{ ok = $true; message = "Dragged from ($x1,$y1) to ($x2,$y2)." }
  }
  'type' {
    $text = [string]$request.text
    if ($text.Length -gt 2000) { throw 'A single typing action is limited to 2,000 characters.' }
    Assert-SafeTypingTarget
    [CairnDesktopNative]::UnicodeText($text)
    Write-Result @{ ok = $true; message = "Typed $($text.Length) character(s)." }
  }
  'key' {
    $keys = @($request.keys | ForEach-Object { [string]$_ })
    if ($keys.Length -lt 1 -or $keys.Length -gt 3) { throw 'Use one to three keys for a shortcut.' }
    $names = @($keys | ForEach-Object { $_.Trim().ToUpperInvariant() })
    if (($names -contains 'WIN') -or (($names -contains 'CTRL') -and ($names -contains 'ALT')) -or (($names -contains 'ALT') -and ($names -contains 'F4')) -or (($names -contains 'CTRL') -and ($names -contains 'SHIFT') -and ($names -contains 'ESC'))) {
      throw 'This system-level shortcut is blocked by Cairn safety rules.'
    }
    $codes = @($names | ForEach-Object { Get-VirtualKey $_ })
    for ($i = 0; $i -lt $codes.Length; $i++) { [CairnDesktopNative]::Key([uint16]$codes[$i], $false) }
    for ($i = $codes.Length - 1; $i -ge 0; $i--) { [CairnDesktopNative]::Key([uint16]$codes[$i], $true) }
    Write-Result @{ ok = $true; message = 'Pressed ' + ($names -join '+') + '.' }
  }
  'wait' {
    $milliseconds = [int]$request.milliseconds
    if ($milliseconds -lt 100 -or $milliseconds -gt 3000) { throw 'Wait must be between 100 and 3,000 milliseconds.' }
    Start-Sleep -Milliseconds $milliseconds
    Write-Result @{ ok = $true; message = "Waited $milliseconds ms." }
  }
  default { throw 'Unsupported desktop action.' }
  }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 2
}
