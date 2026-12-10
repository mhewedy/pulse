// Keeps the dashboard always on through a Windows scheduled task (no admin needed).
// Run: npm run service:install | service:start | service:stop | service:remove
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Settings reach PowerShell as environment variables, so paths with spaces or quotes need no escaping.
const env = {
  ...process.env,
  TASK: 'Sprint Dashboard',
  NODE: process.execPath,
  DIR: fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]$/, ''),
};

// Ends this folder's keeper first, so it cannot start the server again, then the server.
const stop = `
if (Get-ScheduledTask -TaskName $env:TASK -ErrorAction Ignore) { Stop-ScheduledTask -TaskName $env:TASK }
foreach ($file in 'keep-running.mjs', 'server.mjs') {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains("$env:DIR\\$file") } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction Ignore }
}`;

const actions = {
  install: `
$me = "$env:USERDOMAIN\\$env:USERNAME"
Register-ScheduledTask -TaskName $env:TASK -Force \`
  -Action (New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless \`"$env:NODE\`" \`"$env:DIR\\keep-running.mjs\`"" -WorkingDirectory $env:DIR) \`
  -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $me), (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)) \`
  -Settings (New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable) \`
  -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) | Out-Null
Start-ScheduledTask -TaskName $env:TASK
'Installed and started.'`,
  start: `
Start-ScheduledTask -TaskName $env:TASK
'Started.'`,
  stop: `${stop}
'Stopped until the next 5-minute check or login.'`,
  remove: `${stop}
Unregister-ScheduledTask -TaskName $env:TASK -Confirm:$false
'Removed.'`,
};

const action = actions[process.argv[2]];
if (!action || process.platform !== 'win32') {
  console.error(action ? 'The always-on service is for Windows only. Use npm start.' : `Use one of: ${Object.keys(actions).join(', ')}`);
  process.exit(1);
}
const { status } = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'\n${action}`], { env, stdio: 'inherit' });
process.exit(status ?? 1);
