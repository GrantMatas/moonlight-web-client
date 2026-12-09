// Moonlight Web tray app.
// Runs moonlight-web-stream's web-server.exe hidden (no console window to close by accident),
// restarts it if it stops, and puts an icon with a menu in the notification area.
// Settings: tray-config.json next to this exe (see tray-config.example.json).
// Builds with the C# compiler that ships with Windows (.NET Framework 4.x, C# 5): see scripts\build-tray.ps1.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Management;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

static class Program
{
    [STAThread]
    static void Main()
    {
        bool created;
        using (var mutex = new Mutex(true, "Local\\MoonlightWebClientTray", out created))
        {
            if (!created) return; // already running
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new TrayApp());
            GC.KeepAlive(mutex);
        }
    }
}

class TrayConfig
{
    public string ServerExe = "web-server.exe"; // relative to the tray exe's folder, or absolute
    public string ServerArgs = "";
    public int Port = 8443;
    public string PublicUrl = "";               // optional, e.g. https://stream.example.com
    public string LogDir = "logs";
    public int MaxLogMB = 25;

    public static TrayConfig Load(string path, out string error)
    {
        error = null;
        var c = new TrayConfig();
        if (!File.Exists(path)) return c;
        try
        {
            var d = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
            object v;
            if (d.TryGetValue("serverExe", out v) && v is string && ((string)v).Length > 0) c.ServerExe = (string)v;
            if (d.TryGetValue("serverArgs", out v) && v is string) c.ServerArgs = (string)v;
            if (d.TryGetValue("port", out v) && v != null) c.Port = Convert.ToInt32(v);
            if (d.TryGetValue("publicUrl", out v) && v is string) c.PublicUrl = ((string)v).Trim().TrimEnd('/');
            if (d.TryGetValue("logDir", out v) && v is string && ((string)v).Length > 0) c.LogDir = (string)v;
            if (d.TryGetValue("maxLogMB", out v) && v != null) c.MaxLogMB = Math.Max(1, Convert.ToInt32(v));
        }
        catch (Exception ex) { error = ex.Message; }
        return c;
    }
}

class TrayApp : ApplicationContext
{
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string RunName = "Moonlight Web";

    readonly TrayConfig cfg;
    readonly string baseDir, serverExe, serverDir, logPath, prevLogPath;
    readonly NotifyIcon tray;
    readonly ToolStripMenuItem statusItem, startStopItem, restartItem, startupItem, scaleItem;
    ScaleHotkeys hotkeys;
    readonly System.Windows.Forms.Timer watch;
    readonly Icon iconOn, iconOff;
    readonly object logLock = new object();

    Process server;
    bool ownsServer;
    bool wantRunning = true;
    StreamWriter log;
    DateTime lastStart = DateTime.MinValue;
    int quickFails;
    string lastState = "";

