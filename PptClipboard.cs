using System;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

namespace LotteryDesktop;

internal static class PptClipboard
{
    internal static async Task<bool> CopyAsync(string command, Action<string> write,
        Func<string> read, Func<bool> current, Action<string> log)
    {
        string error = "not-verified";
        bool written = false;
        for (int attempt = 0; attempt < 12; attempt++)
        {
            if (attempt > 0) await Task.Delay(Math.Min(150, 30 * attempt));
            if (!current()) return false;
            try
            {
                if (!written)
                {
                    write(command);
                    written = true;
                }
                // Never overwrite a different value if the user copied something else.
                var text = read();
                if (text == command) return current();
                if (text.Length != 0) return false;
            }
            catch (ExternalException ex)
            {
                error = ex.HResult.ToString("X8");
            }
        }
        if (current()) log(error);
        return false;
    }
}
