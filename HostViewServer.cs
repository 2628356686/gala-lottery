using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using QRCoder;

namespace LotteryDesktop;

internal sealed class HostViewServer : IAsyncDisposable
{
    internal const int Port = 18727;
    const string EmptySnapshot = "{\"title\":\"中奖记录\",\"currentRoundId\":null,\"rounds\":[]}";
    readonly WebApplication app;
    readonly IPAddress ip;
    readonly string tokenPath;
    string snapshot = EmptySnapshot;
    Link link;
    public string Address => link.Address;
    public string QrCode => link.QrCode;

    sealed record Link(string Address, string QrCode, byte[] Authorization);

    HostViewServer(IPAddress ip, string webDirectory, string tokenPath, string initialSnapshot)
    {
        this.ip = ip;
        this.tokenPath = tokenPath;
        snapshot = initialSnapshot;
        link = CreateLink(LoadOrCreateToken(tokenPath));

        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { Args = Array.Empty<string>() });
        builder.Logging.ClearProviders();
        builder.WebHost.UseKestrel(options => {
            options.Listen(ip, Port);
            options.AddServerHeader = false;
            options.Limits.MaxRequestBodySize = 0;
        });
        app = builder.Build();
        app.Run(async context => {
            var response = context.Response;
            response.Headers.CacheControl = "no-store";
            response.Headers.XContentTypeOptions = "nosniff";
            response.Headers["Referrer-Policy"] = "no-referrer";
            response.Headers["Content-Security-Policy"] = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
            if (!HttpMethods.IsGet(context.Request.Method)) {
                response.StatusCode = StatusCodes.Status405MethodNotAllowed;
                response.Headers.Allow = "GET";
                return;
            }

            if (context.Request.Path == "/api/winners") {
                var authorization = Encoding.UTF8.GetBytes(context.Request.Headers.Authorization.ToString());
                if (!CryptographicOperations.FixedTimeEquals(authorization, Volatile.Read(ref link).Authorization)) {
                    response.StatusCode = StatusCodes.Status403Forbidden;
                    return;
                }
                response.ContentType = "application/json; charset=utf-8";
                await response.WriteAsync(Volatile.Read(ref snapshot));
                return;
            }

            var asset = context.Request.Path.Value switch {
                "/" => ("index.html", "text/html; charset=utf-8"),
                "/host.css" => ("host.css", "text/css; charset=utf-8"),
                "/host.js" => ("host.js", "text/javascript; charset=utf-8"),
                _ => (null, null)
            };
            if (asset.Item1 == null) {
                response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }
            response.ContentType = asset.Item2;
            await response.SendFileAsync(Path.Combine(webDirectory, asset.Item1));
        });
    }

    internal static async Task<HostViewServer> StartAsync(IPAddress ip, string webDirectory, string tokenPath, string snapshot, CancellationToken cancellation)
    {
        var server = new HostViewServer(ip, webDirectory, tokenPath, snapshot);
        try {
            await server.app.StartAsync(cancellation);
            return server;
        } catch {
            await server.app.DisposeAsync();
            throw;
        }
    }

    static string NewToken() => Convert.ToHexString(RandomNumberGenerator.GetBytes(16));

    static string LoadOrCreateToken(string path)
    {
        try {
            var token = File.ReadAllText(path).Trim();
            if (token.Length == 32 && token.All(Uri.IsHexDigit)) return token;
            throw new InvalidDataException("The host view link file is invalid.");
        } catch (FileNotFoundException) {
            var token = NewToken();
            SaveToken(path, token);
            return token;
        }
    }

    static void SaveToken(string path, string token)
    {
        var pendingPath = path + ".tmp";
        File.WriteAllText(pendingPath, token, Encoding.ASCII);
        File.Move(pendingPath, path, overwrite: true);
    }

    Link CreateLink(string token)
    {
        var address = $"http://{ip}:{Port}/#{token}";
        using var data = QRCodeGenerator.GenerateQrCode(address, QRCodeGenerator.ECCLevel.M);
        using var qr = new PngByteQRCode(data);
        return new Link(address, "data:image/png;base64," + Convert.ToBase64String(qr.GetGraphic(6)),
            Encoding.ASCII.GetBytes("Bearer " + token));
    }

    internal void RotateLink()
    {
        var token = NewToken();
        var next = CreateLink(token);
        SaveToken(tokenPath, token);
        Volatile.Write(ref link, next);
    }

    internal void Update(string json) => Volatile.Write(ref snapshot, json);

    public async ValueTask DisposeAsync()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try { await app.StopAsync(timeout.Token); }
        catch (OperationCanceledException) { }
        finally { await app.DisposeAsync(); }
    }

    internal sealed record Network(string ip, string name);

    internal static IReadOnlyList<Network> Networks() => NetworkInterface.GetAllNetworkInterfaces()
        .Where(adapter => adapter.OperationalStatus == OperationalStatus.Up && adapter.NetworkInterfaceType != NetworkInterfaceType.Loopback)
        .Select(adapter => (adapter, properties: adapter.GetIPProperties()))
        .OrderByDescending(item => item.properties.GatewayAddresses.Any(gateway => gateway.Address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork && !gateway.Address.Equals(IPAddress.Any)))
        .SelectMany(item => item.properties.UnicastAddresses
            .Where(entry => IsLocalIPv4(entry.Address))
            .Select(entry => new Network(entry.Address.ToString(), item.adapter.Name)))
        .DistinctBy(network => network.ip)
        .ToArray();

    static bool IsLocalIPv4(IPAddress ip)
    {
        var bytes = ip.GetAddressBytes();
        return bytes.Length == 4 && (bytes[0] == 10 ||
            (bytes[0] == 172 && bytes[1] is >= 16 and <= 31) ||
            (bytes[0] == 192 && bytes[1] == 168) ||
            (bytes[0] == 100 && bytes[1] is >= 64 and <= 127));
    }
}