    public TrayApp()
    {
        baseDir = Path.GetDirectoryName(Application.ExecutablePath);
        string cfgError;
        cfg = TrayConfig.Load(Path.Combine(baseDir, "tray-config.json"), out cfgError);
        serverExe = Path.GetFullPath(Path.Combine(baseDir, cfg.ServerExe));
        serverDir = Path.GetDirectoryName(serverExe);
        var logDir = Path.GetFullPath(Path.Combine(baseDir, cfg.LogDir));
        try { Directory.CreateDirectory(logDir); } catch { }
        logPath = Path.Combine(logDir, "server.log");
        prevLogPath = Path.Combine(logDir, "server.prev.log");

        iconOn = LoadIcon();
        iconOff = Grey(iconOn);

        var menu = new ContextMenuStrip();
        statusItem = new ToolStripMenuItem("Starting...") { Enabled = false };
        var items = new List<ToolStripItem> { statusItem, new ToolStripSeparator() };

        bool hasPublic = cfg.PublicUrl.Length > 0;
        if (hasPublic)
        {
            var openPublic = new ToolStripMenuItem("Open " + cfg.PublicUrl.Replace("https://", "").Replace("http://", ""), null, delegate { Open(cfg.PublicUrl); });
            openPublic.Font = new Font(openPublic.Font, FontStyle.Bold);
            items.Add(openPublic);
        }
        var openTs = new ToolStripMenuItem("Open via Tailscale", null, delegate { Open(TailscaleUrl(true)); });
        var openLocal = new ToolStripMenuItem("Open on this PC", null, delegate { Open(LocalUrl()); });
        if (!hasPublic) openLocal.Font = new Font(openLocal.Font, FontStyle.Bold);
        items.Add(openLocal);
        items.Add(openTs);
        if (hasPublic) items.Add(new ToolStripMenuItem("Copy public link", null, delegate { CopyLink(cfg.PublicUrl); }));
        items.Add(new ToolStripMenuItem("Copy Tailscale link", null, delegate { CopyLink(TailscaleUrl(true)); }));
        items.Add(new ToolStripSeparator());
        startStopItem = new ToolStripMenuItem("Stop server", null, delegate { ToggleServer(); });
        restartItem = new ToolStripMenuItem("Restart server", null, delegate { RestartServer(); });
        items.Add(startStopItem);
        items.Add(restartItem);
        items.Add(new ToolStripMenuItem("Show log", null, delegate { ShowLog(); }));
        items.Add(new ToolStripMenuItem("Open folder", null, delegate { Process.Start("explorer.exe", "\"" + serverDir + "\""); }));
        items.Add(new ToolStripSeparator());
        scaleItem = new ToolStripMenuItem("Display scale");
        scaleItem.DropDownItems.Add("(loading)");
        items.Add(scaleItem);
        items.Add(new ToolStripSeparator());
        startupItem = new ToolStripMenuItem("Start with Windows", null, delegate { ToggleStartup(); });
        items.Add(startupItem);
        items.Add(new ToolStripMenuItem("Quit", null, delegate { Quit(); }));
        menu.Items.AddRange(items.ToArray());
        menu.Opening += delegate { startupItem.Checked = StartupEnabled(); BuildScaleMenu(); };

        tray = new NotifyIcon { Icon = iconOff, Text = "Moonlight Web", ContextMenuStrip = menu, Visible = true };
        tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) Open(hasPublic ? cfg.PublicUrl : LocalUrl()); };

        watch = new System.Windows.Forms.Timer { Interval = 2000 };
        watch.Tick += delegate { Tick(); };
        watch.Start();

        Application.ApplicationExit += delegate { Cleanup(); };
        SystemEvents.SessionEnding += delegate { Cleanup(); };

        if (cfgError != null) Balloon("tray-config.json has an error", cfgError + " Using defaults.", ToolTipIcon.Warning);
        EnsureServer();
        UpdateUi();
        hotkeys = new ScaleHotkeys(OnScaleHotkey);
    }

    // ---------- display scale ----------
    // Hotkeys (sent by the stream menu): Ctrl+Alt+Shift+<key>. Monitors are numbered left to right.
    // Monitor n (0-4) at 100/125/150/175/200% = ScaleHotkeys.Keys[n*5 + step]; M = make all match.
    void OnScaleHotkey(int index)
    {
        var mons = DisplayScale.List();
        if (index == ScaleHotkeys.MatchIndex) { MatchAll(mons); return; }
        int mon = index / 5, step = index % 5;
        if (mon >= mons.Count) return;
        DisplayScale.Set(mons[mon], DisplayScale.Steps[step]);
    }

    void MatchAll(List<MonitorScale> mons)
    {
        foreach (var m in mons)
        {
            int want = DisplayScale.MatchScale(m);
            if (m.Current != want) DisplayScale.Set(m, want);
        }
    }

    void BuildScaleMenu()
    {
        scaleItem.DropDownItems.Clear();
        List<MonitorScale> mons;
        try { mons = DisplayScale.List(); } catch { mons = new List<MonitorScale>(); }
        if (mons.Count == 0) { scaleItem.DropDownItems.Add(new ToolStripMenuItem("Couldn't read displays") { Enabled = false }); return; }
        var match = new ToolStripMenuItem("Make all displays match", null, delegate { MatchAll(DisplayScale.List()); });
        match.ToolTipText = "Text looks the same size on every display (like 1080p at 100%)";
        scaleItem.DropDownItems.Add(match);
        scaleItem.DropDownItems.Add(new ToolStripSeparator());
        for (int i = 0; i < mons.Count; i++)
        {
            var m = mons[i];
            var item = new ToolStripMenuItem(string.Format("Display {0} ({1}x{2}): {3}%", i + 1, m.Width, m.Height, m.Current));
            foreach (int s in DisplayScale.Steps)
            {
                if (s < m.Min || s > m.Max) continue;
                int pct = s; var mm = m;
                var opt = new ToolStripMenuItem(pct + "%" + (pct == m.Recommended ? " (recommended)" : ""), null, delegate { DisplayScale.Set(mm, pct); });
                opt.Checked = pct == m.Current;
                item.DropDownItems.Add(opt);
            }
            scaleItem.DropDownItems.Add(item);
        }
    }

    // ---------- server process ----------
    void Tick()
    {
        if (wantRunning && !Alive())
        {
            if (server != null)
            {
                bool quick = (DateTime.Now - lastStart).TotalSeconds < 15;
                quickFails = quick ? quickFails + 1 : 0;
                server = null;
                if (quickFails >= 5)
                {
                    wantRunning = false;
                    Balloon("Moonlight Web keeps stopping", "It stopped 5 times right after starting. Open the log from the tray menu.", ToolTipIcon.Error);
                }
                else Balloon("Moonlight Web restarted", "The server stopped unexpectedly and was started again.", ToolTipIcon.Warning);
            }
            if (wantRunning) EnsureServer();
        }
        UpdateUi();
    }

    bool Alive()
    {
        try { return server != null && !server.HasExited; } catch { return false; }
    }

    void EnsureServer()
    {
        if (Alive()) return;
        var existing = FindRunningServer();
        if (existing != null) { server = existing; ownsServer = false; lastStart = DateTime.Now; return; }
        StartServer();
    }

    // An already-running copy of our server exe (same path, same arguments) is adopted instead of
    // starting a second one. Copies started with other arguments (e.g. a test config) are left alone.
    Process FindRunningServer()
    {
        try
        {
            string name = Path.GetFileName(serverExe).Replace("'", "''");
            using (var q = new ManagementObjectSearcher("SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process WHERE Name='" + name + "'"))
                foreach (ManagementObject mo in q.Get())
                {
                    var exe = mo["ExecutablePath"] as string;
                    if (exe == null || !string.Equals(Path.GetFullPath(exe), serverExe, StringComparison.OrdinalIgnoreCase)) continue;
                    if (ArgsOf((mo["CommandLine"] as string) ?? "") != cfg.ServerArgs.Trim()) continue;
                    try { return Process.GetProcessById(Convert.ToInt32(mo["ProcessId"])); } catch { }
                }
        }
        catch { }
        return null;
    }

    static string ArgsOf(string cmd)
    {
        cmd = cmd.Trim();
        if (cmd.StartsWith("\"")) { int i = cmd.IndexOf('"', 1); return i < 0 ? "" : cmd.Substring(i + 1).Trim(); }
        int sp = cmd.IndexOf(' ');
        return sp < 0 ? "" : cmd.Substring(sp + 1).Trim();
    }

    void StartServer()
    {
        if (!File.Exists(serverExe))
        {
            wantRunning = false;
            Balloon("Moonlight Web", "Can't find " + serverExe + ". Check serverExe in tray-config.json.", ToolTipIcon.Error);
            return;
        }
        OpenLog(true);
        var psi = new ProcessStartInfo(serverExe, cfg.ServerArgs)
        {
            WorkingDirectory = serverDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        try
        {
            var p = new Process { StartInfo = psi };
            p.OutputDataReceived += (s, e) => { if (e.Data != null) WriteLog(e.Data); };
            p.ErrorDataReceived += (s, e) => { if (e.Data != null) WriteLog(e.Data); };
            p.Start();
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
            server = p; ownsServer = true; lastStart = DateTime.Now;
        }
        catch (Exception ex)
        {
            wantRunning = false;
            Balloon("Moonlight Web couldn't start", ex.Message, ToolTipIcon.Error);
        }
    }

    void StopServer()
    {
        wantRunning = false;
        var p = server; server = null;
        if (p == null) p = FindRunningServer();
        if (p != null)
        {
            try { if (!p.HasExited) { p.Kill(); p.WaitForExit(5000); } } catch { }
        }
        UpdateUi();
    }

    void ToggleServer()
    {
        if (wantRunning || Alive()) StopServer();
        else { wantRunning = true; quickFails = 0; EnsureServer(); UpdateUi(); }
    }

    void RestartServer()
    {
        StopServer();
        Thread.Sleep(800);
        wantRunning = true; quickFails = 0;
        StartServer();
        UpdateUi();
    }

    // ---------- log ----------
    void OpenLog(bool rotate)
    {
        lock (logLock)
        {
            if (log != null) { try { log.Dispose(); } catch { } log = null; }
            try
            {
                if (rotate && File.Exists(logPath))
                {
                    if (File.Exists(prevLogPath)) File.Delete(prevLogPath);
                    File.Move(logPath, prevLogPath);
                }
                var fs = new FileStream(logPath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
                log = new StreamWriter(fs, new UTF8Encoding(false)) { AutoFlush = true };
            }
            catch { log = null; }
        }
    }

    void WriteLog(string line)
    {
        lock (logLock)
        {
            if (log == null) return;
            try
            {
                log.WriteLine(line);
                if (log.BaseStream.Length > cfg.MaxLogMB * 1024L * 1024L) OpenLog(true);
            }
            catch { }
        }
    }

    void ShowLog()
    {
        if (!ownsServer && Alive())
            MessageBox.Show("The server was already running when the tray app started, so its output isn't being captured.\nRestart the server from this menu to capture a fresh log.", "Moonlight Web", MessageBoxButtons.OK, MessageBoxIcon.Information);
        var path = File.Exists(logPath) ? logPath : prevLogPath;
        if (File.Exists(path)) Process.Start("notepad.exe", "\"" + path + "\"");
    }

    // ---------- UI ----------
    void UpdateUi()
    {
        string state = Alive() ? "running" : wantRunning ? "starting" : "stopped";
        if (state == lastState) return;
        lastState = state;
        if (state == "running")
        {
            int pid = 0; try { pid = server.Id; } catch { }
            statusItem.Text = "Server running" + (pid > 0 ? "  (PID " + pid + ")" : "");
            tray.Icon = iconOn;
        }
        else
        {
            statusItem.Text = state == "starting" ? "Server starting..." : "Server stopped";
            tray.Icon = iconOff;
        }
        tray.Text = "Moonlight Web - " + state;
        startStopItem.Text = state == "stopped" ? "Start server" : "Stop server";
        restartItem.Enabled = state != "stopped";
    }

    void Balloon(string title, string text, ToolTipIcon icon)
    {
        try { tray.ShowBalloonTip(5000, title, text, icon); } catch { }
    }

    void Open(string url)
    {
        if (string.IsNullOrEmpty(url)) return;
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
    }

    void CopyLink(string url)
    {
        if (string.IsNullOrEmpty(url)) return;
        try { Clipboard.SetText(url); Balloon("Link copied", url, ToolTipIcon.None); } catch { }
    }

    string LocalUrl() { return "https://localhost:" + cfg.Port; }

    string TailscaleUrl(bool warn)
    {
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up || ni.Name.IndexOf("Tailscale", StringComparison.OrdinalIgnoreCase) < 0) continue;
                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                    if (ua.Address.AddressFamily == AddressFamily.InterNetwork)
                        return "https://" + ua.Address + ":" + cfg.Port;
            }
        }
        catch { }
        if (warn) Balloon("Tailscale isn't connected", "No Tailscale address found on this PC.", ToolTipIcon.Warning);
        return null;
    }

    // ---------- start with Windows ----------
    bool StartupEnabled()
    {
        using (var k = Registry.CurrentUser.OpenSubKey(RunKey))
            return k != null && k.GetValue(RunName) != null;
    }

    void ToggleStartup()
    {
        using (var k = Registry.CurrentUser.CreateSubKey(RunKey))
        {
            if (StartupEnabled()) k.DeleteValue(RunName, false);
            else k.SetValue(RunName, "\"" + Application.ExecutablePath + "\"");
        }
        startupItem.Checked = StartupEnabled();
    }

    // ---------- quit ----------
    void Quit()
    {
        var r = MessageBox.Show("Quit Moonlight Web?\n\nThis stops the web server, so anyone streaming is disconnected and the site goes offline until you start it again.",
            "Moonlight Web", MessageBoxButtons.OKCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
        if (r != DialogResult.OK) return;
        StopServer();
        ExitThread();
    }

    void Cleanup()
    {
        try { watch.Stop(); } catch { }
        try { tray.Visible = false; } catch { }
        try { if (hotkeys != null) hotkeys.Dispose(); } catch { }
        lock (logLock) { if (log != null) { try { log.Dispose(); } catch { } log = null; } }
    }

    // ---------- icons ----------
    static Icon LoadIcon()
    {
        try
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("tray.ico"))
                if (s != null) return new Icon(s, SystemInformation.SmallIconSize);
        }
        catch { }
        try { return Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        return SystemIcons.Application;
    }

    static Icon Grey(Icon src)
    {
        try
        {
            using (var b = src.ToBitmap())
            {
                var outBmp = new Bitmap(b.Width, b.Height, PixelFormat.Format32bppArgb);
                using (var g = Graphics.FromImage(outBmp))
                {
                    var cm = new ColorMatrix(new float[][] {
                        new float[] { .3f, .3f, .3f, 0, 0 },
                        new float[] { .59f, .59f, .59f, 0, 0 },
                        new float[] { .11f, .11f, .11f, 0, 0 },
                        new float[] { 0, 0, 0, .45f, 0 },
                        new float[] { 0, 0, 0, 0, 1 } });
                    var ia = new ImageAttributes();
                    ia.SetColorMatrix(cm);
                    g.DrawImage(b, new Rectangle(0, 0, b.Width, b.Height), 0, 0, b.Width, b.Height, GraphicsUnit.Pixel, ia);
                }
                return Icon.FromHandle(outBmp.GetHicon());
            }
        }
        catch { return src; }
    }
}

