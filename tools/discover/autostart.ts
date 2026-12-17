// Starts the discovery server now and at every login, and restarts it if it stops.
//   bun tools/discover/autostart.ts         on (Windows, macOS, Linux)
//   bun tools/discover/autostart.ts off     off again
// For another machine on your network use deploy.sh instead.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "..", ".."), BUN = process.execPath, SERVER = join(import.meta.dir, "server.ts");
const off = process.argv[2] === "off";
const run = (...cmd: string[]) => Bun.spawnSync(cmd, { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
const put = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

if (process.platform === "win32") {
  const KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", vbs = join(ROOT, "data", "discover", "yt-home-server.vbs");
  // The old loop and its server, if there are any. The script's name is in the first one's command line, the server's path in the second's.
  const kill = () => run("powershell", "-NoProfile", "-Command", `$s='${SERVER.replace(/'/g, "''")}'; Get-CimInstance Win32_Process | ? { ($_.Name -eq 'wscript.exe' -and $_.CommandLine -like '*yt-home-server.vbs*') -or ($_.Name -eq 'bun.exe' -and $_.CommandLine.Contains($s)) } | Sort-Object { $_.Name -eq 'bun.exe' } | % { Stop-Process -Id $_.ProcessId -Force }`);
  kill();
  if (off) { run("reg", "delete", KEY, "/v", "yt-home server", "/f"); rmSync(vbs, { force: true }); }
  else {
    put(vbs, `Set sh = CreateObject("WScript.Shell")\r\nsh.CurrentDirectory = "${ROOT}"\r\nDo\r\n  sh.Run """${BUN}"" ""${SERVER}""", 0, True\r\n  WScript.Sleep 30000\r\nLoop\r\n`);
    run("reg", "add", KEY, "/v", "yt-home server", "/d", `wscript.exe "${vbs}"`, "/f");
    run("cmd", "/c", "start", "", "wscript.exe", vbs); // through cmd: Windows ends our direct children when this script ends
  }
} else if (process.platform === "darwin") {
  const plist = join(homedir(), "Library/LaunchAgents/com.github.thewbuk.yt-home.plist");
  run("launchctl", "unload", plist);
  if (off) rmSync(plist, { force: true });
  else {
    put(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.github.thewbuk.yt-home</string>
<key>ProgramArguments</key><array><string>${xml(BUN)}</string><string>${xml(SERVER)}</string></array>
<key>WorkingDirectory</key><string>${xml(ROOT)}</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(process.env.PATH ?? "")}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
</dict></plist>
`);
    run("launchctl", "load", plist);
  }
} else {
  const NAME = "yt-home-local.service", unit = join(homedir(), ".config/systemd/user", NAME); // deploy.sh uses yt-home.service
  if (off) { run("systemctl", "--user", "disable", "--now", NAME); rmSync(unit, { force: true }); }
  else {
    put(unit, `[Unit]\nDescription=yt-home discovery server\nStartLimitIntervalSec=0\n\n[Service]\nWorkingDirectory=${ROOT}\nEnvironment="PATH=${process.env.PATH}"\nExecStart="${BUN}" "${SERVER}"\nRestart=always\nRestartSec=10\n\n[Install]\nWantedBy=default.target\n`);
    run("systemctl", "--user", "daemon-reload");
    run("systemctl", "--user", "enable", NAME);
    run("systemctl", "--user", "restart", NAME);
  }
}
if (off) { console.log("The server is off and won't start at login."); process.exit(0); }
for (let i = 0; i < 40; i++) {
  await Bun.sleep(500);
  const up = await fetch(`http://127.0.0.1:${process.env.YTH_PORT ?? 7777}/health`).then(r => r.ok, () => false);
  if (up) { console.log("The server is running and will start at every login.\nIn the yt-home popup: Customise, Setup, On this computer."); process.exit(0); }
}
console.log(`The server didn't answer. Start it by hand to see why: bun ${SERVER}`);
process.exit(1);
