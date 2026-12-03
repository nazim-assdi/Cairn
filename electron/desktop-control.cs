using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

internal static class CairnDesktopControl
{
    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MOUSEINPUT
    {
        public int dx; public int dy; public uint mouseData; public uint dwFlags;
        public uint time; public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk; public ushort wScan; public uint dwFlags;
        public uint time; public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct INPUTUNION
    {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT { public uint type; public INPUTUNION U; }

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool GetCursorPos(out POINT point);
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int command);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetProcessDPIAware();

    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

    [STAThread]
    private static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        try
        {
            if (args.Length != 1) throw new ArgumentException("Expected one base64-encoded desktop request.");
            string json = Encoding.UTF8.GetString(Convert.FromBase64String(args[0]));
            Dictionary<string, object> request = Json.Deserialize<Dictionary<string, object>>(json);
            object result = Execute(request);
            Console.WriteLine(Json.Serialize(result));
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.Message);
            Console.WriteLine(Json.Serialize(new Dictionary<string, object> {
                { "ok", false }, { "error", ex.Message }
            }));
            return 2;
        }
    }

    private static object Execute(Dictionary<string, object> request)
    {
        if (request == null) throw new ArgumentException("The desktop request is empty.");
        string action = GetString(request, "action", "");
        if (action == "inspect") return Inspect();
        if (action == "screenshot") return Screenshot();
        if (action == "launch_app") return LaunchApp(GetString(request, "app", ""));
        if (action == "focus_window") return FocusWindow(GetString(request, "handle", ""));
        if (action == "move")
        {
            int x = GetInt(request, "x", 0), y = GetInt(request, "y", 0);
            AssertPoint(x, y);
            if (!SetCursorPos(x, y)) throw new InvalidOperationException("Windows rejected the mouse move.");
            return Ok("Moved cursor.");
        }
        if (action == "click") return Click(request, false);
        if (action == "double_click") return Click(request, true);
        if (action == "scroll") return Scroll(request);
        if (action == "drag") return Drag(request);
        if (action == "type_text") return TypeText(GetString(request, "text", ""));
        if (action == "key_press") return KeyPress(request);
        if (action == "wait")
        {
            int ms = GetInt(request, "milliseconds", 250);
            if (ms < 50 || ms > 5000) throw new ArgumentOutOfRangeException("milliseconds", "Wait must be between 50 and 5,000 ms.");
            System.Threading.Thread.Sleep(ms);
            return Ok("Waited " + ms + " ms.");
        }
        throw new ArgumentException("Unsupported desktop action: " + action);
    }

    private static Dictionary<string, object> Ok(string message)
    {
        return new Dictionary<string, object> { { "ok", true }, { "message", message } };
    }

    private static string GetString(Dictionary<string, object> value, string key, string fallback)
    {
        object found;
        return value != null && value.TryGetValue(key, out found) && found != null
            ? Convert.ToString(found, CultureInfo.InvariantCulture) : fallback;
    }

    private static int GetInt(Dictionary<string, object> value, string key, int fallback)
    {
        object found;
        int parsed;
        return value != null && value.TryGetValue(key, out found) &&
            Int32.TryParse(Convert.ToString(found, CultureInfo.InvariantCulture), NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed)
            ? parsed : fallback;
    }

    private static void Send(INPUT[] inputs)
    {
        uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (sent != inputs.Length) throw new InvalidOperationException("Windows blocked or rejected the requested input event.");
    }

    private static void Mouse(uint flags, uint data)
    {
        INPUT item = new INPUT();
        item.type = 0;
        item.U.mi = new MOUSEINPUT { mouseData = data, dwFlags = flags, dwExtraInfo = IntPtr.Zero };
        Send(new INPUT[] { item });
    }

    private static void Keyboard(ushort virtualKey, bool keyUp)
    {
        INPUT item = new INPUT();
        item.type = 1;
        item.U.ki = new KEYBDINPUT { wVk = virtualKey, dwFlags = keyUp ? 0x0002u : 0u, dwExtraInfo = IntPtr.Zero };
        Send(new INPUT[] { item });
    }

    private static void UnicodeText(string value)
    {
        List<INPUT> inputs = new List<INPUT>();
        foreach (char character in value)
        {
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

    private static Rectangle VirtualScreen { get { return SystemInformation.VirtualScreen; } }

    private static void AssertPoint(int x, int y)
    {
        Rectangle bounds = VirtualScreen;
        if (x < bounds.Left || y < bounds.Top || x >= bounds.Right || y >= bounds.Bottom)
            throw new ArgumentOutOfRangeException("coordinates", "Coordinates must be inside the visible desktop bounds.");
    }

    private static object Inspect()
    {
        SetProcessDPIAware();
        Rectangle screen = VirtualScreen;
        List<Dictionary<string, object>> windows = GetWindows();
        string foreground = GetForegroundWindow().ToInt64().ToString(CultureInfo.InvariantCulture);
        Dictionary<string, object> active = null;
        foreach (Dictionary<string, object> item in windows)
            if (Convert.ToString(item["handle"]) == foreground) { active = item; break; }
        POINT cursor;
        if (!GetCursorPos(out cursor)) throw new InvalidOperationException("Could not read cursor position.");

        Dictionary<string, object> uia = GetUiSummary(foreground);
        return new Dictionary<string, object> {
            { "ok", true },
            { "screen", new Dictionary<string, object> { { "x", screen.Left }, { "y", screen.Top }, { "width", screen.Width }, { "height", screen.Height } } },
            { "cursor", new Dictionary<string, object> { { "x", cursor.X }, { "y", cursor.Y } } },
            { "foregroundHandle", foreground },
            { "foregroundWindow", active },
            { "windows", windows },
            { "focusedControl", uia["focused"] },
            { "controls", uia["controls"] },
            { "accessibilityError", uia["accessibilityError"] }
        };
    }

    private static List<Dictionary<string, object>> GetWindows()
    {
        List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
        EnumWindows(delegate(IntPtr handle, IntPtr unused)
        {
            if (!IsWindowVisible(handle)) return true;
            StringBuilder title = new StringBuilder(512);
            if (GetWindowText(handle, title, title.Capacity) <= 0 || String.IsNullOrWhiteSpace(title.ToString())) return true;
            StringBuilder className = new StringBuilder(256);
            GetClassName(handle, className, className.Capacity);
            uint pid;
            GetWindowThreadProcessId(handle, out pid);
            RECT rect;
            if (!GetWindowRect(handle, out rect)) rect = new RECT();
            result.Add(new Dictionary<string, object> {
                { "handle", handle.ToInt64().ToString(CultureInfo.InvariantCulture) },
                { "title", title.ToString() },
                { "className", className.ToString() },
                { "processId", (int)pid },
                { "x", rect.Left }, { "y", rect.Top },
                { "width", Math.Max(0, rect.Right - rect.Left) },
                { "height", Math.Max(0, rect.Bottom - rect.Top) }
            });
            return result.Count < 80;
        }, IntPtr.Zero);
        return result;
    }

    private static Dictionary<string, object> DescribeControl(AutomationElement element)
    {
        AutomationElement.AutomationElementInformation current = element.Current;
        System.Windows.Rect rectangle = current.BoundingRectangle;
        return new Dictionary<string, object> {
            { "name", current.Name ?? "" },
            { "automationId", current.AutomationId ?? "" },
            { "controlType", current.ControlType == null ? "" : current.ControlType.ProgrammaticName },
            { "isPassword", current.IsPassword },
            { "x", (int)rectangle.X }, { "y", (int)rectangle.Y },
            { "width", (int)rectangle.Width }, { "height", (int)rectangle.Height }
        };
    }

    private static Dictionary<string, object> GetUiSummary(string foreground)
    {
        List<Dictionary<string, object>> controls = new List<Dictionary<string, object>>();
        object focused = null;
        string accessibilityError = null;
        try
        {
            AutomationElement focusedElement = AutomationElement.FocusedElement;
            if (focusedElement != null) focused = DescribeControl(focusedElement);
        }
        catch (Exception ex) { accessibilityError = ex.Message; }

        try
        {
            long handle;
            if (!Int64.TryParse(foreground, NumberStyles.Integer, CultureInfo.InvariantCulture, out handle))
                throw new InvalidOperationException("The foreground window handle is invalid.");
            AutomationElement root = AutomationElement.FromHandle(new IntPtr(handle));
            if (root != null)
            {
                Condition condition = new PropertyCondition(AutomationElement.IsControlElementProperty, true);
                AutomationElementCollection found = root.FindAll(TreeScope.Descendants, condition);
                int count = Math.Min(140, found.Count);
                for (int index = 0; index < count; index++)
                {
                    try
                    {
                        AutomationElement item = found[index];
                        AutomationElement.AutomationElementInformation current = item.Current;
                        System.Windows.Rect rect = current.BoundingRectangle;
                        if (current.IsOffscreen || rect.Width <= 0 || rect.Height <= 0) continue;
                        if (String.IsNullOrWhiteSpace(current.Name) && String.IsNullOrWhiteSpace(current.AutomationId)) continue;
                        Dictionary<string, object> summary = DescribeControl(item);
                        string name = Convert.ToString(summary["name"]);
                        string automationId = Convert.ToString(summary["automationId"]);
                        if (name.Length > 100) summary["name"] = name.Substring(0, 100);
                        if (automationId.Length > 80) summary["automationId"] = automationId.Substring(0, 80);
                        controls.Add(summary);
                    }
                    catch { }
                }
            }
        }
        catch (Exception ex) { if (String.IsNullOrEmpty(accessibilityError)) accessibilityError = ex.Message; }

        return new Dictionary<string, object> {
            { "controls", controls }, { "focused", focused }, { "accessibilityError", accessibilityError }
        };
    }

    private static object Screenshot()
    {
        Rectangle bounds = VirtualScreen;
        if (bounds.Width <= 0 || bounds.Height <= 0) throw new InvalidOperationException("The desktop dimensions could not be determined.");
        Bitmap bitmap = new Bitmap(bounds.Width, bounds.Height);
        try
        {
            using (Graphics graphics = Graphics.FromImage(bitmap))
                graphics.CopyFromScreen(bounds.Left, bounds.Top, 0, 0, bitmap.Size);

            Bitmap rendered = bitmap;
            if (bitmap.Width > 1600)
            {
                int width = 1600;
                int height = (int)Math.Round(bitmap.Height * (width / (double)bitmap.Width));
                rendered = new Bitmap(width, height);
                using (Graphics graphics = Graphics.FromImage(rendered))
                {
                    graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                    graphics.DrawImage(bitmap, 0, 0, width, height);
                }
            }

            string encoded;
            try
            {
                using (MemoryStream stream = new MemoryStream())
                {
                    ImageCodecInfo codec = null;
                    foreach (ImageCodecInfo item in ImageCodecInfo.GetImageEncoders())
                        if (item.MimeType == "image/jpeg") { codec = item; break; }
                    if (codec == null) throw new InvalidOperationException("JPEG image encoder is unavailable.");
                    using (EncoderParameters parameters = new EncoderParameters(1))
                    {
                        parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 76L);
                        rendered.Save(stream, codec, parameters);
                    }
                    encoded = Convert.ToBase64String(stream.ToArray());
                }
            }
            finally { if (!Object.ReferenceEquals(rendered, bitmap)) rendered.Dispose(); }

            return new Dictionary<string, object> {
                { "ok", true }, { "mimeType", "image/jpeg" }, { "imageBase64", encoded },
                { "width", bounds.Width }, { "height", bounds.Height }
            };
        }
        finally { bitmap.Dispose(); }
    }

    private static object LaunchApp(string appName)
    {
        Dictionary<string, string> apps = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
            { "notepad", "notepad.exe" }, { "calculator", "calc.exe" }, { "paint", "mspaint.exe" },
            { "explorer", "explorer.exe" }, { "edge", "msedge.exe" }, { "chrome", "chrome.exe" },
            { "firefox", "firefox.exe" }
        };
        string executable;
        if (!apps.TryGetValue(appName, out executable)) throw new InvalidOperationException("This application is not in Cairn's launch allowlist.");
        Process.Start(new ProcessStartInfo { FileName = executable, UseShellExecute = false, CreateNoWindow = true });
        System.Threading.Thread.Sleep(700);
        return Ok("Launched " + appName + ".");
    }

    private static object FocusWindow(string handleText)
    {
        long value;
        if (!Int64.TryParse(handleText, NumberStyles.Integer, CultureInfo.InvariantCulture, out value))
            throw new ArgumentException("Invalid window handle.");
        IntPtr handle = new IntPtr(value);
        bool exists = false;
        foreach (Dictionary<string, object> window in GetWindows())
            if (Convert.ToString(window["handle"]) == handleText) { exists = true; break; }
        if (!exists) throw new InvalidOperationException("That window is no longer available. Refresh the window list.");
        ShowWindow(handle, 9);
        if (!SetForegroundWindow(handle)) throw new InvalidOperationException("Windows could not focus the selected window.");
        System.Threading.Thread.Sleep(180);
        return Ok("Focused the selected window.");
    }

    private static object Click(Dictionary<string, object> request, bool twice)
    {
        int x = GetInt(request, "x", 0), y = GetInt(request, "y", 0);
        AssertPoint(x, y);
        if (!SetCursorPos(x, y)) throw new InvalidOperationException("Windows rejected the mouse move.");
        System.Threading.Thread.Sleep(80);
        string button = GetString(request, "button", "left").ToLowerInvariant();
        uint down = button == "right" ? 0x0008u : button == "middle" ? 0x0020u : 0x0002u;
        uint up = button == "right" ? 0x0010u : button == "middle" ? 0x0040u : 0x0004u;
        int count = twice ? 2 : 1;
        for (int i = 0; i < count; i++)
        {
            Mouse(down, 0); System.Threading.Thread.Sleep(45);
            Mouse(up, 0); if (twice) System.Threading.Thread.Sleep(75);
        }
        return Ok((twice ? "Double-clicked" : "Clicked") + " at (" + x + "," + y + ").");
    }

    private static object Scroll(Dictionary<string, object> request)
    {
        int x = GetInt(request, "x", 0), y = GetInt(request, "y", 0);
        int amount = GetInt(request, "amount", 0);
        AssertPoint(x, y);
        if (amount == 0 || Math.Abs(amount) > 10) throw new ArgumentOutOfRangeException("amount", "Scroll amount must be between -10 and 10.");
        SetCursorPos(x, y);
        Mouse(0x0800u, unchecked((uint)(amount * 120)));
        return Ok("Scrolled " + amount + " notch(s).");
    }

    private static object Drag(Dictionary<string, object> request)
    {
        int x1 = GetInt(request, "x1", 0), y1 = GetInt(request, "y1", 0);
        int x2 = GetInt(request, "x2", 0), y2 = GetInt(request, "y2", 0);
        AssertPoint(x1, y1); AssertPoint(x2, y2);
        SetCursorPos(x1, y1);
        System.Threading.Thread.Sleep(80);
        Mouse(0x0002u, 0);
        try
        {
            for (int step = 1; step <= 16; step++)
            {
                int x = x1 + (int)Math.Round((x2 - x1) * (step / 16.0));
                int y = y1 + (int)Math.Round((y2 - y1) * (step / 16.0));
                SetCursorPos(x, y);
                System.Threading.Thread.Sleep(20);
            }
        }
        finally { Mouse(0x0004u, 0); }
        return Ok("Dragged to (" + x2 + "," + y2 + ").");
    }

    private static AutomationElement GetVerifiedFocusedControl(bool allowCharacterKeys)
    {
        AutomationElement element = AutomationElement.FocusedElement;
        if (element == null) throw new InvalidOperationException("Keyboard input is disabled because the focused control could not be identified.");
        AutomationElement.AutomationElementInformation current = element.Current;
        if (current.IsPassword) throw new InvalidOperationException("Cairn will not type into a password or protected input field.");
        if (allowCharacterKeys)
        {
            int id = current.ControlType.Id;
            if (id != ControlType.Edit.Id && id != ControlType.Document.Id && id != ControlType.ComboBox.Id)
                throw new InvalidOperationException("Character keys are only allowed in a verified normal text, document, or address input.");
        }
        return element;
    }

    private static object TypeText(string text)
    {
        if (String.IsNullOrEmpty(text)) throw new ArgumentException("There is no text to type.");
        if (text.Length > 5000) throw new ArgumentException("Text entry is limited to 5,000 characters per action.");
        GetVerifiedFocusedControl(true);
        UnicodeText(text);
        return Ok("Typed " + text.Length + " character(s).");
    }

    private static object KeyPress(Dictionary<string, object> request)
    {
        object raw;
        if (!request.TryGetValue("keys", out raw) || !(raw is object[])) throw new ArgumentException("Keyboard shortcut keys are missing.");
        object[] source = (object[])raw;
        if (source.Length < 1 || source.Length > 4) throw new ArgumentException("Use one to four keys in a keyboard shortcut.");
        List<string> names = new List<string>();
        List<ushort> codes = new List<ushort>();
        foreach (object item in source)
        {
            string name = Convert.ToString(item, CultureInfo.InvariantCulture).ToUpperInvariant();
            names.Add(name);
            codes.Add(GetVirtualKey(name));
        }
        bool printable = false;
        foreach (string name in names)
            if (name.Length == 1 && ((name[0] >= 'A' && name[0] <= 'Z') || (name[0] >= '0' && name[0] <= '9'))) printable = true;
        GetVerifiedFocusedControl(printable);
        try
        {
            foreach (ushort code in codes) Keyboard(code, false);
            System.Threading.Thread.Sleep(65);
        }
        finally
        {
            for (int index = codes.Count - 1; index >= 0; index--) Keyboard(codes[index], true);
        }
        return Ok("Sent keyboard shortcut " + String.Join("+", names) + ".");
    }

    private static ushort GetVirtualKey(string name)
    {
        Dictionary<string, ushort> map = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase) {
            { "CTRL", 0x11 }, { "CONTROL", 0x11 }, { "SHIFT", 0x10 }, { "ALT", 0x12 },
            { "ENTER", 0x0D }, { "RETURN", 0x0D }, { "ESC", 0x1B }, { "ESCAPE", 0x1B },
            { "TAB", 0x09 }, { "SPACE", 0x20 }, { "BACKSPACE", 0x08 }, { "DELETE", 0x2E },
            { "DEL", 0x2E }, { "HOME", 0x24 }, { "END", 0x23 }, { "PAGEUP", 0x21 },
            { "PAGEDOWN", 0x22 }, { "UP", 0x26 }, { "DOWN", 0x28 }, { "LEFT", 0x25 },
            { "RIGHT", 0x27 }, { "INSERT", 0x2D }, { "F1", 0x70 }, { "F2", 0x71 },
            { "F3", 0x72 }, { "F4", 0x73 }, { "F5", 0x74 }, { "F6", 0x75 },
            { "F7", 0x76 }, { "F8", 0x77 }, { "F9", 0x78 }, { "F10", 0x79 },
            { "F11", 0x7A }, { "F12", 0x7B }, { "WIN", 0x5B }
        };
        ushort value;
        if (map.TryGetValue(name, out value)) return value;
        if (name.Length == 1)
        {
            char c = name[0];
            if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return (ushort)c;
        }
        throw new ArgumentException("Unsupported keyboard key: " + name);
    }
}