// Receives the display scale hotkeys (Ctrl+Alt+Shift+key).
class ScaleHotkeys : NativeWindow, IDisposable
{
    public const string Keys = "1234567890QWERTYUIOPASDFG"; // 5 monitors x 100/125/150/175/200%
    public const int MatchIndex = 100;                         // Ctrl+Alt+Shift+M
    const int WM_HOTKEY = 0x0312;
    const uint MOD_ALT = 1, MOD_CONTROL = 2, MOD_SHIFT = 4, MOD_NOREPEAT = 0x4000;
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint mods, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    readonly Action<int> handler;
    readonly List<int> ids = new List<int>();

    public ScaleHotkeys(Action<int> onHotkey)
    {
        handler = onHotkey;
        CreateHandle(new CreateParams());
        for (int i = 0; i < Keys.Length; i++) Register(i, Keys[i]);
        Register(MatchIndex, 'M');
    }

    void Register(int id, char key)
    {
        if (RegisterHotKey(Handle, id, MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, (uint)key)) ids.Add(id);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_HOTKEY)
        {
            int id = m.WParam.ToInt32();
            try { handler(id); } catch { }
            return;
        }
        base.WndProc(ref m);
    }

    public void Dispose()
    {
        foreach (int id in ids) UnregisterHotKey(Handle, id);
        ids.Clear();
        DestroyHandle();
    }
}
