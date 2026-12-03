using System;
using System.Diagnostics;
using System.IO;

// Build with Windows .NET Framework csc.exe /target:winexe /optimize+ /out:agent\hidden-launcher.exe tools\HiddenLauncher.cs.
internal static class HiddenLauncher
{
    private static int Main()
    {
        string launcher = typeof(HiddenLauncher).Assembly.Location;
        string script = Path.ChangeExtension(launcher, ".ps1");
        try
        {
            var start = new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\"",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardError = true
            };
            using (Process child = Process.Start(start))
            {
                string errors = child.StandardError.ReadToEnd();
                child.WaitForExit();
                if (child.ExitCode != 0 || !String.IsNullOrWhiteSpace(errors))
                    Log(launcher, "PowerShell exit " + child.ExitCode + " " + errors.Trim());
                return child.ExitCode;
            }
        }
        catch (Exception error)
        {
            Log(launcher, error.ToString());
            return 1;
        }
    }

    private static void Log(string launcher, string message)
    {
        try
        {
            File.AppendAllText(Path.Combine(Path.GetDirectoryName(launcher), "agent-launcher-log.txt"),
                DateTime.UtcNow.ToString("o") + " " + Path.GetFileName(launcher) + " " + message + Environment.NewLine);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
}
