# Sidecar management

Desktop builds never bundle `ffmpeg` or `mkvtoolnix`: the app uses the copies installed on the system when they are recent enough, and downloads its own otherwise. **Exception (Docker):** the official `linux/amd64` container image ([`Dockerfile`](../Dockerfile)) installs `ffmpeg` and `mkvtoolnix` via Debian `apt` and the server always runs in `system` mode; desktop builds continue to embed no third-party binaries. Everything lives in `src/main/sidecars/`, which has **no dependency on `electron`**: `createSidecarModule()` receives paths, the 7za path, a consent gate, a progress emitter and a logger. This allows running the whole flow in plain Node.

## Modes

`createSidecarModule()` takes a `mode` (default `managed`; the server passes `system` through `createAppCore({ sidecarMode })`) and returns a `VideoToolManager` (`check`, `resolve`, `install`, `cancel`, `collectGarbage`, `dispose`), the only type the IPC handlers and jobs see.

| Value               | Manager                | Where tools come from                                            |
| ------------------- | ---------------------- | ---------------------------------------------------------------- |
| `managed` (default) | `SidecarManager`       | system, then downloaded copy, then download on request (desktop) |
| `system`            | `SystemSidecarManager` | system only (the server, i.e. the container image)               |

There is no environment variable for it: the container image always ships the tools, so the server never downloads.

### System-only mode (`system-sidecar-manager.ts`)

Reuses `SystemToolDetector` unchanged (same `PATH` search, probe and `minSystemVersion`). The module does not build `ManifestClient`, `SidecarInstaller`, the extractors or the registry, so there is no manifest fetch, no download, no AppImage extraction (no FUSE question), no prune and nothing to confirm (`plan` is always empty).

- `resolve()` keeps the `{ path, env }` contract; `env` is the system one (no `LD_LIBRARY_PATH` from extracted AppImages). A missing tool, one that does not run, or one below the minimum throws `SIDECAR_MISSING` with what is wrong and what to do, e.g. `mkvmerge 102.0 em /usr/bin/mkvmerge é anterior à versão mínima 103.0. Instale o mkvtoolnix 103.0 ou mais recente na imagem ou no PATH (…)`. The ffmpeg service still maps it to `FFMPEG_MISSING`.
- `check()` reports an unusable tool as `unsupported`, the state for which the interface offers no download, with `requiredVersion` = the minimum. It logs the same message at every check, as an error for `mkvmerge`/`mkvextract` and a warning for `ffmpeg` (optional): the boot check puts it in the log. `offline` is false, `installDir` and `manifestUpdatedAt` are empty, `lost` is always `null` (no `last-used.json`).
- `install()` rejects with `UNSUPPORTED_PLATFORM` without asking anything; `collectGarbage()` and `cancel()` do nothing.

The container image is built by [`Dockerfile`](../Dockerfile) (`debian:forky-slim` + Node 26), which installs `mkvtoolnix` ≥ 103.0 and `ffmpeg` ≥ 9.0.2 via `apt` ([docker.md](./docker.md)). Outside the container (`npm run dev:web`) the server uses whatever is on the `PATH`.

## Manifests

Fetched by `ManifestClient` from `manifests/sidecar.json` in this repository, through `https://raw.githubusercontent.com/lsilvatti/bakasub/main/manifests` (`src/main/config/remote.ts`; the repo must stay public), 10 s timeout, validated with Zod (`manifest.schema.ts`). The old `bakasub-manifests` repository and `version.json` are gone: app updates now go through GitHub Releases (see [`release.md`](./release.md)).

- `sidecar.json`: `tools[]` with `name`, `version`, `executableName` and `artifacts[platform][arch] = { url (https), sha256, archiveType: zip|7z|appimage, binaryRelativePath }`.
- Last valid manifest is cached in `userData/cache/manifests/`. The cache is used **only when the network fails**; an invalid remote manifest raises `INVALID_MANIFEST` instead of silently falling back.

### Bumping a sidecar

