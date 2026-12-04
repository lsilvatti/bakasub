# Media server integrations

Shared integration layer (`src/main/integrations/` and `src/main/operations/integrations.operations.ts`) for connecting BakaSub to external media servers. Currently active for **Jellyfin** and structured around common configuration, vault storage, path-prefix mapping, and post-job coalescing primitives so additional integrations (such as **Sonarr** and **Radarr**) plug into the same infrastructure.

```
Settings / UI ──► integrations:set ──► IntegrationsService
                                           ├─► settings: integrations.<id> (enabled, url, pathMappings)
                                           └─► SecretVault: integrations.<id>.apiKey (write-only)

EventBus (jobs:progress)
  └─► subscribePostJobNotifiers
        └─► PostJobNotifier (5 s debounce, 30 s max wait, in-memory dedupe)
              └─► mapPath ──► JellyfinClient (POST /Library/Media/Updated)
                                └─► in-memory IntegrationNotifyAttempt (integrations:last-attempt)
```

---

## Configuration and secret vault

`INTEGRATION_IDS` (`src/shared/ipc-contract.ts`) defines the supported integration identifiers: `'jellyfin' | 'sonarr' | 'radarr'`.

- **Config (`integration-schema.ts`, `settings-schema.ts`):** Each integration stores an `IntegrationConfig` JSON object under `integrations.<id>` in `settings`, defaulting to `{ enabled: false, url: '', pathMappings: [] }`.
  - `normalizeIntegrationUrl` accepts `''` (unconfigured) or `http://` / `https://` URLs up to 2048 characters, rejects embedded credentials (`user:pass@`), query strings, fragments, and control characters, and strips trailing slashes.
- **API keys (`SecretVault`):** Stored under `integrations.<id>.apiKey` with AES-256-GCM envelope encryption (see [database.md](./database.md)). Keys are write-only: `IntegrationsService.get` and `list` return `IntegrationState` (`{ enabled, url, pathMappings, hasKey }`) and never send secret material over IPC or HTTP.
  - Passing `apiKey: string` to `integrations:set` registers the secret with `redactor` (`onSecret`) before writing to the vault.
  - Passing `apiKey: null` or calling `integrations:clear-key` deletes the secret from the vault without changing `enabled`, `url`, or `pathMappings`.
  - `IntegrationsService.getApiKey(id)` is restricted to Main/server callers (HTTP clients).

---

## Path-prefix mapping (`path-mapping.ts`)

Pure, zero-I/O prefix translator (`mapPath(path, mappings)`) shared across integrations when BakaSub and a media server access the same storage through different mount points or operating systems.

