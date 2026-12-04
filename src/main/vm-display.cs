using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Media;
using System.Windows.Media.Imaging;

// The screen of a VirtualBox machine, as fast as the machine itself: frames are captured through VirtualBox's COM
// interface, compared with the previous one (a still screen costs next to nothing), encoded as JPEG by Windows' own
// imaging code and written to stdout. Mouse and keyboard events come in as lines of text on stdin.
//   in : F id width height [1]   a frame (1 = send it even if unchanged)          M x y dz buttons   absolute mouse event
//        K code code ...     keyboard scancodes   Q   quit
//   out: messages of type (1 byte), id, width, height, length (int32 each) and `length` bytes:
//        R ready (body "1" if the absolute mouse works)   X failed to start (body: reason)
//        F a JPEG frame   U the frame is unchanged   E a frame could not be taken (body: reason)
// Built by Relay with the C# compiler that comes with Windows (see vm-display.cjs).
static class Program
{
    static Stream output;

    [DllImport("msvcrt.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern int memcmp(byte[] a, byte[] b, UIntPtr count);

    static void Send(char type, int id, int width, int height, byte[] body, int length)
    {
        byte[] header = new byte[17];
        header[0] = (byte)type;
        BitConverter.GetBytes(id).CopyTo(header, 1);
        BitConverter.GetBytes(width).CopyTo(header, 5);
        BitConverter.GetBytes(height).CopyTo(header, 9);
        BitConverter.GetBytes(length).CopyTo(header, 13);
        lock (output)
        {
            output.Write(header, 0, 17);
            if (length > 0) output.Write(body, 0, length);
            output.Flush();
        }
    }

    static void SendText(char type, int id, string text)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(text ?? "");
        Send(type, id, 0, 0, bytes, bytes.Length);
    }

    [STAThread]
    static void Main(string[] args)
    {
        output = Console.OpenStandardOutput();
        StreamReader input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
        dynamic session = null;
        dynamic mouse = null;
        dynamic keyboard = null;
        dynamic display = null;
        try
        {
            dynamic vbox = Activator.CreateInstance(Type.GetTypeFromProgID("VirtualBox.VirtualBox"));
            dynamic machine = vbox.FindMachine(args[0]);
            session = Activator.CreateInstance(Type.GetTypeFromProgID("VirtualBox.Session"));
            machine.LockMachine(session, 1);
            dynamic console = session.Console;
            mouse = console.Mouse;
            keyboard = console.Keyboard;
            display = console.Display;
            SendText('R', 0, (Convert.ToInt32(mouse.AbsoluteSupported) != 0) ? "1" : "0");
        }
        catch (Exception e)
        {
            SendText('X', 0, e.Message);
            return;
        }

        byte[] previous = null;
        MemoryStream jpeg = new MemoryStream();
        string line;
        while ((line = input.ReadLine()) != null)
        {
            string[] p = line.Split(' ');
            int id = 0;
            try
            {
                if (p[0] == "Q") break;
                if (p[0] == "F")
                {
                    id = int.Parse(p[1]);
                    int w = int.Parse(p[2]);
                    int h = int.Parse(p[3]);
                    bool force = p.Length > 4 && p[4] == "1";
                    byte[] raw = (byte[])display.TakeScreenShotToArray((uint)0, (uint)w, (uint)h, (uint)0x41524742);
                    if (!force && previous != null && previous.Length == raw.Length && memcmp(previous, raw, (UIntPtr)raw.Length) == 0)
                    {
                        Send('U', id, w, h, null, 0);
                        continue;
                    }
                    previous = raw;
                    BitmapSource image = BitmapSource.Create(w, h, 96, 96, PixelFormats.Bgr32, null, raw, w * 4);
                    JpegBitmapEncoder encoder = new JpegBitmapEncoder();
                    encoder.QualityLevel = 82;
                    encoder.Frames.Add(BitmapFrame.Create(image));
                    jpeg.SetLength(0);
                    encoder.Save(jpeg);
                    Send('F', id, w, h, jpeg.GetBuffer(), (int)jpeg.Length);
                }
                else if (p[0] == "M")
                {
                    mouse.PutMouseEventAbsolute(int.Parse(p[1]), int.Parse(p[2]), int.Parse(p[3]), 0, int.Parse(p[4]));
                }
                else if (p[0] == "K")
                {
                    for (int i = 1; i < p.Length; i++)
                    {
                        if (p[i].Length > 0) keyboard.PutScancode(int.Parse(p[i]));
                    }
                }
            }
            catch (Exception e)
            {
                if (p[0] == "F") SendText('E', id, e.Message);
            }
        }
        try { session.UnlockMachine(); } catch (Exception) { }
    }
}
