# Release checklist

Use PowerShell from the repository root. The main branch and all old tags become visible after a public push. Review history, screenshots, local artifacts and Gitleaks output first. Enable private vulnerability reporting in GitHub when preparing the repository.

Confirm the repository owner's rights to publish the code and branding under MIT. The license uses the GitHub identity in the existing Git configuration. The bundled Inter font keeps its separate [SIL Open Font License](INTER-LICENSE.txt).

## Configure GitHub

The confirmed repository is `lutsyshyn-a/backup-planner`. Review the remote and visibility. Change visibility only after the owner approves public publication. GitHub's notice explains the consequences of making the repository public.

```powershell
$repo = 'lutsyshyn-a/backup-planner'
gh repo view $repo --json nameWithOwner,visibility,url
git remote get-url origin
gh repo edit $repo --visibility public --accept-visibility-change-consequences
```

For a new repository that does not already exist, use the equivalent initialization steps.

```powershell
gh auth login --hostname github.com
$owner = gh api user --jq .login
$repo = "$owner/backup-planner"
gh repo create $repo --public --description 'Windows desktop app for local PostgreSQL, Supabase and Neon backups'
git remote add origin "https://github.com/$repo.git"
gh repo edit $repo --add-topic backup,postgresql,supabase,neon,tauri,rust,react,typescript,windows,desktop-app,database-backup,open-source
```

Use `https://github.com/$repo/releases` for README download links and `https://github.com/$repo/actions/workflows/ci.yml/badge.svg` for its CI badge after the repository is configured.

If local Git reports dubious ownership, use `git -c safe.directory=D:/backuper` for each invocation from the trusted workspace.

## Configure signing

If a signing key already exists, reuse it. Generate a first key interactively from the repo root. Use `-w` with a path outside the repository so that the CLI writes the key to a file, then enter a passphrase when prompted.

```powershell
$keyDir = Join-Path $env:LOCALAPPDATA 'BackupPlannerSigning'
New-Item -ItemType Directory -Force -Path $keyDir | Out-Null
$key = Join-Path $keyDir 'updater.key'
if (Test-Path -LiteralPath $key) { throw 'Use the existing key or select its existing location.' }
npm.cmd run tauri signer generate -- -w $key
```

Use the commands below to upload the private key from the file and enter the passphrase interactively. Keep protected, independent backups of both.

```powershell
Get-Content -Raw -LiteralPath $key | gh secret set TAURI_SIGNING_PRIVATE_KEY --repo $repo
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --repo $repo
gh variable set TAURI_UPDATER_PUBLIC_KEY --repo $repo --body ((Get-Content -Raw -LiteralPath "$key.pub").Trim())
```

The public key must match the private key. Only the two named secrets contain private material. Tauri's signing guide documents the key format. [Tauri Updater](https://v2.tauri.app/plugin/updater/)

## Push and review a draft

After approval, push the reviewed `main` and verify CI. Once key setup and the workflows are confirmed, tag the reviewed release commit. The pipeline signs on Windows and creates a draft.

```powershell
git push -u origin main
gh run list --repo $repo --workflow ci.yml --branch main
node scripts/release.mjs check v0.1.0
git tag -a v0.1.0 -m 'Backup Planner v0.1.0'
git push origin refs/tags/v0.1.0
gh run list --repo $repo --workflow release.yml
gh release view v0.1.0 --repo $repo
```

Download the draft assets in an isolated Windows environment. Compare SHA-256 hashes, verify the registered installer identity, check the static manifest and run the signed upgrade acceptance test. After the owner approves, publish with `gh release edit v0.1.0 --repo $repo --draft=false --latest`. Download the public `latest.json` over HTTPS and verify its installer link. Preserve published artifacts. If a correction is needed, release a new version.

## Next version

Run `node scripts/release.mjs set 0.1.1`. Add `docs/release-notes/v0.1.1.md`, update the Ukrainian notes, README badges and CHANGELOG, rerun checks and commit. Reuse the existing key and repository. Follow the draft process with `v0.1.1` and test upgrading from `v0.1.0` before approval.