1. Edit `manifests/sidecar.json`: `version`, `url` and `sha256` (lowercase hex, `sha256sum` of the exact file at the URL) per platform; set `updatedAt`. Keep two-space indentation.
2. `npx vitest run src/main/sidecars/manifest.schema.test.ts` (CI runs it too and rejects invalid manifests). Copy the file to `src/main/sidecars/__fixtures__/sidecar.json`, which a test keeps identical.
3. Merge to `main`: running apps pick it up on the next `sidecars:check` (the manifest is not tied to an app release). Versions are pinned, so any change marks the tool `outdated` and asks for consent again.

The ffmpeg URLs point to **versioned builds hosted by third parties** (martin-riedl.de, gyan.dev). The provider may remove old builds: when a URL starts returning 404, bump to the current build. A silently replaced file fails safely with `CHECKSUM_MISMATCH`.

## Sources and order

`tool-catalog.ts` lists what the app knows about each tool, independently of the manifest:

| Tool         | Required | Oldest system version accepted | Version probe |
| ------------ | -------- | ------------------------------ | ------------- |
| `mkvmerge`   | yes      | 103.0                          | `--version`   |
| `mkvextract` | yes      | 103.0                          | `--version`   |
| `ffmpeg`     | no       | 9.0.2                          | `-version`    |

Each tool resolves on its own, so the three sources can be mixed: **system copy**, then **downloaded copy**, then **download** (only on request, with consent). The minimum applies to system copies only; the downloaded copy stays pinned to the manifest version.

