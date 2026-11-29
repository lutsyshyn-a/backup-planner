# Contributing

Use the Windows development prerequisites in the [README](README.md). Keep user-facing labels in Ukrainian and reuse the existing components and design tokens. Use a local test database and fixtures with fictitious credentials, project names and paths.

Run `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test` and `npm.cmd run test:ui`. From `src-tauri`, run `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked`. Describe validation and any change to storage, IPC permissions or signing in the pull request.

Report suspected vulnerabilities privately using the [security policy](SECURITY.md). Changes intended for a release follow the [release process](docs/RELEASING.md).
