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
  const FRIEND_CODE = process.env.FRIEND_CODE || '';
  const STATUS_REPO = (process.env.STATUS_REPO || '').trim();
  const WRITE_TOKEN = (process.env.WRITE_TOKEN || '').trim();
  const READ_TOKEN = (process.env.READ_TOKEN || '').trim();
  const TS_AUTHKEY = (process.env.TS_AUTHKEY || '').trim();

  if (!SETUP_PASSWORD || !STATUS_REPO || !WRITE_TOKEN) {
    return res.status(500).json({ error: 'Server is not set up yet.' });
  }
  // These end up inside generated scripts, so only allow harmless characters.
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(STATUS_REPO) ||
      !/^[A-Za-z0-9_-]+$/.test(WRITE_TOKEN) ||
      !/^[A-Za-z0-9_-]*$/.test(READ_TOKEN) ||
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
  const action = (body && typeof body.action === 'string') ? body.action : '';

  const isSetup = crypto.timingSafeEqual(sha(password), sha(SETUP_PASSWORD));
  const isFriend = Boolean(FRIEND_CODE) && crypto.timingSafeEqual(sha(password), sha(FRIEND_CODE));

  if (!isSetup && !isFriend) {
    const count = (rec ? rec.count : 0) + 1;
    const until = count >= 5 ? now + 60_000 : 0;
    failures.set(ip, { count: count >= 5 ? 0 : count, until });
    await new Promise((r) => setTimeout(r, 1500)); // slow down guessing
    return res.status(401).json({ error: 'Wrong password.' });
  }
  failures.delete(ip);

  if (isFriend) {
    if (!READ_TOKEN) {
      return res.status(500).json({ error: 'Friend access is not configured yet (missing READ_TOKEN).' });
    }
    if (action !== 'masterno2') {
      return res.status(200).json({ mode: 'friend' });
    }
    const pyw = buildMasterNo2(STATUS_REPO, READ_TOKEN);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="masterno2.pyw"');
    return res.status(200).send(pyw);
  }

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

