// Builds moonlight-web.ico (16-256 px, 32-bit BMP frames) - a white crescent on a dark rounded tile.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

static class MakeIcon
{
    static Bitmap Draw(int s)
    {
        var bmp = new Bitmap(s, s, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.Clear(Color.Transparent);
            float r = s * 0.22f;
            var bg = Color.FromArgb(255, 14, 14, 16);
            using (var path = new GraphicsPath())
            {
                float d = r * 2, w = s - 1;
                path.AddArc(0, 0, d, d, 180, 90);
                path.AddArc(w - d, 0, d, d, 270, 90);
                path.AddArc(w - d, w - d, d, d, 0, 90);
                path.AddArc(0, w - d, d, d, 90, 90);
                path.CloseFigure();
                using (var b = new SolidBrush(bg)) g.FillPath(b, path);
                if (s >= 32)
                    using (var p = new Pen(Color.FromArgb(255, 58, 58, 64), Math.Max(1f, s / 64f))) g.DrawPath(p, path);
            }
            // crescent: white disc, then a background-coloured disc offset to the upper right
            float mr = s * 0.30f, cx = s * 0.47f, cy = s * 0.53f;
            using (var w = new SolidBrush(Color.White)) g.FillEllipse(w, cx - mr, cy - mr, mr * 2, mr * 2);
            float cr = s * 0.25f, ox = cx + s * 0.15f, oy = cy - s * 0.12f;
            using (var b = new SolidBrush(bg)) g.FillEllipse(b, ox - cr, oy - cr, cr * 2, cr * 2);
            // a small star
            if (s >= 20)
            {
                float sr = Math.Max(1f, s * 0.045f), sx = s * 0.74f, sy = s * 0.30f;
                using (var w = new SolidBrush(Color.White)) g.FillEllipse(w, sx - sr, sy - sr, sr * 2, sr * 2);
            }
        }
        return bmp;
    }

    static byte[] Frame(Bitmap bmp)
    {
        int s = bmp.Width;
        var ms = new MemoryStream();
        var bw = new BinaryWriter(ms);
        int maskStride = ((s + 31) / 32) * 4;
        // BITMAPINFOHEADER (height doubled: XOR + AND mask)
        bw.Write(40); bw.Write(s); bw.Write(s * 2); bw.Write((short)1); bw.Write((short)32);
        bw.Write(0); bw.Write(s * s * 4 + maskStride * s); bw.Write(0); bw.Write(0); bw.Write(0); bw.Write(0);
        for (int y = s - 1; y >= 0; y--)
            for (int x = 0; x < s; x++)
            {
                var c = bmp.GetPixel(x, y);
                bw.Write(c.B); bw.Write(c.G); bw.Write(c.R); bw.Write(c.A);
            }
        for (int y = s - 1; y >= 0; y--)
        {
            var row = new byte[maskStride];
            for (int x = 0; x < s; x++)
                if (bmp.GetPixel(x, y).A == 0) row[x / 8] |= (byte)(0x80 >> (x % 8));
            bw.Write(row);
        }
        return ms.ToArray();
    }

    static void Main(string[] args)
    {
        int[] sizes = { 16, 20, 24, 32, 40, 48, 64, 256 };
        var frames = new List<byte[]>();
        foreach (var s in sizes) using (var b = Draw(s)) frames.Add(Frame(b));
        using (var fs = File.Create(args[0]))
        using (var bw = new BinaryWriter(fs))
        {
            bw.Write((short)0); bw.Write((short)1); bw.Write((short)sizes.Length);
            int offset = 6 + 16 * sizes.Length;
            for (int i = 0; i < sizes.Length; i++)
            {
                bw.Write((byte)(sizes[i] >= 256 ? 0 : sizes[i])); bw.Write((byte)(sizes[i] >= 256 ? 0 : sizes[i]));
                bw.Write((byte)0); bw.Write((byte)0); bw.Write((short)1); bw.Write((short)32);
                bw.Write(frames[i].Length); bw.Write(offset);
                offset += frames[i].Length;
            }
            foreach (var f in frames) bw.Write(f);
        }
        using (var b = Draw(256)) b.Save(Path.ChangeExtension(args[0], ".png"), ImageFormat.Png);
    }
}
