using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Controls;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Forms = System.Windows.Forms;

namespace LotteryDesktop;

public static class Program
{
    internal const string PipeName = "GalaLotteryDesktop-v1";
    internal static string DataPath = Path.Combine(AppContext.BaseDirectory, "Data");
    [STAThread]
    public static void Main(string[] args)
    {
        string route = "manual";
        if (args.Length > 0)
        {
            if (args.Length != 2) return;
            if (args[0] == "--round" && IsRound(args[1])) route = args[1];
            else if (args[0] == "--game" && GameConfig.ValidId(args[1])) route = "game:" + args[1];
            else return;
        }
        using var mutex = new Mutex(false, "Local\\" + PipeName);
        try
        {
            if (!AcquireOrForward(mutex, route)) return;
        }
        catch (Exception e)
        {
            System.Windows.MessageBox.Show("已有抽奖程序未能响应。请在任务管理器中结束 LotteryTest.exe，再重新打开。\n\n" + e.Message, "年会抽奖");
            return;
        }

        try
        {
            Directory.CreateDirectory(DataPath);
            var app = new System.Windows.Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            MainWindow window;
            try { window = new MainWindow(route); }
            catch (Exception ex) when (ex is JsonException or IOException or InvalidDataException)
            {
                System.Windows.MessageBox.Show("请检查 Data/site.json 和程序文件。\n" + ex.Message, "启动失败");
                return;
            }
            app.MainWindow = window;
            app.Run(window);
            window.StopHostViewAfterExit();
        }
        finally
        {
            mutex.ReleaseMutex();
        }
    }

    // During shutdown the old window can stop accepting requests before it releases the mutex.
    internal static bool AcquireOrForward(Mutex mutex, string route)
    {
        const int timeoutMs = 12000;
        var timer = Stopwatch.StartNew();
        Exception? lastError = null;
        // Once a route might have reached a live window, don't send it twice to that instance.
        bool sent = false;
        do
        {
            try { if (mutex.WaitOne(0)) return true; }
            catch (AbandonedMutexException) { return true; }

            if (!sent)
            {
                try
                {
                    using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.InOut, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                    client.Connect(Math.Clamp(timeoutMs - (int)timer.ElapsedMilliseconds, 1, 200));
                    using var request = new CancellationTokenSource(Math.Max(1, timeoutMs - (int)timer.ElapsedMilliseconds));
                    using var reader = new StreamReader(client, Encoding.UTF8, false, 1024, true);
                    using var writer = new StreamWriter(client, new UTF8Encoding(false), 1024, true);
                    var greeting = reader.ReadLineAsync(request.Token).AsTask().GetAwaiter().GetResult();
                    if (!int.TryParse(greeting, out int pid)) throw new IOException("抽奖窗口已断开连接。");
                    AllowSetForegroundWindow(pid);
                    sent = true;
                    writer.WriteLineAsync(route.AsMemory(), request.Token).GetAwaiter().GetResult();
                    writer.FlushAsync(request.Token).GetAwaiter().GetResult();
                    if (reader.ReadLineAsync(request.Token).AsTask().GetAwaiter().GetResult() == "ok") return false;
                    lastError = new IOException("抽奖窗口未确认打开请求。");
                }
                catch (Exception e) when (e is TimeoutException or IOException or OperationCanceledException)
                {
                    lastError = e;
                }
            }
            Thread.Sleep(40);
        } while (timer.ElapsedMilliseconds < timeoutMs);

        try { if (mutex.WaitOne(0)) return true; }
        catch (AbandonedMutexException) { return true; }
        throw new TimeoutException("等待正在运行的抽奖窗口超时。", lastError);
    }
    internal static bool IsRound(string? route) => route is { Length: 7 or 8 } &&
        route.StartsWith("round-", StringComparison.Ordinal) && int.TryParse(route.AsSpan(6), out var n) &&
        n is >= 1 and <= 20 && route == $"round-{n}";
    internal static string? GameId(string? route) => route?.StartsWith("game:", StringComparison.Ordinal) == true ? route.Substring(5) : null;
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
}

