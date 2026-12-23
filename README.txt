DOWNLOAD SITE FOR THE HOME PCs (Vercel)
=======================================
Your father opens this site, types a password, and downloads ONE file (setup.bat).
Double-clicking it installs everything: Tailscale, the status reporter and the
model-sharing program. Nothing secret is stored in this folder. The secrets live
in Vercel's environment variables and are only put into setup.bat after the right
password is typed.

DEPLOY (about 10 minutes)
1. Put this whole folder in a GitHub repo (public or private, it has no secrets), or
   use the Vercel command line. Go to vercel.com, sign up free, "Add New... > Project",
   import the repo. No framework, no build command. Deploy.
2. In the project: Settings > Environment Variables. Add these four:
     SETUP_PASSWORD   a passphrase of 4 random words, e.g. "river-plate-orange-tractor".
                      Long beats clever. You will read it to your father over the phone.
     STATUS_REPO      yourname/pc-pool-status
     WRITE_TOKEN      the fine-grained GitHub WRITE token (status repo only)
     TS_AUTHKEY       Tailscale auth key (see below). Leave empty to skip Tailscale.
3. Deployments > Redeploy (environment changes only apply to a new deployment).
4. Open your site yourself and test the password. Delete setup.bat afterwards if you
   download it, because it contains the secrets.

TAILSCALE KEY: BE CAREFUL
A reusable auth key lets whoever has it add a device to YOUR Tailscale network.
Create it right before your father installs, with a SHORT expiry (1 day), then
change TS_AUTHKEY in Vercel back to empty (or revoke the key in Tailscale) once
the PCs are set up. For a new PC later, make a fresh key and redeploy. Also turn
on "Device approval" in Tailscale settings if you want extra safety.

WHAT THE INSTALLER DOES ON EACH PC
- Names the PC after its Windows computer name (spaces become "-"). Two PCs must not share a name.
- Turns on model sharing (installRpc) on every PC. It only uses VRAM/RAM while a model is loaded.
  To stop it on one PC later: schtasks /end /tn LlamaRPC  (and /change /disable to stop it for good).
- Deletes its temporary files and itself afterwards.

SAFETY
- Anyone who knows the password can get the write token (limited to the status repo) and
  the Tailscale key. Keep the password private, change it in Vercel if it leaks, then redeploy.
- The password check waits 1.5 seconds per wrong try. A long passphrase makes guessing hopeless.
- Windows and the browser may warn about the file ("Keep", "More info > Run anyway"). That is normal
  for unknown scripts. Tell your father about it first.
- Vercel's free Hobby plan is meant for personal, non-commercial use. This fits.
- Not tested on a real Windows PC. Try it on one PC first.
