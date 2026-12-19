using System;
using System.Collections;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class RelayDesktop {
    [StructLayout(LayoutKind.Sequential)] private struct Point {
        public int X, Y;
        public Point(int x, int y) { X = x; Y = y; }
    }
    [StructLayout(LayoutKind.Sequential)] private struct Mouse {
        public int X, Y, Data, Flags, Time;
        public IntPtr Extra;
    }
    [StructLayout(LayoutKind.Sequential)] private struct Keyboard {
        public ushort Key, Scan;
        public uint Flags, Time;
        public IntPtr Extra;
    }
    [StructLayout(LayoutKind.Explicit)] private struct InputData {
        [FieldOffset(0)] public Mouse Mouse;
        [FieldOffset(0)] public Keyboard Keyboard;
    }
    [StructLayout(LayoutKind.Sequential)] private struct Input { public uint Type; public InputData Data; }

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] private static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] private static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] private static extern short VkKeyScanEx(char ch, IntPtr layout);
    [DllImport("user32.dll")] private static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32.dll")] private static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] private static extern bool SystemParametersInfo(uint action, uint param, IntPtr data, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr CreateCursor(IntPtr instance, int hotX, int hotY, int width, int height, byte[] andPlane, byte[] xorPlane);
    [DllImport("user32.dll")] private static extern bool SetSystemCursor(IntPtr cursor, uint id);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [StructLayout(LayoutKind.Sequential)] private struct GuiThreadInfo {
        public int Size;
        public uint Flags;
        public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret;
        public int Left, Top, Right, Bottom;
    }
    // The window of the last pointer action: the keyboard goes there (not to whatever window the user is in).
    private static IntPtr lastRoot = IntPtr.Zero;
    // The taskbar and modern app frames can ignore posted keyboard messages.
    private static readonly string[] NoPost = {
        "Shell_TrayWnd", "Shell_SecondaryTrayWnd",
        "ApplicationFrameWindow", "Windows.UI.Core.CoreWindow", "Windows.UI.Composition.DesktopWindowContentBridge",
        "Microsoft.UI.Content.DesktopChildSiteBridge", "XamlExplorerHostIslandWindow"
    };

    private static readonly string[] Blocked = {
        "relay", "t3 code (beta)", "chatgpt", "lockapp", "logonui", "consent", "credentialuibroker",
        "windows terminal", "windowsterminal", "openconsole", "conhost", "cmd", "powershell", "pwsh",
        "keepass", "keepassxc", "1password", "bitwarden", "securityhealthsystray", "sechealthui"
    };
    private static readonly Hashtable Keys = new Hashtable(StringComparer.OrdinalIgnoreCase) {
        {"enter", 0x0d}, {"tab", 0x09}, {"escape", 0x1b}, {"backspace", 0x08}, {"delete", 0x2e}, {"space", 0x20},
        {"arrowleft", 0x25}, {"arrowup", 0x26}, {"arrowright", 0x27}, {"arrowdown", 0x28},
        {"home", 0x24}, {"end", 0x23}, {"pageup", 0x21}, {"pagedown", 0x22}, {"insert", 0x2d},
        {"esc", 0x1b}, {"del", 0x2e}, {"left", 0x25}, {"up", 0x26}, {"right", 0x27}, {"down", 0x28}
    };
    private static bool IsExtended(int code) {
        return (code >= 0x21 && code <= 0x2e) || code == 0x5b || code == 0x5c;
    }
    // A key by its virtual-key code, the way a real keyboard sends it (with its scan code).
    private static Input Press(ushort code, bool up) {
        uint flags = (IsExtended(code) ? 1u : 0u) | (up ? 2u : 0u);
        return KeyEvent(code, (ushort)MapVirtualKey(code, 0), flags);
    }
    // "ctrl+shift+n", "alt+f4", "win+e", "shift+delete", "f5", "enter": modifiers down, the key, modifiers up.
    private static void SendCombo(string combo, IntPtr layout) {
        string[] parts = combo.ToLowerInvariant().Split('+');
        var mods = new System.Collections.Generic.List<ushort>();
        for (int i = 0; i < parts.Length - 1; i++) {
            string name = parts[i].Trim();
            ushort code = (name == "ctrl" || name == "control") ? (ushort)0x11 : name == "shift" ? (ushort)0x10 : name == "alt" ? (ushort)0x12
                : (name == "win" || name == "meta" || name == "cmd") ? (ushort)0x5b : (ushort)0;
            if (code == 0) throw new InvalidOperationException("Unknown modifier: " + name);
            if (!mods.Contains(code)) mods.Add(code);
        }
        string keyName = parts[parts.Length - 1].Trim();
        ushort main;
        int number;
        if (keyName.Length == 0 && parts.Length > 1 && combo.EndsWith("++")) keyName = "+";
        if (Keys.ContainsKey(keyName)) main = (ushort)(int)Keys[keyName];
        else if (keyName.Length >= 2 && keyName[0] == 'f' && int.TryParse(keyName.Substring(1), out number) && number >= 1 && number <= 12) main = (ushort)(0x70 + number - 1);
        else if (keyName.Length == 1) {
            short scan = VkKeyScanEx(keyName[0], layout);
            if (scan == -1) throw new InvalidOperationException("This keyboard layout has no key for " + keyName + ".");
            main = (ushort)(scan & 0xff);
            if ((scan & 0x100) != 0 && !mods.Contains((ushort)0x10)) mods.Add(0x10);
        } else throw new InvalidOperationException("Unsupported key: " + keyName);
        var inputs = new System.Collections.Generic.List<Input>();
        foreach (ushort mod in mods) inputs.Add(Press(mod, false));
        inputs.Add(Press(main, false));
        inputs.Add(Press(main, true));
        for (int i = mods.Count - 1; i >= 0; i--) inputs.Add(Press(mods[i], true));
        Dispatch(inputs.ToArray());
    }
    // Text, one character at a time like a person typing: a real key (so the app sees a normal key press) when the
    // layout has one, a Unicode packet otherwise, and a short pause after each character so no app drops or repeats one.
    private static void TypeText(string text, IntPtr layout) {
        foreach (char c in text) {
            // Plain keyboard characters go as keys; anything else (accents, symbols, emoji) as an exact Unicode packet.
            // Characters that are dead keys on some layouts (~ ^ ` ' ") would swallow the next character, so they go as packets too.
            short scan = c < 0x7f && "~^`'\"".IndexOf(c) < 0 ? VkKeyScanEx(c, layout) : (short)-1;
            Input[] burst;
            if (scan != -1 && (scan & 0x600) == 0) {
                ushort code = (ushort)(scan & 0xff);
                if ((scan & 0x100) != 0)
                    burst = new[] { Press(0x10, false), Press(code, false), Press(code, true), Press(0x10, true) };
                else burst = new[] { Press(code, false), Press(code, true) };
            } else burst = new[] { KeyEvent(0, c, 4), KeyEvent(0, c, 6) };
            Dispatch(burst);
            Thread.Sleep(c == ' ' ? 6 : 4);
        }
    }

    // Hide system cursors while the AI pointer is moving; RestoreCursor brings them back immediately and releases any held button.
    private static int heldButtonUp = 0;
    public static Hashtable HideCursor() {
        uint[] ids = { 32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651 };
        var andPlane = new byte[128]; for (int i = 0; i < andPlane.Length; i++) andPlane[i] = 0xFF;
        var xorPlane = new byte[128];
        foreach (uint id in ids) {
            IntPtr blank = CreateCursor(IntPtr.Zero, 0, 0, 32, 32, andPlane, xorPlane);
            if (blank != IntPtr.Zero) SetSystemCursor(blank, id);
        }
        return new Hashtable { {"ok", true} };
    }
    public static Hashtable RestoreCursor() {
        if (heldButtonUp != 0) {
            int up = heldButtonUp;
            heldButtonUp = 0;
            try { SendInput(1, new[] { MouseEvent(up) }, Marshal.SizeOf(typeof(Input))); } catch { }
        }
        SystemParametersInfo(0x57, 0, IntPtr.Zero, 0);
        return new Hashtable { {"ok", true} };
    }

    public static void EnableDpi() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
    }

    private static void Dispatch(params Input[] inputs) {
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length)
            throw new InvalidOperationException("Windows blocked input to this app.");
    }
    private static Input MouseEvent(int flags, int value = 0) {
        return new Input { Data = new InputData { Mouse = new Mouse { Flags = flags, Data = value } } };
    }
    // Hardware absolute mouse move across the full multi-monitor virtual desktop (MOUSEEVENTF_MOVE | ABSOLUTE | VIRTUALDESK).
    // Required for WinUI 3 / Windows 11 Paint and pointer-API apps that ignore SetCursorPos during drag strokes.
    private static Input MouseMoveAbs(int absX, int absY) {
        int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77);
        int vw = Math.Max(1, GetSystemMetrics(78)), vh = Math.Max(1, GetSystemMetrics(79));
        int nx = (int)Math.Round(((absX - vx) + 0.5) * 65535.0 / vw);
        int ny = (int)Math.Round(((absY - vy) + 0.5) * 65535.0 / vh);
        return new Input { Data = new InputData { Mouse = new Mouse { X = nx, Y = ny, Flags = 0xC001 } } };
    }
    private static Input KeyEvent(ushort key, ushort scan, uint flags) {
        return new Input { Type = 1, Data = new InputData { Keyboard = new Keyboard { Key = key, Scan = scan, Flags = flags } } };
    }

    private static void CheckInputTarget(IntPtr hwnd, int relayPid) {
        uint pid;
        if (hwnd == IntPtr.Zero || GetWindowThreadProcessId(hwnd, out pid) == 0)
            throw new InvalidOperationException("Windows has no usable input target.");
        using (Process process = Process.GetProcessById((int)pid)) {
            if (pid == relayPid || Array.Exists(Blocked, name => name.Equals(process.ProcessName, StringComparison.OrdinalIgnoreCase)))
                throw new InvalidOperationException("Computer Use cannot send input to this window.");
        }
    }

    private static string ClassOf(IntPtr hwnd) {
        var text = new StringBuilder(256);
        return GetClassName(hwnd, text, 256) > 0 ? text.ToString() : "";
    }
    private static bool Postable(IntPtr hit, IntPtr root) {
        if (hit == IntPtr.Zero || root == IntPtr.Zero) return false;
        return Array.IndexOf(NoPost, ClassOf(hit)) < 0 && Array.IndexOf(NoPost, ClassOf(root)) < 0;
    }
    // Where keys go: the focused control of the window of the last pointer action; before any, the active window (never Relay).
    private static IntPtr KeyTarget(int relayPid, out IntPtr root) {
        root = lastRoot != IntPtr.Zero && IsWindow(lastRoot) ? lastRoot : GetForegroundWindow();
        if (root == IntPtr.Zero) throw new InvalidOperationException("The interactive Windows desktop is unavailable.");
        uint pid;
        uint thread = GetWindowThreadProcessId(root, out pid);
        if (pid == (uint)relayPid) throw new InvalidOperationException("Click the window you want to use first: the keyboard goes to the window of the last click.");
        CheckInputTarget(root, relayPid);
        var info = new GuiThreadInfo();
        info.Size = Marshal.SizeOf(typeof(GuiThreadInfo));
        return GetGUIThreadInfo(thread, ref info) && info.Focus != IntPtr.Zero ? info.Focus : root;
    }
    private static int VirtualKey(string key) {
        string name = key.Trim().ToLowerInvariant();
        int number;
        if (name.Length == 0 || name.IndexOf('+') >= 0) return -1;
        if (Keys.ContainsKey(name)) return (int)Keys[name];
        if (name.Length >= 2 && name[0] == 'f' && int.TryParse(name.Substring(1), out number) && number >= 1 && number <= 12) return 0x70 + number - 1;
        return -1;
    }
    private static void PostKey(IntPtr focus, int code) {
        uint scan = MapVirtualKey((uint)code, 0);
        int extended = IsExtended(code) ? 1 << 24 : 0;
        int down = 1 | (int)(scan << 16) | extended;
        PostMessage(focus, 0x100, new IntPtr(code), new IntPtr(down));
        // Keys that also make a character (Enter, Tab, Backspace, Escape, Space) send it, as a keyboard does.
        if (code == 0x0d || code == 0x09 || code == 0x08 || code == 0x1b || code == 0x20) PostMessage(focus, 0x102, new IntPtr(code), new IntPtr(down));
        PostMessage(focus, 0x101, new IntPtr(code), new IntPtr(unchecked(down | (int)0xC0000000)));
    }
    // Real input (a combination with Ctrl, Alt, Win or Shift; a modern app frame) needs the window in front.
    private static void Activate(IntPtr hwnd) {
        IntPtr front = GetForegroundWindow();
        if (front == hwnd) return;
        uint pid;
        uint frontThread = GetWindowThreadProcessId(front, out pid), mine = GetCurrentThreadId();
        AttachThreadInput(mine, frontThread, true);
        try {
            if (IsIconic(hwnd)) ShowWindow(hwnd, 9);
            SetForegroundWindow(hwnd);
        } finally { AttachThreadInput(mine, frontThread, false); }
        Thread.Sleep(150);
        if (GetForegroundWindow() != hwnd) throw new InvalidOperationException("Windows would not bring that window to the front.");
    }
    private static void RequireFreeModifiers() {
        if ((GetAsyncKeyState(0x10) & 0x8000) != 0 || (GetAsyncKeyState(0x11) & 0x8000) != 0 ||
            (GetAsyncKeyState(0x12) & 0x8000) != 0 || (GetAsyncKeyState(0x5b) & 0x8000) != 0 ||
            (GetAsyncKeyState(0x5c) & 0x8000) != 0)
            throw new InvalidOperationException("Release the modifier keys before Relay resumes input.");
    }
    public static void ForgetTarget() { lastRoot = IntPtr.Zero; }

    [ThreadStatic] private static uint keyPid;
    public static Hashtable Run(string op, int relayPid, long overlayHandle, int x, int y, int[] frame, string button, bool twice, int amount, string text, string key, int glide, int[] path = null, int dragMs = 0) {
        IntPtr foreground = GetForegroundWindow();
        if (foreground == IntPtr.Zero) throw new InvalidOperationException("The interactive Windows desktop is unavailable.");
        if (frame == null || frame.Length != 4) throw new InvalidOperationException("A monitor rectangle is required.");
        int left = frame[0], top = frame[1], width = frame[2], height = frame[3];
        int virtualX = GetSystemMetrics(76), virtualY = GetSystemMetrics(77);
        int virtualRight = virtualX + GetSystemMetrics(78), virtualBottom = virtualY + GetSystemMetrics(79);
        const int slack = 8;
        if (width < 32 || height < 32 || width > 10000 || height > 10000 || (long)width * height > 35000000 ||
            left < virtualX - slack || top < virtualY - slack || (long)left + width > virtualRight + slack ||
            (long)top + height > virtualBottom + slack)
            throw new InvalidOperationException("The monitor bounds changed or are unsupported. Take another screenshot.");
        // Clamp minor 1-8px rounding drift from mixed-DPI dipToScreenRect on secondary displays.
        if (left < virtualX) { width -= (virtualX - left); left = virtualX; }
        if (top < virtualY) { height -= (virtualY - top); top = virtualY; }
        if (left + width > virtualRight) width = virtualRight - left;
        if (top + height > virtualBottom) height = virtualBottom - top;
        if (width < 32 || height < 32)
            throw new InvalidOperationException("The monitor bounds changed or are unsupported. Take another screenshot.");
        if (op == "overlay") {
            var overlay = new IntPtr(overlayHandle);
            uint owner;
            if (GetWindowThreadProcessId(overlay, out owner) == 0 || owner != relayPid ||
                !SetWindowPos(overlay, new IntPtr(-1), left, top, width, height, 0x0610))
                throw new InvalidOperationException("Windows could not position the Relay desktop overlay.");
            return new Hashtable { {"ok", true} };
        }
        if (op == "screenshot") {
            using (var bitmap = new Bitmap(width, height, PixelFormat.Format24bppRgb))
            using (var graphics = Graphics.FromImage(bitmap)) {
                graphics.CopyFromScreen(left, top, 0, 0, bitmap.Size, CopyPixelOperation.SourceCopy);
                // Large enough that small toolbar buttons (Paint's tools, colours, sizes) can be told apart and hit.
                double scale = Math.Min(1.0, 1568.0 / Math.Max(width, height));
                int w = Math.Max(1, (int)Math.Round(width * scale)), h = Math.Max(1, (int)Math.Round(height * scale));
                using (var image = new Bitmap(w, h, PixelFormat.Format24bppRgb))
                using (var scaled = Graphics.FromImage(image))
                using (var bytes = new MemoryStream()) {
                    scaled.InterpolationMode = InterpolationMode.Bilinear;
                    scaled.CompositingQuality = CompositingQuality.HighSpeed;
                    scaled.SmoothingMode = SmoothingMode.HighSpeed;
                    scaled.DrawImage(bitmap, new Rectangle(0, 0, w, h), new Rectangle(0, 0, width, height), GraphicsUnit.Pixel);
                    Hashtable cursorInfo = null;
                    Point cur;
                    if (GetCursorPos(out cur) && cur.X >= left && cur.Y >= top && cur.X < left + width && cur.Y < top + height) {
                        int cx = Math.Min(w - 1, Math.Max(0, (int)Math.Round((cur.X - left) * (double)w / width)));
                        int cy = Math.Min(h - 1, Math.Max(0, (int)Math.Round((cur.Y - top) * (double)h / height)));
                        cursorInfo = new Hashtable { {"x", cx}, {"y", cy} };
                        // Draw a crisp tiny crosshair at the actual cursor position so the model gets exact visual feedback.
                        using (var outer = new Pen(Color.FromArgb(220, 0, 0, 0), 3f))
                        using (var inner = new Pen(Color.FromArgb(245, 255, 70, 70), 1.5f)) {
                            scaled.DrawEllipse(outer, cx - 5, cy - 5, 10, 10);
                            scaled.DrawEllipse(inner, cx - 5, cy - 5, 10, 10);
                            scaled.DrawLine(outer, cx - 9, cy, cx - 3, cy);
                            scaled.DrawLine(outer, cx + 3, cy, cx + 9, cy);
                            scaled.DrawLine(outer, cx, cy - 9, cx, cy - 3);
                            scaled.DrawLine(outer, cx, cy + 3, cx, cy + 9);
                            scaled.DrawLine(inner, cx - 9, cy, cx - 3, cy);
                            scaled.DrawLine(inner, cx + 3, cy, cx + 9, cy);
                            scaled.DrawLine(inner, cx, cy - 9, cx, cy - 3);
                            scaled.DrawLine(inner, cx, cy + 3, cx, cy + 9);
                        }
                    }
                    ImageCodecInfo codec = null;
                    foreach (ImageCodecInfo candidate in ImageCodecInfo.GetImageEncoders()) if (candidate.MimeType == "image/jpeg") codec = candidate;
                    if (codec == null) image.Save(bytes, ImageFormat.Jpeg);
                    else using (var quality = new EncoderParameters(1)) {
                        quality.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 78L);
                        image.Save(bytes, codec, quality);
                    }
                    var res = new Hashtable { {"image", Convert.ToBase64String(bytes.ToArray())}, {"width", w}, {"height", h} };
                    if (cursorInfo != null) res["cursor"] = cursorInfo;
                    return res;
                }
            }
        }
        if (op == "click" || op == "scroll" || op == "move" || op == "drag") {
            var point = new Point(left + x, top + y);
            if (x < 0 || y < 0 || x >= width || y >= height) throw new InvalidOperationException("The point is outside the monitor.");
            if (op == "drag") {
                if (path == null || path.Length < 2 || (path.Length % 2) != 0)
                    throw new InvalidOperationException("Drag requires at least one destination point.");
                for (int i = 0; i < path.Length; i += 2) {
                    if (path[i] < 0 || path[i + 1] < 0 || path[i] >= width || path[i + 1] >= height)
                        throw new InvalidOperationException("A drag point is outside the monitor.");
                }
            }
            IntPtr hit = WindowFromPoint(point);
            IntPtr target = GetAncestor(hit, 2);
            CheckInputTarget(target, relayPid);
            RequireFreeModifiers();
            lastRoot = target;
            if (glide > 0) {
                Point start;
                if (GetCursorPos(out start)) {
                    var watch = Stopwatch.StartNew();
                    while (watch.ElapsedMilliseconds < glide) {
                        double t = watch.ElapsedMilliseconds / (double)glide;
                        double e = t < 0.5 ? 4 * t * t * t : 1 - Math.Pow(-2 * t + 2, 3) / 2;
                        SetCursorPos(start.X + (int)Math.Round((point.X - start.X) * e), start.Y + (int)Math.Round((point.Y - start.Y) * e));
                        Thread.Sleep(7);
                    }
                }
            }
            if (!SetCursorPos(point.X, point.Y) || !GetCursorPos(out point) ||
                Math.Abs(point.X - (left + x)) > 2 || Math.Abs(point.Y - (top + y)) > 2 ||
                (op != "drag" && GetAncestor(WindowFromPoint(point), 2) != target))
                throw new InvalidOperationException("The desktop changed before the click. Take another screenshot.");
            if (op == "click") {
                int down = button == "right" ? 8 : button == "middle" ? 32 : 2;
                // SetCursorPos makes no pointer input, so WinUI apps (Windows 11 Paint, Settings) would not know the pointer is
                // over the button and could drop the press. A real move first, then a press held for a moment like a hand does.
                Dispatch(MouseMoveAbs(left + x, top + y));
                Thread.Sleep(45);
                Dispatch(MouseEvent(down));
                Thread.Sleep(35);
                Dispatch(MouseEvent(down * 2));
                if (twice) {
                    Thread.Sleep(70);
                    if (GetCursorPos(out point) && Math.Abs(point.X - (left + x)) <= 2 && Math.Abs(point.Y - (top + y)) <= 2 && GetAncestor(WindowFromPoint(point), 2) == target) {
                        Dispatch(MouseEvent(down));
                        Thread.Sleep(35);
                        Dispatch(MouseEvent(down * 2));
                    }
                }
            } else if (op == "drag") {
                // Bring the target window to front first so the initial drag stroke draws immediately instead of only focusing the window.
                try { if (GetForegroundWindow() != target) { Activate(target); Thread.Sleep(120); } } catch { }
                int startX = left + x, startY = top + y;
                // Hover at the start first: drawing apps begin a stroke only where they already saw the pointer.
                Dispatch(MouseMoveAbs(startX, startY));
                Thread.Sleep(40);
                Dispatch(MouseMoveAbs(startX, startY));
                Thread.Sleep(30);
                int down = button == "right" ? 8 : button == "middle" ? 32 : 2;
                int up = down * 2;
                int segCount = path.Length / 2;
                double[] segLens = new double[segCount];
                double totalLen = 0;
                int px = startX, py = startY;
                for (int i = 0; i < segCount; i++) {
                    int nx = left + path[i * 2], ny = top + path[i * 2 + 1];
                    double len = Math.Sqrt((double)(nx - px) * (nx - px) + (double)(ny - py) * (ny - py));
                    segLens[i] = len;
                    totalLen += len;
                    px = nx; py = ny;
                }
                int totalMs = dragMs > 0 ? dragMs : (int)Math.Max(250, Math.Min(2500, totalLen * 1.2));
                heldButtonUp = up;
                Dispatch(MouseEvent(down));
                try {
                    // Ink canvases need the press to register before the pointer moves, or the stroke is lost.
                    Thread.Sleep(70);
                    px = startX; py = startY;
                    for (int i = 0; i < segCount; i++) {
                        int nx = left + path[i * 2], ny = top + path[i * 2 + 1];
                        int segMs = totalLen > 0 ? (int)Math.Max(16, Math.Round(totalMs * (segLens[i] / totalLen))) : 16;
                        // Small, evenly timed moves (about 4 px, at least 8 ms apart) so the app records every point.
                        int steps = Math.Max(4, Math.Min(400, (int)Math.Ceiling(Math.Max(segLens[i] / 4.0, segMs / 12.0))));
                        int sleepPerStep = Math.Max(8, segMs / steps);
                        for (int s = 1; s <= steps; s++) {
                            double t = s / (double)steps;
                            int cx = px + (int)Math.Round((nx - px) * t);
                            int cy = py + (int)Math.Round((ny - py) * t);
                            Dispatch(MouseMoveAbs(cx, cy));
                            Thread.Sleep(sleepPerStep);
                        }
                        px = nx; py = ny;
                    }
                    Dispatch(MouseMoveAbs(px, py));
                    Thread.Sleep(60);
                } finally {
                    heldButtonUp = 0;
                    Dispatch(MouseEvent(up));
                }
            } else if (op == "scroll") {
                Dispatch(MouseEvent(0x800, -120 * amount));
            }
        } else if (op == "key" && key != null && key.Length > 0 && key.Length <= 40) {
            IntPtr root;
            IntPtr focus = KeyTarget(relayPid, out root);
            int code = VirtualKey(key);
            if (code > 0 && Postable(focus, root)) {
                PostKey(focus, code);
                return new Hashtable { {"ok", true}, {"virtual", true} };
            }
            // A combination with Ctrl, Alt, Win or Shift: real keys, so the window of the AI comes to the front for it.
            RequireFreeModifiers();
            Activate(root);
            uint keyThread = GetWindowThreadProcessId(root, out keyPid);
            SendCombo(key, GetKeyboardLayout(keyThread));
        } else if (op == "type" && text.Length > 0 && text.Length <= 1200) {
            foreach (char c in text) if (Char.IsControl(c)) throw new InvalidOperationException("Use a key action for control characters.");
            IntPtr root;
            IntPtr focus = KeyTarget(relayPid, out root);
            if (Postable(focus, root)) {
                foreach (char c in text) { PostMessage(focus, 0x102, new IntPtr(c), new IntPtr(1)); Thread.Sleep(2); }
                return new Hashtable { {"ok", true}, {"virtual", true} };
            }
            RequireFreeModifiers();
            Activate(root);
            uint typeThread = GetWindowThreadProcessId(root, out keyPid);
            TypeText(text, GetKeyboardLayout(typeThread));
        } else {
            throw new InvalidOperationException("Unsupported computer action.");
        }
        return new Hashtable { {"ok", true} };
    }
}