function buildMasterNo2(repo, readToken) {
  return [
    '"""MasterNo2: Floating techy HUD for Friend access (20% of current free RAM & VRAM)."""',
    'import base64, hashlib, json, sys, threading, tkinter as tk, urllib.error, urllib.request',
    'from tkinter import messagebox, simpledialog',
    'from datetime import datetime, timezone',
    '',
    `STATUS_REPO = ${JSON.stringify(repo)}`,
    `READ_TOKEN = ${JSON.stringify(readToken)}`,
    'FRIEND_PW_SHA256 = "201c5c2d875dba260149ffd9eedcc8e447ac82a526bfb3b3086fb9d75e94ec29"',
    'FRIEND_SHARE = 0.20',
    'OFFLINE_AFTER_MIN = 25',
    'REFRESH_SECONDS = 120',
    'BG, PANEL, ACCENT, GREEN, AMBER, MUTED, TEXT, BAR_BG = "#0b0f17", "#111827", "#22d3ee", "#22c55e", "#f59e0b", "#64748b", "#e2e8f0", "#1e293b"',
    '',
    'def api(path):',
    '    req = urllib.request.Request(',
    '        f"https://api.github.com/repos/{STATUS_REPO}/contents/{path}",',
    '        headers={"Authorization": f"Bearer {READ_TOKEN}", "User-Agent": "pc-pool", "Accept": "application/vnd.github+json"})',
    '    with urllib.request.urlopen(req, timeout=20) as r:',
    '        return json.load(r)',
    '',
    'def fetch():',
    '    now = datetime.now(timezone.utc)',
    '    try:',
    '        entries = api("status")',
    '    except urllib.error.HTTPError as e:',
    '        if e.code == 404: return []',
    '        raise',
    '    out = []',
    '    for f in sorted(entries, key=lambda x: x["name"]):',
    '        if not f["name"].endswith(".json"): continue',
    '        s = json.loads(base64.b64decode(api(f["path"])["content"]))',
    '        age = (now - datetime.fromisoformat(s["time"].replace("Z", "+00:00"))).total_seconds() / 60',
    '        s["online"] = age <= OFFLINE_AFTER_MIN',
    '        s["ageMin"] = max(0, int(age))',
    '        out.append(s)',
    '    return out',
    '',
    'class MasterNo2:',
    '    def __init__(self):',
    '        self.moved = False',
    '        r = self.root = tk.Tk()',
    '        r.overrideredirect(True)',
    '        r.attributes("-topmost", True)',
    '        r.attributes("-alpha", 0.85)',
    '        r.configure(bg=ACCENT, padx=1, pady=1)',
    '        self.shell = tk.Frame(r, bg=BG, padx=10, pady=8)',
    '        self.shell.pack(fill="both", expand=True)',
    '        hdr = tk.Frame(self.shell, bg=BG); hdr.pack(fill="x")',
    '        self.t = tk.Label(hdr, text="◆ MASTERNO2 [20%]", fg=ACCENT, bg=BG, font=("Consolas", 9, "bold")); self.t.pack(side="left")',
    '        self.p = tk.Label(hdr, text="  INIT", fg=MUTED, bg=BG, font=("Consolas", 8)); self.p.pack(side="left")',
    '        bc = tk.Label(hdr, text="✕", fg=MUTED, bg=BG, font=("Consolas", 9, "bold"), cursor="hand2", padx=4); bc.pack(side="right")',
    '        bc.bind("<Button-1>", lambda e: r.destroy())',
    '        br = tk.Label(hdr, text="↻", fg=ACCENT, bg=BG, font=("Consolas", 10, "bold"), cursor="hand2", padx=4); br.pack(side="right")',
    '        br.bind("<Button-1>", lambda e: self.trigger_refresh())',
    '        self.sum = tk.Label(self.shell, text="connecting...", fg=TEXT, bg=PANEL, font=("Consolas", 8), padx=6, pady=3, anchor="w")',
    '        self.sum.pack(fill="x", pady=(5, 4))',
    '        self.rows = tk.Frame(self.shell, bg=BG); self.rows.pack(fill="x")',
    '        self.foot = tk.Label(self.shell, text="drag to move · right-click close", fg=MUTED, bg=BG, font=("Segoe UI", 7), anchor="e")',
    '        self.foot.pack(fill="x", pady=(4, 0))',
    '        self._bind(self.shell, hdr, self.t, self.p, self.sum, self.foot)',
    '        self.refresh()',
    '    def _bind(self, *ws):',
    '        for w in ws:',
    '            w.bind("<ButtonPress-1>", lambda e: setattr(self, "d", (e.x_root-self.root.winfo_x(), e.y_root-self.root.winfo_y())))',
    '            w.bind("<B1-Motion>", lambda e: (setattr(self, "moved", True), self.root.geometry(f"+{e.x_root-self.d[0]}+{e.y_root-self.d[1]}")))',
    '            w.bind("<Button-3>", lambda e: self.root.destroy())',
    '    def _place(self):',
    '        self.root.update_idletasks()',
    '        if not self.moved: self.root.geometry(f"+{self.root.winfo_screenwidth()-self.root.winfo_reqwidth()-14}+14")',
    '    def trigger_refresh(self):',
    '        self.p.config(text="  SYNC...", fg=ACCENT); threading.Thread(target=self._work, daemon=True).start()',
    '    def refresh(self):',
    '        self.trigger_refresh(); self.root.after(REFRESH_SECONDS * 1000, self.refresh)',
    '    def _work(self):',
    '        try: pcs = fetch(); self.root.after(0, lambda: self._render(pcs))',
    '        except Exception as e: err = type(e).__name__; self.root.after(0, lambda: (self.p.config(text="  ERR", fg=AMBER), self.sum.config(text=f"GitHub error ({err})", fg=AMBER), self._place()))',
    '    def _bar(self, parent, ratio, color):',
    '        c = tk.Canvas(parent, width=42, height=6, bg=BAR_BG, highlightthickness=0)',
    '        c.create_rectangle(0, 0, max(2, min(42, int(42 * max(0.0, min(1.0, ratio))))), 6, fill=color, outline=""); return c',
    '    def _render(self, pcs):',
    '        for w in self.rows.winfo_children(): w.destroy()',
    '        on = [p for p in pcs if p["online"]]',
    '        rf = sum(p["ramFreeMB"] for p in on) / 1024; vf = sum(g["vramFreeMB"] for p in on for g in p.get("gpus", [])) / 1024',
    '        self.p.config(text=f"  {len(on)}/{len(pcs)} ON", fg=GREEN if on else AMBER)',
    '        self.sum.config(text=f"FRIEND 20% of free  RAM {rf*FRIEND_SHARE:.1f}G | VRAM {vf*FRIEND_SHARE:.1f}G", fg=TEXT)',
    '        if not pcs:',
    '            l = tk.Label(self.rows, text="waiting for first PC report...", fg=MUTED, bg=BG, font=("Consolas", 8), anchor="w", pady=3); l.pack(fill="x"); self._bind(l)',
    '        for p in pcs:',
    '            row = tk.Frame(self.rows, bg=PANEL, padx=6, pady=4); row.pack(fill="x", pady=1)',
    '            if p["online"]:',
    '                r_f, r_t = p["ramFreeMB"]/1024, max(1, p.get("ramTotalMB", 1)/1024)',
    '                gs = p.get("gpus", []); v_f = sum(g["vramFreeMB"] for g in gs)/1024; v_t = max(1, sum(g.get("vramTotalMB", 0) for g in gs)/1024) if gs else 0',
    '                top = tk.Frame(row, bg=PANEL); top.pack(fill="x")',
    '                tk.Label(top, text="●", fg=GREEN, bg=PANEL, font=("Consolas", 8)).pack(side="left")',
    '                tk.Label(top, text=f" {p[\'name\'][:12]}", fg=TEXT, bg=PANEL, font=("Consolas", 8, "bold")).pack(side="left")',
    '                tk.Label(top, text=f"CPU {p.get(\'cpuLoadPct\',0)}%", fg=MUTED, bg=PANEL, font=("Consolas", 8)).pack(side="right")',
    '                bot = tk.Frame(row, bg=PANEL); bot.pack(fill="x", pady=(2, 0))',
    '                tk.Label(bot, text=f"R {r_f*FRIEND_SHARE:.1f}/{r_f:.1f}G", fg=ACCENT, bg=PANEL, font=("Consolas", 7)).pack(side="left")',
    '                self._bar(bot, r_f/r_t, ACCENT).pack(side="left", padx=(3, 8))',
    '                if gs:',
    '                    tk.Label(bot, text=f"V {v_f*FRIEND_SHARE:.1f}/{v_f:.1f}G", fg=GREEN, bg=PANEL, font=("Consolas", 7)).pack(side="left")',
    '                    self._bar(bot, v_f/v_t, GREEN).pack(side="left", padx=(3, 0))',
    '                else: tk.Label(bot, text="no GPU", fg=MUTED, bg=PANEL, font=("Consolas", 7)).pack(side="left")',
    '            else: tk.Label(row, text=f"○ {p[\'name\'][:12]}   offline ({p[\'ageMin\']}m)", fg=MUTED, bg=PANEL, font=("Consolas", 8), anchor="w").pack(fill="x")',
    '            self._bind(row)',
    '        self.foot.config(text=f"updated {datetime.now().strftime(\'%H:%M\')} · right-click close"); self._place()',
    '',
    'if __name__ == "__main__":',
    '    p = tk.Tk(); p.withdraw()',
    '    pw = simpledialog.askstring("MasterNo2", "Enter password to connect:", show="*", parent=p)',
    '    ok = bool(pw) and hashlib.sha256(pw.encode("utf-8")).hexdigest() == FRIEND_PW_SHA256',
    '    if pw is not None and not ok: messagebox.showerror("MasterNo2", "Wrong password.", parent=p)',
    '    p.destroy()',
    '    if not ok: sys.exit(1)',
    '    MasterNo2().root.mainloop()',
    '',
  ].join('\n');
}
