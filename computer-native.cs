using System;
using System.Collections;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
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
    [DllImport("user32.dll")] private static extern bool SetSystemCursor(IntPtr cursor, uint id);
    [DllImport("user32.dll")] private static extern bool SystemParametersInfo(uint action, uint param, IntPtr data, uint flags);
    [DllImport("user32.dll")] private static extern bool GetIconInfo(IntPtr icon, out IconInfo info);
    [DllImport("user32.dll")] private static extern IntPtr CreateIconIndirect(ref IconInfo info);
    [DllImport("user32.dll")] private static extern bool DestroyIcon(IntPtr icon);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr obj);
    [StructLayout(LayoutKind.Sequential)] private struct IconInfo {
        public bool IsIcon;
        public int HotX, HotY;
        public IntPtr Mask, Color;
    }
    // Every standard system cursor (arrow, text, hand, resize, wait...): while Relay works they all become Relay's pointer.
    private static readonly uint[] CursorIds = {
        32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651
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
            Thread.Sleep(c == ' ' ? 14 : 9);
        }
    }

    private static PointF[] Curve(float x0, float y0, float x1, float y1, float x2, float y2, float x3, float y3) {
        return new[] { new PointF(x0, y0), new PointF(x1, y1), new PointF(x2, y2), new PointF(x3, y3) };
    }
    // The pointer: a rounded arrow, blue with a black centre, turned 45 degrees (tip at the upper left like the system arrow).
    private static GraphicsPath PointerShape(bool inner) {
        var path = new GraphicsPath();
        if (!inner) {
            path.AddBezier(13.6f, 4.3f, 15f, 1.2f, 19f, 1.2f, 20.4f, 4.3f);
            path.AddLine(20.4f, 4.3f, 32f, 25.6f);
            path.AddBezier(32f, 25.6f, 34.2f, 29.7f, 30.9f, 33.4f, 26.6f, 32f);
            path.AddLine(26.6f, 32f, 19.3f, 29.5f);
            path.AddBezier(19.3f, 29.5f, 17.9f, 29.05f, 17.0f, 28.9f, 17.0f, 28.9f);
            path.AddBezier(17.0f, 28.9f, 16.1f, 28.9f, 15.4f, 29.1f, 14.7f, 29.5f);
            path.AddLine(14.7f, 29.5f, 7.4f, 32f);
            path.AddBezier(7.4f, 32f, 3.1f, 33.4f, -0.2f, 29.7f, 2f, 25.6f);
        } else {
            path.AddBezier(16.1f, 5.6f, 16.5f, 4.6f, 17.5f, 4.6f, 17.9f, 5.6f);
            path.AddLine(17.9f, 5.6f, 29.6f, 27f);
            path.AddBezier(29.6f, 27f, 30.8f, 29.8f, 29.3f, 29.8f, 27.5f, 29.3f);
            path.AddLine(27.5f, 29.3f, 20.2f, 26.8f);
            path.AddBezier(20.2f, 26.8f, 18.4f, 26.2f, 15.6f, 26.2f, 13.8f, 26.8f);
            path.AddLine(13.8f, 26.8f, 6.5f, 29.3f);
            path.AddBezier(6.5f, 29.3f, 4.7f, 29.8f, 3.2f, 29.8f, 4.4f, 27f);
        }
        path.CloseFigure();
        return path;
    }
    private static IntPtr MakeCursor() {
        const int size = 32;
        const float tip = 4.5f;
        using (var bitmap = new Bitmap(size, size, PixelFormat.Format32bppArgb))
        using (var graphics = Graphics.FromImage(bitmap)) {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.Clear(Color.Transparent);
            using (var matrix = new Matrix()) {
                matrix.Translate(tip, tip);
                matrix.Rotate(-45f);
                matrix.Scale(0.62f, 0.62f);
                matrix.Translate(-17f, -2f);
                graphics.Transform = matrix;
                using (var outer = PointerShape(false))
                using (var blue = new SolidBrush(Color.FromArgb(255, 85, 175, 255))) graphics.FillPath(blue, outer);
                using (var middle = PointerShape(true))
                using (var dark = new SolidBrush(Color.FromArgb(255, 6, 8, 11))) graphics.FillPath(dark, middle);
            }
            IntPtr icon = bitmap.GetHicon();
            IconInfo info;
            if (!GetIconInfo(icon, out info)) { DestroyIcon(icon); throw new InvalidOperationException("Windows could not build the Relay pointer."); }
            info.IsIcon = false;
            info.HotX = 4;
            info.HotY = 4;
            IntPtr cursor = CreateIconIndirect(ref info);
            DeleteObject(info.Mask);
            DeleteObject(info.Color);
            DestroyIcon(icon);
            if (cursor == IntPtr.Zero) throw new InvalidOperationException("Windows could not create the Relay pointer.");
            return cursor;
        }
    }
    public static Hashtable ReplaceCursor() {
        foreach (uint id in CursorIds) {
            IntPtr cursor = MakeCursor();
            if (!SetSystemCursor(cursor, id)) DestroyIcon(cursor);
        }
        return new Hashtable { {"ok", true} };
    }
    public static Hashtable RestoreCursor() {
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

    [ThreadStatic] private static uint keyPid;
    public static Hashtable Run(string op, int relayPid, long overlayHandle, int x, int y, int[] frame, string button, bool twice, int amount, string text, string key, int glide) {
        IntPtr foreground = GetForegroundWindow();
        if (foreground == IntPtr.Zero) throw new InvalidOperationException("The interactive Windows desktop is unavailable.");
        if (frame == null || frame.Length != 4) throw new InvalidOperationException("A monitor rectangle is required.");
        int left = frame[0], top = frame[1], width = frame[2], height = frame[3];
        int virtualX = GetSystemMetrics(76), virtualY = GetSystemMetrics(77);
        if (width < 32 || height < 32 || width > 10000 || height > 10000 || (long)width * height > 35000000 ||
            left < virtualX || top < virtualY || (long)left + width > virtualX + GetSystemMetrics(78) ||
            (long)top + height > virtualY + GetSystemMetrics(79))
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
                double scale = Math.Min(1, 1280.0 / Math.Max(width, height));
                int w = Math.Max(1, (int)Math.Round(width * scale)), h = Math.Max(1, (int)Math.Round(height * scale));
                using (var image = new Bitmap(bitmap, w, h))
                using (var bytes = new MemoryStream()) {
                    ImageCodecInfo codec = null;
                    foreach (ImageCodecInfo candidate in ImageCodecInfo.GetImageEncoders()) if (candidate.MimeType == "image/jpeg") codec = candidate;
                    if (codec == null) image.Save(bytes, ImageFormat.Jpeg);
                    else using (var quality = new EncoderParameters(1)) {
                        quality.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 70L);
                        image.Save(bytes, codec, quality);
                    }
                    return new Hashtable { {"image", Convert.ToBase64String(bytes.ToArray())}, {"width", w}, {"height", h} };
                }
            }
        }
        if ((GetAsyncKeyState(0x10) & 0x8000) != 0 || (GetAsyncKeyState(0x11) & 0x8000) != 0 ||
            (GetAsyncKeyState(0x12) & 0x8000) != 0 || (GetAsyncKeyState(0x5b) & 0x8000) != 0 ||
            (GetAsyncKeyState(0x5c) & 0x8000) != 0)
            throw new InvalidOperationException("Release the modifier keys before Relay resumes input.");
        if (op == "click" || op == "scroll" || op == "move") {
            var point = new Point(left + x, top + y);
            if (x < 0 || y < 0 || x >= width || y >= height) throw new InvalidOperationException("The point is outside the monitor.");
            IntPtr target = GetAncestor(WindowFromPoint(point), 2);
            CheckInputTarget(target, relayPid);
            if (glide > 0) {
                // The real (replaced) system pointer travels there: no second pointer drawn on top of it.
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
            if (!SetCursorPos(point.X, point.Y) || !GetCursorPos(out point) || point.X != left + x || point.Y != top + y ||
                GetAncestor(WindowFromPoint(point), 2) != target)
                throw new InvalidOperationException("The desktop changed before the click. Take another screenshot.");
            if (op == "click") {
                int down = button == "right" ? 8 : button == "middle" ? 32 : 2;
                Dispatch(MouseEvent(down), MouseEvent(down * 2));
                if (twice) {
                    Thread.Sleep(80);
                    if (GetCursorPos(out point) && point.X == left + x && point.Y == top + y && GetAncestor(WindowFromPoint(point), 2) == target)
                        Dispatch(MouseEvent(down), MouseEvent(down * 2));
                }
            } else if (op == "scroll") {
                Dispatch(MouseEvent(0x800, -120 * amount));
            }
        } else if (op == "key" && key != null && key.Length > 0 && key.Length <= 40) {
            CheckInputTarget(foreground, relayPid);
            if (foreground != GetForegroundWindow()) throw new InvalidOperationException("The active window changed before keyboard input.");
            uint keyThread = GetWindowThreadProcessId(foreground, out keyPid);
            SendCombo(key, GetKeyboardLayout(keyThread));
        } else if (op == "type" && text.Length > 0 && text.Length <= 1200) {
            CheckInputTarget(foreground, relayPid);
            foreach (char c in text) if (Char.IsControl(c)) throw new InvalidOperationException("Use a key action for control characters.");
            if (foreground != GetForegroundWindow()) throw new InvalidOperationException("The active window changed before keyboard input.");
            uint typeThread = GetWindowThreadProcessId(foreground, out keyPid);
            TypeText(text, GetKeyboardLayout(typeThread));
        } else {
            throw new InvalidOperationException("Unsupported computer action.");
        }
        return new Hashtable { {"ok", true} };
    }
}