**Optional** (`ffmpeg`, run only to [extract subtitles from MP4](./jobs.md#mp4-sources)): never blocks `ready`, is not part of the "install tools" action unless the person ticks "Include ffmpeg" in the download confirmation (`useConfirmedInstall` plans it along with the requested tools and hides its row until ticked), and raises no boot notice. Its download is also offered where an MP4 needs it and no usable copy exists (`FfmpegMissing`, `sidecars:install ['ffmpeg']`, same in-app confirmation). It stays in the manifest because published versions require every tool listed there. A second optional tool such as `ffprobe` would become required for those published versions, which is why MP4 tracks are listed with `mkvmerge`.

### System detection (`path-lookup.ts`, `system-tools.ts`)

- Searches every absolute directory of the user's `PATH`, in order, without a shell. On Windows, mkvmerge and mkvextract are then also searched in `%ProgramFiles%\MKVToolNix`, where the official installer puts them without touching `PATH`. Relative and empty entries are ignored. On Windows the variable names are case-insensitive, quotes are stripped and the extensions come from `PATHEXT` (a `.cmd`/`.bat` shim cannot be spawned without a shell, so it is refused and the search goes on).
- A candidate is accepted only if the probe exits 0 within 15 s, prints a version in the expected format and that version meets the minimum. ffmpeg git snapshots (`N-…`, `2026-01-01-git-…`) carry no release number and are refused. Otherwise the next candidate is tried.
- There is no checksum for a system binary: the version read is the only gate, and the origin and path are shown in Settings.
- System binaries do not get the `LD_LIBRARY_PATH` of the extracted AppImages. If BakaSub itself runs as an AppImage, the entries under `$APPDIR` are also removed from the inherited variable.
- `SystemToolDetector` depends on neither `electron` nor the manifest; the [system-only mode](#system-only-mode-system-sidecar-managerts) reuses it as is.

A custom install folder that is not in `PATH` is not found (choosing the path by hand is not supported).

### Nothing is remembered as truth

`check()` probes everything again; it runs at every launch (without delaying the window) and whenever the interface asks for a report, and logs the origin, path and version of each tool. `ToolInspector` reuses a successful probe within the session only while the file keeps its size and mtime; failures are never cached. A downloaded copy must also run: one that does not counts as missing, and installing again discards the extracted tree and downloads it anew.

`bin/last-used.json` records which copy of each tool worked last. It never decides which binary runs; it only feeds `lost` in the report: a required tool that worked before and has no usable copy now, with the reason (`not-found`, `not-running`, `too-old`). The interface shows it as a notice above every page, with the download action. When `resolve()` fails with `SIDECAR_MISSING`, the Main emits `sidecars:changed` so the report is fetched again.

## States

`SidecarManager.check()` never downloads. Per tool: `unsupported` (no usable copy and no artifact for platform/arch), `missing` (no usable copy), `outdated` (downloaded copy whose version differs from the manifest: downloaded versions are pinned, not "at least"; it still runs), `ok`. `source` is `system`, `downloaded` or `null`. `ready` is true when `mkvmerge` and `mkvextract` are `ok`.

If the manifest cannot be loaded (no network and no cache, or an invalid one), the report is still produced, marked `offline`, so system and downloaded copies keep working; `install()` raises the error.

## Install flow

The renderer never calls `sidecars:install` straight from a button: `useConfirmedInstall` (`components/sidecars/use-confirmed-install.tsx`) first asks `sidecars:plan { tools }`, which runs the same pending/unit computation below without touching the disk, and shows the result in an in-app dialog (`InstallConfirmDialog`: tool, version, server host, install folder; Cancel is focused). Only "Download and install" sends `sidecars:install`. Closing the dialog installs nothing and shows the "cancelled" line. An empty plan (installed meanwhile) skips the dialog.

```
sidecars:install { tools }
  └─ mutex (SIDECAR_BUSY if another install is running)
  └─ load manifest, compute pending tools (state != ok)
  └─ group by sha256 into InstallUnits (mkvextract+mkvmerge share one; both enter the unit even
     if only one is pending, because they share one archive directory)
  └─ ConsentGate.confirmDownload()   ← desktop: `inAppConsent` (already asked in the app);
                                       server: `refuseDownloads`
        declined ─► { outcome: 'declined' }, nothing touches the disk
  └─ per unit (independent: one failing unit does not stop the others; the result carries `failures[]`):
       1. reuse bin/archives/<sha>/ if all binaries exist and run (a broken copy is deleted)
       2. downloadVerified()  → bin/downloads/<sha>.<ext>
       3. extract into bin/archives/.partial-<sha>-<uuid>
       4. tryPrune(): copy only needed files, probe the copy, adopt it (fallback: full tree)
       5. adopt → bin/archives/<sha>/ (rename ladder, see “Windows file locks”)
       6. probeAll(): chmod + run `--version` (`-version` for ffmpeg)
       7. InstalledRegistry.update() → bin/installed.json (atomic write)
  └─ collectGarbage(): drop archives no tool references; drop downloads older than 7 days
```

Cancellation (`sidecars:cancel` or shutdown) aborts the shared `AbortController`, which reaches `fetch` and the `ProcessRunner`.

## Windows file locks (`fs-resilient.ts`)

A freshly executed `.exe` (the probe of the pruned copy) can keep a handle open for several seconds (Defender real-time scan, Search Indexer, the exiting process), so `rename` of a folder containing it fails with `EPERM`/`EBUSY`/`EACCES`. `SidecarInstaller.adopt()` therefore climbs a ladder, logging the original error before each step:

1. `rename(pruned, final)` with backoff on EPERM/EBUSY/EACCES (~10 s total on Windows, ~0.7 s elsewhere).
2. Recursive copy of the pruned tree to `final` (the locked source is left to cleanup/GC).
3. Same two steps with the **full** tree, which was never executed by the app and has no probe handle.
4. Fail with `EXTRACT_FAILED`, message carrying the original error code and the destination path.

All `finally` cleanups (staging, pruned dir, downloaded archive) and `collectGarbage()` are best-effort (`rm` with `maxRetries`) and never throw, so they cannot mask the install error. Leftover `.partial-*` folders are removed by `collectGarbage()` at app boot and after every install.

Tip (optional, never required): excluding `%APPDATA%\bakasub\bin` from Windows Defender real-time scanning avoids the delays.

## Download (`downloader.ts`)

- Streams to `<dest>.part`; SHA-256 is computed on the fly.
- Resume: a sidecar `<dest>.part.json` stores a validator (strong ETag or `Last-Modified`). The next attempt sends `Range: bytes=N-` + `If-Range`. `206` with a matching `Content-Range` appends (the existing bytes are re-hashed first); `200` restarts from zero; `416` discards the part.
- Retry: up to 4 attempts, backoff 1 s → 8 s, only for `NETWORK` errors. Cancellation and network failures **keep** the `.part`; `CHECKSUM_MISMATCH` deletes it.
- 30 s idle timeout, redirects to `http` are refused, truncated bodies are detected by length.

## Extraction and pruning

| Archive     | Extractor                                                                | Prune rule                                                                                                  |
| ----------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `zip`, `7z` | `7za` from `7zip-bin` (unpacked from the asar; `chmod` applied on Linux) | binaries + sibling `*.dll`                                                                                  |
| `appimage`  | `./x.AppImage --appimage-extract` (no FUSE)                              | binaries + transitive `DT_NEEDED` closure resolved in `usr/lib` (`elf-needed.ts`), symlink chains preserved |

Measured: MKVToolNix AppImage 153 MB → 55 MB; Windows MKVToolNix 260 MB → 50 MB; ffmpeg 315 MB → 101 MB. `mkvmerge`/`mkvextract` link `libQt6Core` (and ICU), so removing Qt wholesale breaks them; the closure is computed from the ELF headers rather than `ldd`.

## Runtime usage

```ts
const { path, env } = await sidecars.resolve('mkvmerge')
```

`path` is absolute and `source` says where it came from. `env` is mandatory for AppImage-derived binaries: without `LD_LIBRARY_PATH=<root>/usr/lib` they fail to load their libraries. Spawn through `ProcessRunner` (optional timeout, SIGTERM → SIGKILL after a grace period, stderr logged, `onStdoutLine` for line-based progress such as mkvtoolnix `--gui-mode`, children tracked and killed by `disposeAll()` on shutdown).

`ProcessRunner` stdout handling:
- Captured stdout is capped at `maxStdoutBytes` (UTF-8 bytes, default 1 MB). Past it the rest is dropped and `RunResult.stdoutTruncated` is `true`, so callers fail explicitly instead of on an opaque `JSON.parse`. `MkvToolnix.probe` asks for 16 MB (`PROBE_MAX_STDOUT_BYTES`; MKVs with many tracks, chapters or attached fonts exceed 1 MB) and throws `MEDIA_TOOL_FAILED` when truncated.
- `captureStdout` defaults to `true`, except when `onStdoutLine` consumes the stream (`--gui-mode`): then only an 8 KB tail is kept, and the stdout summary in the exit log is built only when `code !== 0`.
- `disposeAll(graceMs)` sends SIGTERM and resolves as soon as every child has closed, or after `graceMs`, whichever comes first; survivors get SIGKILL.

## Layout under `userData/bin`

```
installed.json                 tool → { version, archiveSha256, archiveType, binaryRelativePath, installedAt }
last-used.json                 tool → { source, path } of the last copy that worked
archives/<sha256>/             pruned, deduplicated contents
downloads/<sha256>.<ext>[.part|.part.json]
```

## Known limitations

- Trust root is the `main` branch of this repository: whoever can change `manifests/sidecar.json` can change what is executed. Keep the branch protected; manifest signing is a possible future step.
- Upstream links must be versioned. Rolling links (e.g. `ffmpeg-release-essentials.7z`) break the pinned SHA-256 on the next upstream release (safe failure: `CHECKSUM_MISMATCH`).
- Windows execution was verified with the pruned binaries under wine; native Windows execution is covered by the CI smoke test only for the app itself, not for sidecar installation.

The confirmation is renderer copy (`welcome.tools.confirm.*`), so it follows the app language like any other screen. Since it lives in the renderer, a compromised renderer could start a download without asking; what it can fetch is still limited to the manifest's pinned URLs and SHA-256.

## Testing the download in dev (`--no-sidecar`)

`npm run dev:no-sidecar` (= `electron-vite dev -- --no-sidecar`) starts the app as if no video tool were installed: `SystemToolDetector` ignores `PATH` and the standard install folders (`ignoreInstalled`), and the tools folder is a new empty temporary directory (`bakasub-no-sidecar-*` in the OS temp folder) instead of `userData/bin`, removed when the app quits. Every launch therefore shows the missing-tools flow and downloads again. The flag is ignored in a packaged build (`config/no-sidecar.ts`).
