import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

export function isCheongjuPreview(config) {
  return config?.cityCode === '33010' && config?.cityName === '청주시' && typeof config?.demo === 'boolean' && typeof config?.capabilities?.bus === 'boolean';
}

// Verify both the local application's response and the listener's Node entry point.
// Never terminate a process based solely on its port or executable name.
const stopScript = String.raw`
$ErrorActionPreference = 'Stop'
function IsTargetNode($item) {
  if ($null -eq $item -or $item.Name -ne 'node.exe') { return $false }
  $expected = Join-Path $env:TAGO_PREVIEW_ROOT 'server\local.mjs'
  $command = [string]$item.CommandLine
  $absolute = $command.IndexOf($expected, [StringComparison]::OrdinalIgnoreCase) -ge 0
  $relative = $command -match '(?:^|[\s"])server[\\/]local\.mjs(?:[\s"]|$)'
  return ($absolute -or $relative)
}
$listeners = @(Get-NetTCPConnection -LocalPort ([int]$env:TAGO_PREVIEW_PORT) -State Listen -ErrorAction Stop)
$owners = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)
if ($owners.Count -ne 1) { throw 'Cannot verify a unique preview process.' }
$targetId = [int]$owners[0]
if ($targetId -eq [int]$env:TAGO_PREVIEW_LAUNCHER_PID) { throw 'Refusing to stop the launcher.' }
$target = Get-CimInstance Win32_Process -Filter "ProcessId = $targetId" -ErrorAction Stop
if (-not (IsTargetNode $target)) { throw 'Port owner is not the verified local preview script.' }
$parent = Get-CimInstance Win32_Process -Filter "ProcessId = $($target.ParentProcessId)" -ErrorAction SilentlyContinue
$stopParent = (IsTargetNode $parent) -and ([string]$parent.CommandLine -match '(?:^|\s)--watch(?:\s|$)')
$current = Get-CimInstance Win32_Process -Filter "ProcessId = $targetId" -ErrorAction Stop
if ($current.CreationDate -ne $target.CreationDate -or -not (IsTargetNode $current)) { throw 'Preview process changed during verification.' }
if ($stopParent) { Stop-Process -Id $parent.ProcessId -ErrorAction Stop }
$remaining = Get-CimInstance Win32_Process -Filter "ProcessId = $targetId" -ErrorAction SilentlyContinue
if ($null -ne $remaining) {
  if ($remaining.CreationDate -ne $target.CreationDate -or -not (IsTargetNode $remaining)) { throw 'Refusing to stop a changed process.' }
  Stop-Process -Id $targetId -ErrorAction Stop
}
@{ stopped = $true; processId = $targetId } | ConvertTo-Json -Compress
`;

export async function stopWindowsPreview(port) {
  if (process.platform !== 'win32') throw new Error('기존 서버 실행 창에서 Ctrl+C로 종료한 후 다시 실행해 주세요.');
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', stopScript], { windowsHide: true, env: { ...process.env, TAGO_PREVIEW_ROOT: projectRoot, TAGO_PREVIEW_PORT: String(port), TAGO_PREVIEW_LAUNCHER_PID: String(process.pid) }, stdio: ['ignore', 'pipe', 'ignore'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk.toString(); });
    child.on('error', () => reject(new Error('기존 서버를 확인하지 못했어요. 기존 서버 실행 창에서 Ctrl+C로 종료해 주세요.')));
    child.on('close', code => {
      if (code !== 0) return reject(new Error('기존 서버 프로세스를 안전하게 확인하거나 종료하지 못했어요. 기존 실행 창에서 Ctrl+C로 종료한 뒤 다시 실행해 주세요.'));
      try { const result = JSON.parse(output.trim()); if (result.stopped !== true) throw new Error(); resolve(result); }
      catch { reject(new Error('기존 서버 종료 결과를 확인하지 못했어요.')); }
    });
  });
}

export async function preparePreview(port, fetcher = fetch, stop = stopWindowsPreview) {
  let response;
  try { response = await fetcher(`http://127.0.0.1:${port}/api/config`, { signal: AbortSignal.timeout(2000), cache: 'no-store' }); }
  catch (error) {
    const code = error.cause?.code || error.cause?.errors?.[0]?.code;
    if (code === 'ECONNREFUSED') return { stopped: false };
    throw new Error(`${port}번 포트의 서버 상태를 확인하지 못했어요. 기존 실행 창이 있다면 Ctrl+C로 종료한 뒤 다시 실행해 주세요.`);
  }
  let config;
  try { config = await response.json(); } catch { /* A different app may return HTML. */ }
  if (!response.ok || !isCheongjuPreview(config)) throw new Error(`${port}번 포트를 다른 프로그램이 사용하고 있어 자동으로 종료하지 않았습니다.`);
  return stop(port);
}

async function main() {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('.env의 PORT 값을 확인해 주세요.');
  console.log('청주 버스 미리보기를 시작합니다. 기존 청주 서버가 있으면 확인 후 재시작합니다.');
  const result = await preparePreview(port);
  if (result.stopped) console.log(`이전 청주 서버를 종료했습니다. PID: ${result.processId}`);
  const child = spawn(process.execPath, ['--watch', `--env-file-if-exists=${path.join(projectRoot, '.env')}`, path.join(projectRoot, 'server', 'local.mjs')], { cwd: projectRoot, windowsHide: true, stdio: 'inherit' });
  await new Promise((resolve, reject) => {
    child.on('error', () => reject(new Error('미리보기 서버를 실행하지 못했어요.')));
    child.on('exit', code => { process.exitCode = code || 0; resolve(); });
  });
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