public class MainWindow : Window
{
    readonly WebView2 web = new();
    readonly Grid layout = new();
    GamePage? gamePage;
    string[] gameFullscreenShortcuts = [];
    bool lotteryBusy;
    readonly CancellationTokenSource stop = new();
    readonly System.Windows.Media.MediaPlayer pptMusic = new();
    string? pendingRound;
    HostViewServer? hostView;
    bool hostViewChanging;
    bool ready, full, pptMusicPlaying;
    Rect restoredBounds = new(80, 60, 1280, 800);
    IntPtr pptWindow;
    sealed record Site(string host = "lottery.local", JsonElement? web = null);
    readonly Site site;
    GameConfig games;
    static string SitePath => Path.Combine(Program.DataPath, "site.json");
    string Origin => "https://" + site.host;
    public MainWindow(string route)
    {
        pendingRound = Program.IsRound(route) ? route : null;
        var path = SitePath;
        games = GameConfig.Load(path);
        site = File.Exists(path) ? JsonSerializer.Deserialize<Site>(File.ReadAllText(path)) ?? new Site() : new Site();
        if (Uri.CheckHostName(site.host) != UriHostNameType.Dns || !site.host.EndsWith(".local", StringComparison.Ordinal))
            throw new InvalidDataException("本地域名必须以 .local 结尾。");
        Title = "幸运抽奖";
        Icon = System.Windows.Media.Imaging.BitmapFrame.Create(new Uri("pack://application:,,,/Assets/gala.ico", UriKind.Absolute));
        Width = 1280; Height = 800; MinWidth = 900; MinHeight = 650;
        Background = System.Windows.Media.Brushes.DarkRed;
        layout.Children.Add(web);
        Content = layout;
        pptWindow = FindPowerPoint();
        Loaded += async (_, _) => {
            SetFullscreen(true);
            if (Program.GameId(route) is { } gameId) OpenGame(gameId);
            await InitializeWeb();
        };
        SourceInitialized += (_, _) =>
            ((System.Windows.Interop.HwndSource)PresentationSource.FromVisual(this)).AddHook(HandleSystemClose);
        Closed += (_, _) => {
            // Allow the host its three-second cleanup, but bound a stalled shutdown.
            _ = Task.Run(async () =>
            {
                await Task.Delay(TimeSpan.FromSeconds(6)).ConfigureAwait(false);
                Environment.Exit(0);
            });
            try
            {
                stop.Cancel();
                try { StopPptMusic(); }
                catch (Exception e) { Log("shutdown-music-error", e.Message); }
                try { CloseGame(); }
                catch (Exception e) { Log("shutdown-game-error", e.Message); }
                try { web.Dispose(); }
                catch (Exception e) { Log("shutdown-webview-error", e.Message); }
            }
            finally
            {
                System.Windows.Application.Current.Shutdown();
            }
        };
        pptMusic.MediaEnded += (_, _) => {
            if (pptMusic.Source == null) return;
            pptMusic.Position = TimeSpan.Zero;
            if (pptMusicPlaying) pptMusic.Play();
        };
        pptMusic.MediaFailed += (_, e) => {
            StopPptMusic();
            Log("ppt-music-error", e.ErrorException?.Message ?? "Media playback failed.");
            Send(new { type = "ppt-music-error" });
        };
        PreviewKeyDown += (_, e) => {
            if (gamePage == null || e.Handled) return;
            var modifiers = Keyboard.Modifiers;
            if (modifiers != ModifierKeys.None && modifiers != ModifierKeys.Shift) return;
            string? code = e.Key switch
            {
                >= Key.A and <= Key.Z => "Key" + e.Key,
                >= Key.D0 and <= Key.D9 => "Digit" + ((int)e.Key - (int)Key.D0),
                Key.Space => "Space",
                Key.F2 or Key.F4 or Key.F8 or Key.F9 or Key.F11 => e.Key.ToString(),
                _ => null
            };
            if (code == null || !gameFullscreenShortcuts.Contains((modifiers == ModifierKeys.Shift ? "Shift+" : "") + code)) return;
            e.Handled = true;
            if (!e.IsRepeat) SetFullscreen(!full);
        };
        _ = Task.Run(ServePipe);
    }
    IntPtr HandleSystemClose(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        const int WM_SYSCOMMAND = 0x0112, SC_CLOSE = 0xF060;
        if (message == WM_SYSCOMMAND && (wParam.ToInt64() & 0xFFF0) == SC_CLOSE)
        {
            handled = true;
            Dispatcher.InvokeAsync(() => { if (!stop.IsCancellationRequested) Close(); });
        }
        return IntPtr.Zero;
    }
    internal void StopHostViewAfterExit()
    {
        if (hostView is not { } server) return;
        hostView = null;
        try { Task.Run(async () => await server.DisposeAsync()).WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult(); }
        catch (Exception e) { Log("shutdown-host-view-error", e.Message); }
    }
    async Task InitializeWeb()
    {
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataPath, "WebView2"));
            if (stop.IsCancellationRequested) return;
            await web.EnsureCoreWebView2Async(env);
            if (stop.IsCancellationRequested) return;
            web.CoreWebView2.Settings.AreDevToolsEnabled = false;
            web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            web.CoreWebView2.Settings.IsStatusBarEnabled = false;
            web.CoreWebView2.SetVirtualHostNameToFolderMapping(site.host, Path.Combine(AppContext.BaseDirectory, "Web"), CoreWebView2HostResourceAccessKind.DenyCors);
            await web.CoreWebView2.Profile.SetPermissionStateAsync(
                CoreWebView2PermissionKind.MultipleAutomaticDownloads, Origin, CoreWebView2PermissionState.Allow);
            await web.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync("if(window===top && location.origin===" + JsonSerializer.Serialize(Origin) + "){window.LotterySite=" + JsonSerializer.Serialize(site.web) + ";window.__LOTTERY_DESKTOP__=true;window.__LOTTERY_PPT_CONTROLLED__=" + (pendingRound != null ? "true" : "false") + ";}");
            if (stop.IsCancellationRequested) return;
            web.CoreWebView2.NavigationStarting += (_, e) => { if (!e.Uri.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase)) e.Cancel = true; };
            web.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;
            web.CoreWebView2.PermissionRequested += (_, e) =>
                e.State = e.PermissionKind == CoreWebView2PermissionKind.MultipleAutomaticDownloads &&
                          e.Uri.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase)
                    ? CoreWebView2PermissionState.Allow
                    : CoreWebView2PermissionState.Deny;
            web.CoreWebView2.WebMessageReceived += ReceiveMessage;
            web.NavigationCompleted += (_, _) => { if (gamePage == null) { web.Focus(); Keyboard.Focus(web); } };
            web.Source = new Uri(Origin + "/index.html");
        }
        catch (Exception e)
        {
            if (stop.IsCancellationRequested) return;
            File.WriteAllText(Path.Combine(Program.DataPath, "startup-error.txt"), e.ToString());
            System.Windows.MessageBox.Show("启动失败，请确认电脑已安装 Microsoft Edge WebView2 Runtime。\n" + e.Message, "抽奖测试版");
            Close();
        }
    }
    async Task ServePipe()
    {
        while (!stop.IsCancellationRequested)
        {
            try
            {
                using var pipe = new NamedPipeServerStream(Program.PipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync(stop.Token);
                using var reader = new StreamReader(pipe, Encoding.UTF8, false, 1024, true);
                using var writer = new StreamWriter(pipe, new UTF8Encoding(false), 1024, true) { AutoFlush = true };
                await writer.WriteLineAsync(Environment.ProcessId.ToString());
                string? route = await reader.ReadLineAsync(stop.Token);
                if (route == "manual" || Program.IsRound(route) || GameConfig.ValidId(Program.GameId(route)))
                    await Dispatcher.InvokeAsync(() => OpenRoute(route!), System.Windows.Threading.DispatcherPriority.Normal, stop.Token);
                await writer.WriteLineAsync("ok");
            }
            catch (OperationCanceledException) { return; }
            catch (Exception e) { Log("pipe-error", e.Message); }
        }
    }
    void OpenRoute(string route)
    {
        pptWindow = FindPowerPoint();
        WindowState = WindowState.Normal;
        Show();
        Activate();
        SetForegroundWindow(new System.Windows.Interop.WindowInteropHelper(this).Handle);
        if (Program.GameId(route) is { } gameId)
        {
            if (lotteryBusy)
            {
                Send(new { type = "game-blocked" });
                return;
            }
            OpenGame(gameId);
        }
        else
        {
            CloseGame();
            SelectRound(route == "manual" ? null : route);
        }
    }

    void ExportSiteConfig(JsonElement message)
    {
        string? timestamp = message.TryGetProperty("timestamp", out var ts) && ts.ValueKind == JsonValueKind.String ? ts.GetString() : null;
        bool dual = message.TryGetProperty("dual", out var d) && d.ValueKind == JsonValueKind.True;
        try
        {
            var json = SiteBackup.ExportJson(SitePath, games);
            Send(new { type = "site-config-export-result", ok = true, json, timestamp, dual });
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException or UnauthorizedAccessException)
        {
            Send(new { type = "site-config-export-result", ok = false, message = ex.Message, dual });
        }
    }

    void RestoreSiteConfig(JsonElement message)
    {
        if (lotteryBusy || gamePage != null)
        {
            Send(new { type = "site-config-restore-result", ok = false, message = "请在抽奖和游戏结束后再恢复本机站点与游戏配置。" });
            return;
        }
        try
        {
            var raw = message.GetProperty("raw").GetString() ?? "";
            var outcome = SiteBackup.Restore(SitePath, raw, site.host, site.web);
            games = outcome.Games;
            Send(new { type = "game-config", config = games with { games = games.Entries } });
            var notice = outcome.RestartRequired
                ? "本机站点与游戏配置已恢复，游戏配置已立即生效；本地域名、存档键或站点默认配置有变更，请重启程序使其完全生效。"
                : "本机站点与游戏配置已恢复，游戏配置已立即生效。";
            Send(new { type = "site-config-restore-result", ok = true, restartRequired = outcome.RestartRequired, message = notice });
        }
        catch (InvalidDataException ex)
        {
            Send(new { type = "site-config-restore-result", ok = false, message = ex.Message });
        }
        catch (Exception)
        {
            Send(new { type = "site-config-restore-result", ok = false, message = "恢复失败，请检查配置文件格式和程序目录写入权限。" });
        }
    }

    void ConfigureGame(JsonElement message, bool preview)
    {
        try
        {
            var config = message.GetProperty("config").Deserialize<GameConfig>() ?? throw new JsonException();
            var id = message.GetProperty("gameId").GetString();
            if (!GameConfig.ValidId(id) || lotteryBusy || gamePage != null)
                throw new ArgumentException("请在抽奖结束后选择有效的游戏。");
            if (preview) OpenGame(id!, config);
            else
            {
                config.Save(SitePath);
                games = config;
                Send(new { type = "game-result", message = "游戏配置已保存，下次打开游戏时生效。" });
            }
        }
        catch (ArgumentException ex) { Send(new { type = "game-result", message = ex.Message }); }
        catch (Exception) { Send(new { type = "game-result", message = "操作失败，请检查 Data/site.json 格式和目录写入权限。" }); }
    }

    void OpenGame(string id, GameConfig? test = null)
    {
        Uri address;
        try { address = (test ?? games).Address(id); }
        catch (ArgumentException ex) when (test == null)
        {
            System.Windows.MessageBox.Show(ex.Message + " 请在活动管理 → 游戏设置中修改。", "游戏配置");
            return;
        }
        CloseGame();
        if (test == null) { SetFullscreen(true); StopPptMusic(); }
        var page = new GamePage(id, (test ?? games).NameFor(id)!, address, test == null ? ReturnToPpt : CloseGame, AdvancePowerPoint, Log, test != null);
        gamePage = page;
        web.Visibility = Visibility.Collapsed;
        if (test == null) SelectRound(null);
        layout.Children.Add(page);
        _ = page.OpenAsync();
    }

    void CloseGame()
    {
        if (gamePage is not { } page) return;
        gamePage = null;
        page.Dispose();
        layout.Children.Remove(page);
        web.Visibility = Visibility.Visible;
    }

    void SelectRound(string? round)
    {
        pendingRound = round;
        if (!ready) return;
        Send(new { type = "launch", roundId = round });
        if (gamePage == null) { web.Focus(); Keyboard.Focus(web); }
    }
    int copyRequest;
    async void ReceiveMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase)) return;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            string? type = doc.RootElement.GetProperty("type").GetString();
            if (type == "caption")
            {
                if (doc.RootElement.GetProperty("value").GetString() is { Length: > 0 and <= 80 } caption) Title = caption;
            }
            else if (type == "ready")
            {
                var firstReady = !ready;
                ready = true;
                Send(new { type = "game-config", config = games with { games = games.Entries } });
                SelectRound(pendingRound);
                Send(new { type = "fullscreen-state", value = full });
                if (firstReady)
                    await ToggleHostView(true, null, doc.RootElement.GetProperty("results").GetRawText());
                else if (!hostViewChanging)
                    SendHostViewState();
            }
            else if (type == "copy-ppt")
            {
                var option = doc.RootElement.GetProperty("option").GetString();
                var value = doc.RootElement.GetProperty("value").GetString();
                if (!(option == "--game" && GameConfig.ValidId(value) && games.NameFor(value!) != null ||
                      option == "--round" && Program.IsRound(value)))
                {
                    Send(new { type = "ppt-copy-result", message = "请先保存设置，再复制 PPT 命令。" });
                    return;
                }
                int request = ++copyRequest;
                var exe = Environment.ProcessPath ?? throw new InvalidOperationException();
                var command = $"\"{exe.Replace('\\', '/')}\" {option} {value}";
                // Leave the WebView2 callback before entering clipboard OLE calls.
                await System.Windows.Threading.Dispatcher.Yield();
                if (await PptClipboard.CopyAsync(command,
                    text => Forms.Clipboard.SetDataObject(text, true, 0, 0),
                    () => Forms.Clipboard.GetText(),
                    () => request == copyRequest && !stop.IsCancellationRequested,
                    code => Log("clipboard-error", code)))
                    Send(new { type = "ppt-copy-result", message = $"已复制程序路径和参数 {option} {value}" });
                else if (request == copyRequest && !stop.IsCancellationRequested)
                    Send(new { type = "ppt-copy-result", message = "未能确认复制，请关闭占用剪贴板的应用后重试。" });
            }
            else if (type is "game-save" or "game-test") ConfigureGame(doc.RootElement, type == "game-test");
            else if (type == "site-config-export") ExportSiteConfig(doc.RootElement);
            else if (type == "site-config-restore") RestoreSiteConfig(doc.RootElement);
            else if (type == "toggle-fullscreen") SetFullscreen(!full);
            else if (type == "shortcut-settings" && doc.RootElement.TryGetProperty("fullscreen", out var shortcuts) && shortcuts.ValueKind == JsonValueKind.Array)
                gameFullscreenShortcuts = shortcuts.EnumerateArray().Where(key => key.ValueKind == JsonValueKind.String).Take(2)
                    .Select(key => key.GetString()!).ToArray();
            else if (type == "return-ppt") ReturnToPpt();
            else if (type == "next-ppt-slide") Send(new { type = "next-ppt-slide-result", error = AdvancePowerPoint() });
            else if (type == "ppt-music-start" && gamePage == null)
            {
                var volume = doc.RootElement.GetProperty("volume").GetDouble();
                bool restart = doc.RootElement.GetProperty("restart").GetBoolean();
                StartPptMusic(volume, restart);
            }
            else if (type == "ppt-music-pause") PausePptMusic();
            else if (type == "ppt-music-stop") StopPptMusic();
            else if (type == "ppt-music-volume") pptMusic.Volume = Math.Clamp(doc.RootElement.GetProperty("volume").GetDouble(), 0, 1);
            else if (type == "status") {
                lotteryBusy = doc.RootElement.GetProperty("busy").GetBoolean();
                File.WriteAllText(Path.Combine(Program.DataPath, "status.json"), JsonSerializer.Serialize(new { pid = Environment.ProcessId, fullscreen = full, windowState = WindowState.ToString(), web = doc.RootElement.Clone() }));
            }
            else if (type == "host-view-networks" && !hostViewChanging) SendHostViewState();
            else if (type == "host-view-toggle")
            {
                var enable = doc.RootElement.GetProperty("enabled").GetBoolean();
                if (enable)
                    await ToggleHostView(true, doc.RootElement.GetProperty("ip").GetString() ?? "", doc.RootElement.GetProperty("results").GetRawText());
                else
                    await ToggleHostView(false, null, null);
            }
            else if (type == "host-view-rotate") RotateHostViewLink();
            else if (type == "host-view-results") hostView?.Update(doc.RootElement.GetProperty("results").GetRawText());
            else if (type == "route-result") Log("route-result", e.WebMessageAsJson);
        }
        catch (Exception ex) { Log("message-error", ex.Message); }
    }
    void RotateHostViewLink()
    {
        if (hostViewChanging || hostView == null) return;
        try {
            hostView.RotateLink();
            SendHostViewState(notice: "手机查阅链接已更换，请把新链接发给主持人。");
        } catch (Exception e) {
            Log("host-view-error", e.Message);
            SendHostViewState("无法保存新链接，请检查程序数据目录的写入权限。");
        }
    }

    void SendHostViewState(string? error = null, string? notice = null)
    {
        if (stop.IsCancellationRequested) return;
        Send(new { type = "host-view-state", networks = HostViewServer.Networks(), address = hostView?.Address, qr = hostView?.QrCode, error, notice });
    }

    async Task ToggleHostView(bool enable, string? ipText, string? results)
    {
        if (hostViewChanging) return;
        hostViewChanging = true;
        string? error = null;
        try {
            if (enable && results != null) {
                if (hostView != null) return;
                var networks = HostViewServer.Networks();
                ipText ??= networks.FirstOrDefault()?.ip;
                if (!networks.Any(network => network.ip == ipText)) {
                    error = "找不到选中的局域网地址，请连接会场网络后重试。";
                    return;
                }
                var server = await HostViewServer.StartAsync(IPAddress.Parse(ipText!),
                    Path.Combine(AppContext.BaseDirectory, "Web", "host"),
                    Path.Combine(Program.DataPath, "host-view-token.txt"), results, stop.Token);
                if (stop.IsCancellationRequested) await server.DisposeAsync();
                else hostView = server;
            } else if (hostView is { } server) {
                hostView = null;
                await server.DisposeAsync();
            }
        } catch (Exception e) {
            Log("host-view-error", e.Message);
            error = "无法切换手机查阅。请检查局域网连接和 18727 端口后重试。";
        } finally {
            hostViewChanging = false;
            SendHostViewState(error);
        }
    }

    void Send(object value) { if (ready) web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(value)); }
    void SetFullscreen(bool value)
    {
        if (full == value) return;
        var handle = new System.Windows.Interop.WindowInteropHelper(this).Handle;
        if (value)
        {
            restoredBounds = new Rect(Left, Top, Width, Height);
            WindowState = WindowState.Normal; WindowStyle = WindowStyle.None; ResizeMode = ResizeMode.NoResize;
            var bounds = Forms.Screen.FromHandle(handle).Bounds;
            SetWindowPos(handle, IntPtr.Zero, bounds.X, bounds.Y, bounds.Width, bounds.Height, 0x0040);
        }
        else { WindowStyle = WindowStyle.SingleBorderWindow; ResizeMode = ResizeMode.CanResize; Left = restoredBounds.Left; Top = restoredBounds.Top; Width = restoredBounds.Width; Height = restoredBounds.Height; }
        full = value;
        Send(new { type = "fullscreen-state", value = full });
    }
    void ReturnToPpt()
    {
        StopPptMusic();
        if (pptWindow == IntPtr.Zero || !IsWindow(pptWindow)) pptWindow = FindPowerPoint();
        WindowState = WindowState.Minimized;
        CloseGame();
        if (pptWindow != IntPtr.Zero) { ShowWindow(pptWindow, 9); SetForegroundWindow(pptWindow); }
    }
    string? AdvancePowerPoint()
    {
        if (WindowState == WindowState.Minimized) return null;
        IntPtr showWindow = IsSlideShowWindow(pptWindow) ? pptWindow : FindPowerPoint(slideShowOnly: true);
        if (showWindow == IntPtr.Zero) return "请先在 PowerPoint 中开始放映。";

        try
        {
            Guid clsid = PowerPointClassId;
            Marshal.ThrowExceptionForHR(GetActiveObject(ref clsid, IntPtr.Zero, out object instance));
            dynamic shows = ((dynamic)instance).SlideShowWindows;
            int count = (int)shows.Count;
            if (count == 0) return "请先在 PowerPoint 中开始放映。";

            // PowerPoint can reject HWND even when the slideshow View is available.
            dynamic? targetShow = count == 1 ? shows.Item(1) : null;
            for (int index = 1; count > 1 && index <= count; index++)
            {
                dynamic show = shows.Item(index);
                try
                {
                    if (new IntPtr((long)show.HWND) != showWindow) continue;
                    targetShow = show;
                    break;
                }
                catch (Exception ex) when (ex is COMException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
                {
                    Log("next-ppt-window-error", ex.Message);
                }
            }
            if (targetShow == null) return "有多个 PPT 正在放映，无法确认要翻页的窗口。请关闭其他放映后再试。";

            targetShow.View.Next();
            pptWindow = showWindow;
            ReturnToPpt();
            return null;
        }
        catch (Exception ex)
        {
            Log("next-ppt-slide-error", ex.Message);
        }

        return "无法切到下一页。请返回 PPT 后手动翻页。";
    }
    static readonly Guid PowerPointClassId = new("91493441-5A91-11CF-8700-00AA0060263B");
    [DllImport("oleaut32.dll", PreserveSig = true)]
    static extern int GetActiveObject(ref Guid clsid, IntPtr reserved, [MarshalAs(UnmanagedType.IUnknown)] out object instance);

    void StartPptMusic(double volume, bool restart)
    {
        try
        {
            if (restart) StopPptMusic();
            if (pptMusic.Source == null)
            {
                string path = Path.Combine(AppContext.BaseDirectory, "Web", "audio", "horizon.mp3");
                if (!File.Exists(path)) throw new FileNotFoundException("Bundled lottery music is missing.", path);
                pptMusic.Open(new Uri(path, UriKind.Absolute));
            }
            pptMusicPlaying = true;
            pptMusic.Volume = Math.Clamp(volume, 0, 1);
            pptMusic.Play();
        }
        catch (Exception ex)
        {
            StopPptMusic();
            Log("ppt-music-error", ex.Message);
            Send(new { type = "ppt-music-error" });
        }
    }
    void PausePptMusic()
    {
        pptMusicPlaying = false;
        if (pptMusic.Source != null) pptMusic.Pause();
    }
    void StopPptMusic()
    {
        pptMusicPlaying = false;
        pptMusic.Close();
    }
    static void Log(string type, string detail) { try { File.AppendAllText(Path.Combine(Program.DataPath, "native-log.jsonl"), JsonSerializer.Serialize(new { at = DateTimeOffset.Now, type, detail }) + "\n"); } catch { } }
    static bool IsSlideShowWindow(IntPtr window)
    {
        if (window == IntPtr.Zero || !IsWindowVisible(window)) return false;
        var className = new StringBuilder(256);
        GetClassName(window, className, className.Capacity);
        return className.ToString().Equals("screenClass", StringComparison.OrdinalIgnoreCase);
    }
    static IntPtr FindPowerPoint(bool slideShowOnly = false)
    {
        IntPtr result = IntPtr.Zero;
        EnumWindows((h, _) => {
            GetWindowThreadProcessId(h, out uint pid);
            try { if (Process.GetProcessById((int)pid).ProcessName.Equals("POWERPNT", StringComparison.OrdinalIgnoreCase) && IsWindowVisible(h)) {
                if (IsSlideShowWindow(h)) { result = h; return false; }
                if (!slideShowOnly && result == IntPtr.Zero) result = h;
            } } catch { }
            return true;
        }, IntPtr.Zero);
        return result;
    }
    delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lparam);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc callback, IntPtr param);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int max);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
}
