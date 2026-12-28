using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace LotteryDesktop;

internal sealed record GameEntry(string id, string name);

internal sealed record GameConfig(string gameHost = "hd.36683.com", string activityId = "",
    string gameTemplate = "https://{host}/screen/{gameId}/index?hdid={activityId}", GameEntry[]? games = null)
{
    internal GameEntry[] Entries => games ?? [
        new("mls", "羊羊得亿"), new("shuqian", "疯狂数钱"),
        new("mouse", "打地鼠"), new("cutfruit", "切水果大赛")
    ];

    internal static bool ValidId(string? id) => id != null && Regex.IsMatch(id, @"^[a-zA-Z0-9_-]{1,64}\z");
    internal string? NameFor(string id) => Entries.FirstOrDefault(g => g?.id == id)?.name;
    public Uri Address(string gameId)
    {
        if (!ValidId(gameId) || string.IsNullOrWhiteSpace(NameFor(gameId)))
            throw new ArgumentException("游戏未配置，请检查游戏入口 ID。");
        if (string.IsNullOrWhiteSpace(gameHost) || gameHost.Length > 253 ||
            Uri.CheckHostName(gameHost) != UriHostNameType.Dns || !gameHost.Contains('.') ||
            gameHost.EndsWith('.') || gameHost.EndsWith(".local", StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("请填写游戏域名，不含协议、端口或路径。");
        if (string.IsNullOrWhiteSpace(activityId) || activityId.Length > 512)
            throw new ArgumentException("请填写活动 ID（最多 512 个字符）。");
        if (string.IsNullOrEmpty(gameTemplate) || gameTemplate.Length > 2048 ||
            !gameTemplate.StartsWith("https://{host}/", StringComparison.Ordinal) ||
            !gameTemplate.Contains("{gameId}") || !gameTemplate.Contains("{activityId}"))
            throw new ArgumentException("模板须以 https://{host}/ 开头，并包含 {gameId} 和 {activityId}。");
        var url = gameTemplate.Replace("{host}", gameHost).Replace("{gameId}", Uri.EscapeDataString(gameId))
            .Replace("{activityId}", Uri.EscapeDataString(activityId));
        if (url.IndexOfAny(new[] { '{', '}', '\\', '\r', '\n' }) >= 0 ||
            !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
            !uri.IsDefaultPort || !string.Equals(uri.Host, gameHost, StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("游戏地址无效，请检查域名和模板占位符。");
        return uri;
    }

    public static GameConfig Load(string path) => File.Exists(path)
        ? JsonSerializer.Deserialize<GameConfig>(File.ReadAllText(path)) ?? new() : new();

    public void Save(string path)
    {
        var entries = Entries;
        if (entries.Length is < 1 or > 60 || entries.Any(g => g == null || !ValidId(g.id) ||
            string.IsNullOrWhiteSpace(g.name) || g.name.Length > 40))
            throw new ArgumentException("请设置 1–60 款游戏，填写名称和入口 ID（英文、数字、下划线或短横线）。");
        if (entries.DistinctBy(g => g.id, StringComparer.OrdinalIgnoreCase).Count() != entries.Length)
            throw new ArgumentException("游戏入口 ID 不能重复。");
        Address(entries[0].id);
        var data = File.Exists(path) ? JsonNode.Parse(File.ReadAllText(path))!.AsObject() : new JsonObject();
        data["games"] = JsonSerializer.SerializeToNode(entries);
        data["gameHost"] = gameHost;
        data["activityId"] = activityId;
        data["gameTemplate"] = gameTemplate;
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllText(temp, data.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
            File.Move(temp, path, true);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
}