- **Validation (`normalizeMappingPath`):**
  - Accepts absolute paths up to 4096 characters in POSIX (`/…`), Windows drive (`D:\…`), or Windows UNC (`\\server\share\…`) format.
  - Rejects relative paths, `..` traversal segments, empty values, and control characters.
  - Normalizes separators (`/` for POSIX, `\` for Windows) and strips trailing slashes while preserving roots (`/`, `D:\`, `\\server\share`).
- **Uniqueness (`mappingPrefixKey`):** `pathMappingsSchema` allows up to 100 rows per integration and rejects duplicate `from` prefixes. Comparison ignores separator style and trailing slashes, and folds case on Windows paths while staying case-sensitive on POSIX paths.
- **Matching (`mapPath`):** Picks the longest matching `from` prefix on segment boundaries (`startsWithSegments`) and appends the unmatched remainder onto `to`, preserving the original casing of the remainder even on Windows. If `mappings` is empty or no prefix matches, `path` is returned unchanged.
- **Direction:** Each integration stores `{ from, to }` in its own config. Jellyfin maps BakaSub paths → Jellyfin paths before sending update notifications; pull-based integrations (such as Sonarr or Radarr) can apply `mapPath` in the direction required by their workflows.

---

## Jellyfin HTTP client (`jellyfin-client.ts`)

Shared by Electron Main and the headless server via `globalThis.fetch`.

- **Authentication & timeout:** Reads `IntegrationConfig` and the API key dynamically from `IntegrationsService`. Requests send `Accept: application/json` and `Authorization: MediaBrowser Token="<key>"`, with a 10 s timeout (`JELLYFIN_TIMEOUT_MS = 10_000`) via `AbortSignal.timeout` combined with any caller `AbortSignal`.
- **Network gating:** When `enabled` is `false`, explicit client methods throw `JellyfinError('DISABLED')` without opening a connection, and `notifyPathsUpdated` returns immediately as a no-op.
- **Endpoints:**
  - `testConnection()` → `GET /System/Info` → `{ serverName, version }`.
  - `listLibraryFolders()` → `GET /Library/VirtualFolders` → `{ name, locations[] }[]` (displayed in the UI beside BakaSub's local or mounted paths to help configure path mappings).
  - `notifyPathsUpdated(paths)` → `POST /Library/Media/Updated` with `{ Updates: [{ Path, UpdateType: 'Modified' }] }` for unique, non-empty, already-mapped paths.
  - `refreshAllLibraries()` → `POST /Library/Refresh` to trigger a full library scan.
- **Errors and redaction:** Network/HTTP errors map via `jellyfinAppErrorCode` to `AppErrorCode` (`JELLYFIN_DISABLED`, `JELLYFIN_UNCONFIGURED`, `JELLYFIN_AUTH` on 401/403 or invalid key characters, `JELLYFIN_TIMEOUT`, `JELLYFIN_UNREACHABLE`, `JELLYFIN_HTTP`). Error messages pass through `redactor` and strip the API key before logging to `logger.http.error`.

---

## Post-job coalescer and last-attempt state (`post-job-notifier.ts`)

Generic batching layer designed to serve multiple post-job notification targets (`Jellyfin`, and later `Sonarr` / `Radarr` rescans).

- **Target interface (`PostJobTarget<T>`):** Each integration supplies `{ id, isActive(), notify(items, signal) }`. `createJellyfinPostJobNotifier` checks `enabled && hasKey` in `isActive()`, re-reads config on flush, runs `mapPath(p, config.pathMappings)`, deduplicates mapped paths, and calls `jellyfin.notifyPathsUpdated`.
- **Event subscription (`subscribePostJobNotifiers`):** Listens to `jobs:progress` on `EventBus` (ignoring duplicate status emissions per job ID and `restored: true` events from cancelled line retries). When a job transitions to `completed` or `completed-with-warnings`, it reads `job.result?.outputs` (written subtitle files and/or muxed MKVs from `extract`, `translate`, `mux`, `pipeline`, and line-retry jobs) and enqueues non-empty paths into every registered notifier.
- **Coalescing window:**
  - Pending items are deduplicated in memory by key (`Map<string, T>`).
  - A trailing debounce (`POST_JOB_DEBOUNCE_MS = 5_000` ms) waits for quiet time after the latest job output before flushing.
  - A max-wait ceiling (`POST_JOB_MAX_WAIT_MS = 30_000` ms) ensures continuous multi-file batches flush periodically instead of waiting indefinitely.
  - Timers call `.unref?.()`, and `isActive()` is checked both at enqueue time and right before flushing.
- **Shutdown (`ShutdownCoordinator`):** Registered under `post-job-notifiers` in `createAppCore` (`src/main/bootstrap/create-app-core.ts`). Calling `dispose()` drops pending items, clears timers, and aborts any in-flight `AbortController` requests.
- **Last-attempt status and failure behavior:** There is **no persistent retry queue**. If `target.notify` throws, the notifier logs a warning (`logger.http.warn`) and records an in-memory `IntegrationNotifyAttempt` (`{ at, ok: false, count, error }`); successful batches record `{ at, ok: true, count }`. Each completed attempt is also emitted on `EventBus` via `integrations:attempt` so the UI updates live. Job outcomes are never affected by integration failures, and `lastAttempt` is not persisted across restarts.

---

## Operations and renderer UI

| Operation                       | Input                                            | Output                                    |
| ------------------------------- | ------------------------------------------------ | ----------------------------------------- |
| `integrations:list`             | none                                             | `Record<IntegrationId, IntegrationState>` |
| `integrations:get`              | `{ id }`                                         | `IntegrationState`                        |
| `integrations:set`              | `{ id, enabled?, url?, pathMappings?, apiKey? }` | `IntegrationState`                        |
| `integrations:clear-key`        | `{ id }`                                         | `IntegrationState`                        |
| `integrations:jellyfin-test`    | `{ url?, apiKey? } \| none`                      | `JellyfinServerInfo`                      |
| `integrations:jellyfin-folders` | none                                             | `JellyfinLibraryFolder[]`                 |
| `integrations:jellyfin-refresh` | none                                             | `{ refreshed: true }`                     |
| `integrations:last-attempt`     | `{ id }`                                         | `IntegrationNotifyAttempt \| null`        |

All operations are exposed identically over Electron IPC (`window.api.integrations.*`) and the headless server HTTP bridge (`/api/invoke/*`). `integrations:jellyfin-test` accepts optional draft `url` / `apiKey` overrides so the UI can verify unsaved edits before persisting; any supplied draft key is registered with `redactor` before the request runs.

In the renderer (`src/renderer/src/pages/settings/integrations-section.tsx` and `integrations/`), **Settings → Integrations** renders `IntegrationSubtabs` (`Jellyfin` active; `Bazarr`, `Sonarr`, and `Radarr` disabled placeholders) alongside shared reusable controls: `IntegrationKeyField` (write-only key input with **Key saved** / **Replace key** / **Remove key**) and `PathMappingSection` (side-by-side comparison of BakaSub paths and remote library folders, plus validated prefix rows).

### Standard panel contract (Jellyfin and upcoming integrations)

- **Immediate enable toggle:** toggling the integration switch persists `enabled` immediately.
- **Unified draft form & single highlighted Save:** URL, API key draft, and path mappings stay in local draft state (no save-on-blur) and persist together in one `integrations:set` call via the footer **Save** button (`variant="default"`), alongside **Discard changes** (`variant="ghost"`). **Test** and other actions use `variant="outline"` so **Save** is the sole highlighted action on the screen and activates/highlights only when dirty and ready.
- **Draft-aware Test gating Save:** backend `test` operations accept optional `{ url?, apiKey? }` overrides (redacting any draft `apiKey` with `redactor`) to verify unsaved edits without persisting. Any unsaved URL or API key edit keeps **Save** disabled until **Test** succeeds for the exact current URL and key; changing either field afterwards invalidates the test. Mapping-only edits enable **Save** directly when the connection is already healthy, and otherwise wait for a passing **Test**.
