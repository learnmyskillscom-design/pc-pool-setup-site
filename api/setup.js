// Checks the password. If correct, returns a one-file Windows installer (setup.bat)
// with the secrets filled in from environment variables. Nothing secret is in the repo.
const crypto = require('crypto');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

// Best-effort per-instance failure tracker (stateless across Vercel instances).
const failures = new Map();

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const SETUP_PASSWORD = process.env.SETUP_PASSWORD || '';
  const STATUS_REPO = (process.env.STATUS_REPO || '').trim();
  const WRITE_TOKEN = (process.env.WRITE_TOKEN || '').trim();
  const TS_AUTHKEY = (process.env.TS_AUTHKEY || '').trim();

  if (!SETUP_PASSWORD || !STATUS_REPO || !WRITE_TOKEN) {
    return res.status(500).json({ error: 'Server is not set up yet.' });
  }
  // These end up inside a .bat file, so only allow harmless characters.
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(STATUS_REPO) ||
      !/^[A-Za-z0-9_-]+$/.test(WRITE_TOKEN) ||
      !/^[A-Za-z0-9_-]*$/.test(TS_AUTHKEY)) {
    return res.status(500).json({ error: 'Server settings contain unexpected characters.' });
  }

  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  if (!/^[A-Za-z0-9.:-]+$/.test(host)) {
    return res.status(400).json({ error: 'Invalid host header.' });
  }

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const now = Date.now();
  const rec = failures.get(ip);
  if (rec && rec.until > now) {
    return res.status(429).json({ error: 'Too many tries. Wait a minute and try again.' });
  }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const password = (body && typeof body.password === 'string') ? body.password : '';
  if (!crypto.timingSafeEqual(sha(password), sha(SETUP_PASSWORD))) {
    const count = (rec ? rec.count : 0) + 1;
    const until = count >= 5 ? now + 60_000 : 0;
    failures.set(ip, { count: count >= 5 ? 0 : count, until });
    await new Promise((r) => setTimeout(r, 1500)); // slow down guessing
    return res.status(401).json({ error: 'Wrong password.' });
  }
  failures.delete(ip);

  const bat = [
    '@echo off',
    'setlocal',
    'set "SETUP_SELF=%~f0"',
    'net session >nul 2>&1',
    'if errorlevel 1 (',
    '  powershell -NoProfile -Command "Start-Process -FilePath $env:SETUP_SELF -Verb RunAs"',
    '  exit /b',
    ')',
    `set "SITE=https://${host}"`,
    `set "REPO=${STATUS_REPO}"`,
    `set "TOKEN=${WRITE_TOKEN}"`,
    `set "TSKEY=${TS_AUTHKEY}"`,
    'set "D=%TEMP%\\pcpool-setup"',
    'if exist "%D%" rmdir /s /q "%D%"',
    'mkdir "%D%"',
    'echo Downloading, please wait...',
    `powershell -NoProfile -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest ($env:SITE + '/pc-pool.zip') -OutFile ($env:D + '\\pkg.zip') -UseBasicParsing; Expand-Archive ($env:D + '\\pkg.zip') ($env:D + '\\pkg') -Force"`,
    'if not exist "%D%\\pkg\\install.ps1" (',
    '  echo Download failed. Check the internet and try again.',
    '  pause',
    '  exit /b 1',
    ')',
    `powershell -NoProfile -Command "$j = @{pcName=(($env:COMPUTERNAME -replace '[^A-Za-z0-9_-]','-').ToLower()); statusRepo=$env:REPO; writeToken=$env:TOKEN; installRpc=$true} | ConvertTo-Json; [System.IO.File]::WriteAllText(($env:D + '\\pkg\\config.json'), $j, [System.Text.UTF8Encoding]::new($false))"`,
    'if not "%TSKEY%"=="" (',
    `  powershell -NoProfile -Command "$f = $env:D + '\\pkg\\extras\\remote-setup.bat'; (Get-Content -Raw $f) -replace 'TSKEY=PASTE_KEY_HERE', ('TSKEY=' + $env:TSKEY) | Set-Content -Encoding ASCII $f"`,
    '  call "%D%\\pkg\\extras\\remote-setup.bat"',
    ')',
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%D%\\pkg\\install.ps1"',
    'echo.',
    'echo If you see DONE above, you can close this window.',
    'pause',
    'rmdir /s /q "%D%" >nul 2>&1',
    '(goto) 2>nul & del "%~f0"',
    '',
  ].join('\r\n');

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="setup.bat"');
  return res.status(200).send(bat);
};
