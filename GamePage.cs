using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace LotteryDesktop;

internal sealed class GamePage : Grid, IDisposable
{
    const string GameHost = "hd.36683.com";
    readonly WebView2 browser = new();
    readonly TextBlock status = new() { Foreground = Brushes.White, VerticalAlignment = VerticalAlignment.Center };
    readonly Button retry = MakeButton("重新加载");
    readonly Uri address;
    readonly Action<string, string> log;
    bool disposed;

    internal static string? NameFor(string? id) => id switch
    {
        "mls" => "羊羊得亿",
        "shuqian" => "疯狂数钱",
        "mouse" => "打地鼠",
        "cutfruit" => "切水果大赛",
        _ => null
    };

    internal GamePage(string gameId, string activityId, Action returnToPpt, Func<string?> nextSlide, Action<string, string> log)
    {
        string name = NameFor(gameId) ?? throw new ArgumentOutOfRangeException(nameof(gameId));
        address = new Uri($"https://{GameHost}/screen/{gameId}/index?hdid={Uri.EscapeDataString(activityId)}");
        this.log = log;
        Background = new SolidColorBrush(Color.FromRgb(22, 12, 15));
        RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var toolbar = new DockPanel { Background = new SolidColorBrush(Color.FromRgb(79, 15, 21)), Margin = new Thickness(0) };
        var actions = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(12, 6, 12, 6) };
        var back = MakeButton("返回 PPT");
        var next = MakeButton("下一页 PPT");
        next.Background = new SolidColorBrush(Color.FromRgb(245, 208, 141));
        next.Foreground = new SolidColorBrush(Color.FromRgb(79, 15, 21));
        back.Click += (_, _) => returnToPpt();
        next.Click += (_, _) => {
            next.IsEnabled = false;
            string? error = nextSlide();
            if (!disposed)
            {
                next.IsEnabled = true;
                if (error != null) status.Text = error;
            }
        };
        retry.Visibility = Visibility.Collapsed;
        retry.Click += async (_, _) => await OpenAsync();
        actions.Children.Add(retry);
        actions.Children.Add(back);
        actions.Children.Add(next);
        DockPanel.SetDock(actions, Dock.Right);
        toolbar.Children.Add(actions);
        var title = new TextBlock { Text = name, FontSize = 18, FontWeight = FontWeights.SemiBold, Foreground = Brushes.Wheat,
            VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(16, 0, 14, 0) };
        DockPanel.SetDock(title, Dock.Left);
        toolbar.Children.Add(title);
        toolbar.Children.Add(status);
        Children.Add(toolbar);
        SetRow(browser, 1);
        Children.Add(browser);
    }

    internal async Task OpenAsync()
    {
        retry.Visibility = Visibility.Collapsed;
        status.Text = "正在加载游戏…";
        try
        {
            if (browser.CoreWebView2 == null)
            {
                // The PPT button starts the game but does not give the webpage a user gesture.
                var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
                var environment = await CoreWebView2Environment.CreateAsync(
                    null, Path.Combine(Program.DataPath, "GameWebView2"), options);
                if (disposed) return;
                await browser.EnsureCoreWebView2Async(environment);
                if (disposed) return;
                var core = browser.CoreWebView2 ?? throw new InvalidOperationException("游戏浏览器未完成初始化。");
                core.Settings.AreHostObjectsAllowed = false;
                core.Settings.IsWebMessageEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.IsDocumentPlayingAudioChanged += (_, _) =>
                    log("game-audio", address.AbsolutePath + (core.IsDocumentPlayingAudio ? " playing" : " stopped"));
                core.NavigationStarting += (_, e) => {
                    if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) && uri.Scheme == "https" && uri.IsDefaultPort && uri.IdnHost == GameHost) return;
                    e.Cancel = true;
                    ShowError("游戏跳转到其他站点，请重新加载。", "Unexpected game origin");
                };
                core.NewWindowRequested += (_, e) => e.Handled = true;
                core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
                core.DownloadStarting += (_, e) => { e.Cancel = true; e.Handled = true; };
                core.NavigationCompleted += (_, e) => {
                    if (e.IsSuccess && e.HttpStatusCode < 400)
                    {
                        status.Text = "";
                        log("game-loaded", address.AbsolutePath + " " + core.DocumentTitle);
                        browser.Focus();
                    }
                    else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                        ShowError("游戏加载失败，请检查网络后重试。", $"{e.HttpStatusCode} {e.WebErrorStatus}");
                };
            }
            (browser.CoreWebView2 ?? throw new InvalidOperationException("游戏浏览器未完成初始化。")).Navigate(address.AbsoluteUri);
        }
        catch (Exception e)
        {
            if (!disposed) ShowError("无法打开游戏，请重试。", e.Message);
        }
    }

    void ShowError(string message, string detail)
    {
        status.Text = message;
        retry.Visibility = Visibility.Visible;
        log("game-error", address.AbsolutePath + " " + detail);
    }

    static Button MakeButton(string text) => new() {
        Content = text, Foreground = Brushes.Wheat, Background = new SolidColorBrush(Color.FromRgb(106, 33, 36)),
        BorderBrush = new SolidColorBrush(Color.FromRgb(169, 97, 79)), FontSize = 15, FontWeight = FontWeights.SemiBold,
        Padding = new Thickness(14, 6, 14, 6), Margin = new Thickness(8, 0, 0, 0), Cursor = System.Windows.Input.Cursors.Hand
    };

    public void Dispose()
    {
        disposed = true;
        browser.Dispose();
    }
}
