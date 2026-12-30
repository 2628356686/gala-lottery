using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace LotteryDesktop;

internal sealed record SiteRestoreResult(GameConfig Games, bool RestartRequired, string EffectiveHost, JsonElement? EffectiveWeb);

internal static class SiteBackup
{
    internal const int MaxBytes = 1024 * 1024;
    static readonly string[] KnownKeys = ["host", "web", "gameHost", "activityId", "gameTemplate", "games"];
    static readonly string[] WebStringKeys = ["key", "tag", "suffix", "legacyTagFlag", "title", "theme"];

    internal static string ExportJson(string path, GameConfig activeGames)
    {
        if (File.Exists(path))
        {
            JsonNode? parsed;
            try { parsed = JsonNode.Parse(File.ReadAllText(path, Encoding.UTF8)); }
            catch (JsonException) { throw new InvalidDataException("本机 Data/site.json 格式损坏，无法导出。"); }
            if (parsed is not JsonObject obj)
                throw new InvalidDataException("本机 Data/site.json 格式不正确，无法导出。");
            return obj.ToJsonString(GameConfig.ReadableJson);
        }

        var fallback = new JsonObject
        {
            ["host"] = "lottery.local",
            ["gameHost"] = activeGames.gameHost,
            ["activityId"] = activeGames.activityId,
            ["gameTemplate"] = activeGames.gameTemplate,
            ["games"] = JsonSerializer.SerializeToNode(activeGames.Entries),
            ["web"] = new JsonObject()
        };
        return fallback.ToJsonString(GameConfig.ReadableJson);
    }

    internal static (JsonObject Node, GameConfig Games, string Host, JsonElement? Web) Validate(string rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson) || Encoding.UTF8.GetByteCount(rawJson) > MaxBytes)
            throw new InvalidDataException("配置文件为空或超过 1 MB 限制，未恢复。");

        JsonNode? parsed;
        try { parsed = JsonNode.Parse(rawJson); }
        catch (JsonException) { throw new InvalidDataException("配置文件不是有效的 JSON 格式，未恢复。"); }
        if (parsed is not JsonObject obj)
            throw new InvalidDataException("配置文件必须是 JSON 对象，未恢复。");

        bool hasKnownKey = KnownKeys.Any(obj.ContainsKey);
        if (obj.ContainsKey("roster") && obj.ContainsKey("records") && !hasKnownKey)
            throw new InvalidDataException("这不是本机站点与游戏配置文件（检测到活动数据备份），请改用“恢复活动数据备份”。");
        if (!hasKnownKey)
            throw new InvalidDataException("文件缺少有效的站点或游戏配置字段，未恢复。");

        string host = "lottery.local";
        if (obj.TryGetPropertyValue("host", out var hostNode))
        {
            if (hostNode is not JsonValue hv || !hv.TryGetValue<string>(out var hostValue) || string.IsNullOrWhiteSpace(hostValue))
                throw new InvalidDataException("本地域名（host）必须是非空字符串。");
            if (Uri.CheckHostName(hostValue) != UriHostNameType.Dns || !hostValue.EndsWith(".local", StringComparison.Ordinal))
                throw new InvalidDataException("本地域名（host）必须是以 .local 结尾的有效域名。");
            host = hostValue;
        }

        JsonElement? webElement = null;
        if (obj.TryGetPropertyValue("web", out var webNode) && webNode != null)
        {
            if (webNode is not JsonObject webObj)
                throw new InvalidDataException("站点配置（web）必须是对象格式。");
            foreach (var key in WebStringKeys)
            {
                if (!webObj.TryGetPropertyValue(key, out var val) || val == null) continue;
                if (val is not JsonValue jv || !jv.TryGetValue<string>(out var str) || str.Length > 300)
                    throw new InvalidDataException($"站点配置 web.{key} 格式不正确。");
                if (key == "key" && (string.IsNullOrWhiteSpace(str) || str.Length > 100))
                    throw new InvalidDataException("站点存档键（web.key）必须为 1–100 个字符。");
            }
            if (webObj.TryGetPropertyValue("brand", out var brandNode) && brandNode != null)
            {
                if (brandNode is not JsonObject brandObj)
                    throw new InvalidDataException("站点品牌配置（web.brand）必须是对象格式。");
                foreach (var kv in brandObj)
                {
                    if (kv.Value is not JsonValue bjv || !bjv.TryGetValue<string>(out var bstr) || bstr.Length > 100)
                        throw new InvalidDataException($"站点品牌配置 web.brand.{kv.Key} 格式不正确。");
                }
            }
            if (webObj.TryGetPropertyValue("rounds", out var roundsNode) && roundsNode != null)
            {
                if (roundsNode is not JsonArray roundsArr || roundsArr.Count > 20 || roundsArr.Any(r => r is not JsonObject))
                    throw new InvalidDataException("站点默认轮次（web.rounds）必须是 0–20 个轮次对象。");
            }
            using var webDoc = JsonDocument.Parse(webObj.ToJsonString());
            webElement = webDoc.RootElement.Clone();
        }

        GameConfig gameConfig;
        try { gameConfig = obj.Deserialize<GameConfig>() ?? new GameConfig(); }
        catch (JsonException) { throw new InvalidDataException("游戏配置字段类型不正确，请检查 gameHost、activityId、gameTemplate 和 games。"); }

        try { gameConfig.Validate(allowEmptyActivityId: true); }
        catch (ArgumentException ex) { throw new InvalidDataException(ex.Message); }

        return (obj, gameConfig, host, webElement);
    }

    internal static SiteRestoreResult Restore(string path, string rawJson, string currentHost, JsonElement? currentWeb)
    {
        var (node, gameConfig, host, webElement) = Validate(rawJson);
        GameConfig.WriteAtomic(path, node.ToJsonString(GameConfig.ReadableJson));
        var reloaded = GameConfig.Load(path);
        bool hostChanged = !string.Equals(host, currentHost, StringComparison.OrdinalIgnoreCase);
        bool webChanged = !string.Equals(CanonicalWeb(webElement), CanonicalWeb(currentWeb), StringComparison.Ordinal);
        return new SiteRestoreResult(reloaded, hostChanged || webChanged, host, webElement);
    }

    static string CanonicalWeb(JsonElement? element)
    {
        if (element is not { } value || value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            return "{}";
        return CanonicalJson(value);
    }

    static string CanonicalJson(JsonElement? element)
    {
        if (element is not { } value || value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            return "null";
        if (value.ValueKind == JsonValueKind.Object)
        {
            var props = value.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal)
                .Select(p => JsonSerializer.Serialize(p.Name) + ":" + CanonicalJson(p.Value));
            return "{" + string.Join(",", props) + "}";
        }
        if (value.ValueKind == JsonValueKind.Array)
            return "[" + string.Join(",", value.EnumerateArray().Select(item => CanonicalJson(item))) + "]";
        return value.GetRawText();
    }
}
