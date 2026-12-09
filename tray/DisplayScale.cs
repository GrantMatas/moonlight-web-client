// Reads and changes Windows display scaling (the "Scale" setting in Settings > Display) per monitor.
// Uses the same undocumented DisplayConfig calls the Settings app uses (device info types -3/-4).
// Scale values are relative to each monitor's recommended scale.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;

class MonitorScale
{
    public string GdiName;        // \\.\DISPLAY1
    public long AdapterId;
    public uint SourceId;
    public int X, Y, Width, Height; // physical pixels, desktop coordinates
    public int Current, Recommended, Min, Max; // percent
    public override string ToString()
    {
        return string.Format("{0} {1}x{2} at {3},{4}: {5}% (recommended {6}%, allowed {7}-{8}%)", GdiName, Width, Height, X, Y, Current, Recommended, Min, Max);
    }
}

static class DisplayScale
{
    public static readonly int[] Steps = { 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500 };

    const uint QDC_ONLY_ACTIVE_PATHS = 2;
    const int PATH_SIZE = 72, MODE_SIZE = 64;

    [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint numPaths, out uint numModes);
    [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint numPaths, IntPtr paths, ref uint numModes, IntPtr modes, IntPtr topology);
    [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(IntPtr packet);
    [DllImport("user32.dll")] static extern int DisplayConfigSetDeviceInfo(IntPtr packet);

    // header: int type; uint size; LUID adapterId (8); uint id  => 20 bytes
    static IntPtr Header(int type, int size, long adapter, uint id)
    {
        var p = Marshal.AllocHGlobal(size);
        for (int i = 0; i < size; i++) Marshal.WriteByte(p, i, 0);
        Marshal.WriteInt32(p, 0, type);
        Marshal.WriteInt32(p, 4, size);
        Marshal.WriteInt64(p, 8, adapter);
        Marshal.WriteInt32(p, 16, (int)id);
        return p;
    }

    public static List<MonitorScale> List()
    {
        var result = new List<MonitorScale>();
        uint np, nm;
        if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, out np, out nm) != 0) return result;
        IntPtr paths = Marshal.AllocHGlobal((int)np * PATH_SIZE), modes = Marshal.AllocHGlobal((int)nm * MODE_SIZE);
        try
        {
            if (QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, ref np, paths, ref nm, modes, IntPtr.Zero) != 0) return result;
            var seen = new HashSet<string>();
            for (int i = 0; i < np; i++)
            {
                IntPtr path = paths + i * PATH_SIZE;
                long adapter = Marshal.ReadInt64(path, 0);
                uint sourceId = (uint)Marshal.ReadInt32(path, 8);
                uint modeIdx = (uint)Marshal.ReadInt32(path, 12);
                if (!seen.Add(adapter + ":" + sourceId)) continue; // clones share a source
                var m = new MonitorScale { AdapterId = adapter, SourceId = sourceId };

                if (modeIdx != 0xFFFFFFFF && modeIdx < nm)
                {
                    IntPtr mode = modes + (int)modeIdx * MODE_SIZE;
                    if (Marshal.ReadInt32(mode, 0) == 1) // DISPLAYCONFIG_MODE_INFO_TYPE_SOURCE
                    {
                        m.Width = Marshal.ReadInt32(mode, 16);
                        m.Height = Marshal.ReadInt32(mode, 20);
                        m.X = Marshal.ReadInt32(mode, 28);
                        m.Y = Marshal.ReadInt32(mode, 32);
                    }
                }

                // source name (type 1): header + wchar[32]
                IntPtr pn = Header(1, 20 + 64, adapter, sourceId);
                try { if (DisplayConfigGetDeviceInfo(pn) == 0) m.GdiName = Marshal.PtrToStringUni(pn + 20); }
                finally { Marshal.FreeHGlobal(pn); }

                // DPI (type -3): header + int min, cur, max (relative steps)
                IntPtr pd = Header(-3, 32, adapter, sourceId);
                try
                {
                    if (DisplayConfigGetDeviceInfo(pd) != 0) continue;
                    int min = Marshal.ReadInt32(pd, 20), cur = Marshal.ReadInt32(pd, 24), max = Marshal.ReadInt32(pd, 28);
                    int rec = Math.Abs(min);
                    Func<int, int> at = k => Steps[Math.Max(0, Math.Min(Steps.Length - 1, k))];
                    m.Recommended = at(rec); m.Current = at(rec + cur); m.Min = at(rec + min); m.Max = at(rec + max);
                }
                finally { Marshal.FreeHGlobal(pd); }
                result.Add(m);
            }
        }
        finally { Marshal.FreeHGlobal(paths); Marshal.FreeHGlobal(modes); }
        return result.OrderBy(x => x.X).ThenBy(x => x.Y).ToList();
    }

    // Sets a monitor's scale (percent). Clamped to what Windows allows for that monitor.
    public static bool Set(MonitorScale m, int percent)
    {
        int target = Array.IndexOf(Steps, Clamp(m, percent));
        int rec = Array.IndexOf(Steps, m.Recommended);
        if (target < 0 || rec < 0) return false;
        IntPtr p = Header(-4, 24, m.AdapterId, m.SourceId);
        try { Marshal.WriteInt32(p, 20, target - rec); return DisplayConfigSetDeviceInfo(p) == 0; }
        finally { Marshal.FreeHGlobal(p); }
    }

    public static int Clamp(MonitorScale m, int percent)
    {
        int best = m.Recommended, bestDiff = int.MaxValue;
        foreach (int s in Steps)
        {
            if (s < m.Min || s > m.Max) continue;
            int d = Math.Abs(s - percent);
            if (d < bestDiff) { best = s; bestDiff = d; }
        }
        return best;
    }

    // The scale that makes this monitor look like a 1080p screen at 100% (same size text everywhere).
    public static int MatchScale(MonitorScale m)
    {
        int best = 100; double bestDiff = double.MaxValue;
        foreach (int s in Steps)
        {
            if (s < m.Min || s > m.Max) continue;
            double d = Math.Abs(m.Height * 100.0 / s - 1080);
            if (d < bestDiff - 0.5) { best = s; bestDiff = d; }
        }
        return best;
    }
}
