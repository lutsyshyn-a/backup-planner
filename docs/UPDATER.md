# Application updates

The release workflow generates a Tauri configuration overlay from the actual GitHub repository and the public signing key. It enables updater artifacts and binds the installed build to the repository's HTTPS `releases/latest/download/latest.json`. The launch check runs in the background. Settings show the version, release notes, latest check of the session and the manual check button. Turn off automatic checks in **Оновлення застосунку**.

Only newer stable versions are offered. The signed installer is downloaded after consent. Tauri validates the signature and signed version. GitHub release metadata is rendered as text. The install command excludes concurrent project mutations and checks the active backup queue before flushing the workspace. NSIS handles quiet installation, app exit and restart. The same product and application identifiers preserve app data, window state and Credential Manager entries.

For alpha.2, run the stable NSIS installer over the existing installation once. Updater signing is separate from Windows Authenticode and SmartScreen can still give its usual warning. Updates are supported for the installed x64 NSIS build.

## Isolated upgrade acceptance test

1. Use a disposable Windows VM and a separate test GitHub repository. Generate an independent test key. Build two stable versions with the same identity and the test repository endpoint. Keep them out of the production channel.
2. Install the older version. Add a test PostgreSQL project and a stored synthetic password, create a backup on a test database, and change theme, window position and tool settings. Record archive hashes and timestamp.
3. Publish the newer version only in the test repository. Check manually and on restart, verify summary and actual progress, and try the install command while a long test backup is active. Finish or cancel the backup and approve installation.
4. Confirm restart, version, a single installed entry, matching archive hashes, and intact settings, history and credentials. Confirm that checking again shows the current version. Check offline behavior.
5. In the isolated endpoint, serve a corrupted installer with its original signature and test a package signed by a different key. Both attempts must fail before installation. Test a malformed manifest, an older version and a prerelease. Finally install v0.1.0 over alpha.2 in a clean snapshot of the VM and confirm that the test data still works.

[Official Tauri Updater reference](https://v2.tauri.app/plugin/updater/) · [Release workflow](RELEASING.md)
