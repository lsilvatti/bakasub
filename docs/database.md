# Database

SQLite through `@libsql/client` + Drizzle ORM. File: `userData/bakasub.db`.

## Initialization (`src/main/database/init.ts`, wrapped by `client.ts`)

`initDatabase(client, migrationsFolder)` has no Electron dependency, so tests run it against a temporary file (not `:memory:`: `client.transaction()` opens a second connection, which would see an empty in-memory database).

```
createClient({ url: file:// })
PRAGMA auto_vacuum            → if not INCREMENTAL: PRAGMA auto_vacuum = INCREMENTAL; VACUUM (once)
PRAGMA journal_mode = WAL
PRAGMA synchronous = NORMAL
PRAGMA foreign_keys = ON
PRAGMA busy_timeout = 5000
drizzle(client, { schema }) → migrate(db, { migrationsFolder: paths.migrations() })
```

`auto_vacuum = INCREMENTAL` lets the Job Memory prune give pages back to the OS with `PRAGMA incremental_vacuum` instead of a full `VACUUM`. Caveat: `@libsql/client`'s `execute()` steps a statement only once and `incremental_vacuum` frees **one page per step**, so it must run through `client.executeMultiple()` (`sqlite3_exec`, runs to completion). The `Database` type exposes `$client` for that.

`paths.migrations()` is `<appPath>/drizzle` in development and `process.resourcesPath/drizzle` when packaged (`extraResources` in `electron-builder.yml`).

On shutdown the `database` disposer runs `PRAGMA wal_checkpoint(TRUNCATE)` and closes the client, leaving an empty `-wal` file. The `job-memory` disposer is registered after it, so (LIFO) in-flight cache writes finish before the database closes.

## Migrations

```bash
npm run db:generate   # drizzle-kit generate → drizzle/
npm run db:check      # consistency check, also run in CI
```

Schema files live in `src/main/database/schema/` and are re-exported from `index.ts`. Migrations are committed.

**Incremental only.** Every schema change is a new migration (`npm run db:generate -- --name <what>`) and an applied migration is never edited: `assertMigrationHistory` refuses to boot (`DB_SCHEMA_MISMATCH`) when an applied migration is missing or changed locally (Drizzle's migrator alone only compares the last timestamp). History:

| Migration                     | Change                                                                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `0000_lonely_gambit`          | initial schema                                                                                                                    |
| `0001_job_memory_media_scope` | `job_memory.media_scope` (default `''`, existing rows get `''`) + rebuilt unique key index                                        |
| `0002_jobs_batch_status_idx`  | `jobs_batch_idx` replaced by `(batch_id, status)`; `artifacts.preflight.repeats` removed from jobs not in `awaiting-confirmation` |
| `0003_jobs_updated_at_idx`    | `jobs_updated_at_idx` on `updated_at` (cheap fingerprint for the stats cache)                                                     |
| `0004_jobs_archived_at`       | `jobs.archived_at` (nullable) + `jobs_archived_created_idx` on `(archived_at, created_at)`; existing jobs stay in the Queue       |

## Tables

### `presets`

Custom presets only (built-ins live in code, see [`presets.md`](./presets.md)).

| Column        | Type                                     | Notes                                             |
| ------------- | ---------------------------------------- | ------------------------------------------------- |
| `id`          | text PK (UUID)                           | built-in ids (`builtin:*`) never appear here      |
| `name`        | text, unique                             |                                                   |
| `media_type`  | text                                     | free label, 1–40 chars                            |
| `temperature` | real                                     |                                                   |
| `prompt`      | text                                     | style guidance (System Prompt)                    |
| `glossary`    | text (JSON), default `'[]'`              | termbase injected at the top of the System Prompt |
| `copied_from` | text, nullable                           | origin preset id when duplicated                  |
| `created_at`  | integer (ms), default `unixepoch()*1000` |                                                   |

### `settings`

Plain (non-secret) settings: `key` text PK, `value` JSON, `updated_at`. Every key, its Zod schema and its default live in one registry, `SETTINGS_SCHEMA` (`src/main/settings/settings-schema.ts`); `SettingsService` returns the default for a missing or invalid value (logged) and validates on write. Current keys: `models.cache` (normalized `/api/v1/models` catalog, see [`llm.md`](./llm.md)), `jobs.concurrency` (1–4, default 2), `tracks.preferredSourceLangs` (default `['en']`), `preflight.autoConfirmBelowUsd` (USD, default `0` = only a zero cost goes on without asking; a stored `null` deletes the row, so there is no "always ask" and a never-set value follows the default), `translation.defaultModel` (`null`), `translation.defaultTargetLang` (`null`), `translation.defaultPresetId` (`builtin:series`), `translation.targetLangs` (`[]`, the user's target languages), `models.favorites` (`[]`, the only models offered when translating), `logs.level` (`info` or `debug`, see [`logging.md`](./logging.md)), `ui.language` (`en`, `pt-BR` or `null` = follow the system), `tmdb.inviteDismissed` (`false`; the invitation to add a TMDB key after the first translation was dismissed), `integrations.jellyfin` / `integrations.bazarr` / `integrations.sonarr` / `integrations.radarr` (each stored as a JSON object `{ enabled: false, url: '', pathMappings: [] }` in `settings` rather than a separate table, because `settings.value` already stores Zod-validated JSON and `SettingsService` handles nested objects and defaults uniformly; URLs are restricted to `http:`/`https:` without credentials and trailing slashes stripped; `pathMappings` require normalized absolute POSIX or Windows paths without `..` segments, optional `*` segment wildcards (`to` cannot have more `*` than `from`), and unique `from` prefixes, case-folded on Windows), and the advanced `llm.rateLimit.*` / `llm.retry.*` keys (see [`rate-limits.md`](./rate-limits.md)).

The renderer reads and writes the public subset through `PreferencesService` (`settings:get` / `settings:update`, never `models.cache` or `integrations.*`). Integration settings are read and written through `IntegrationsService` (`integrations:list`, `integrations:get`, `integrations:set`, `integrations:clear-key`), which combines the JSON config from `SettingsService` with write-only key presence (`hasKey`) from `SecretVault`. `PreferencesService` enforces the links between keys: the default model is always a favorite and the default language is always in `translation.targetLangs` (setting a default adds it; removing the current default without changing it → `SETTINGS_CONFLICT`), languages are canonical BCP-47 without duplicates, and the default preset must exist. Changing `jobs.concurrency` kicks the queue right away; lowering it never interrupts running jobs. `llm.retry.baseDelayMs` must not exceed `llm.retry.maxDelayMs` (`SETTINGS_CONFLICT`). `settings:reset { keys }` restores factory defaults through the same rules. Saving `null` deletes the row (the `value` column is NOT NULL and every nullable key defaults to `null`), so it reads back as the default.

### `secrets` and `vault_keys`

Envelope encryption (`src/main/settings/secret-vault.ts`):

- `vault_keys(version PK, wrapped, protection, created_at)`: a random 32-byte master key, wrapped by Electron `safeStorage` (`protection = 'os'`: DPAPI, Keychain, libsecret/KWallet) or stored raw (`'none'`: no OS keyring, or Linux `basic_text` backend). A raw key is promoted to `os` automatically when the keyring becomes available. If the wrapped key can no longer be unwrapped (keyring changed), the vault is reset and the secrets are discarded (`recovered: true`, logged); the user re-enters them.
- `secrets(key PK, ciphertext, iv, tag, key_version, updated_at)`: AES-256-GCM per secret, random 12-byte IV, the secret name as AAD (a ciphertext copied to another row does not decrypt). A tampered row reads as `null`, never throws. Known keys include `openrouter.apiKey`, `tmdb.credential`, `opensubtitles.apiKey`, `opensubtitles.login`, `server.apiKey`, and `integrations.{jellyfin,bazarr,sonarr,radarr}.apiKey`.
- Kept apart from `settings` so no settings query can leak key material to logs or IPC. Secrets never travel to the renderer (`settings:set-api-key` and `integrations:set` are write-only).

### `job_memory`

| Column            | Type                                     | Notes                                                                                                                    |
| ----------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `id`              | integer PK autoincrement                 |                                                                                                                          |
| `context_hash`    | text, not null                           | sha256 of `v2[\x01speaker]\0prev\0payload` (see [`job-memory.md`](./job-memory.md))                                      |
| `target_lang`     | text, not null                           | canonical BCP-47 (`pt-BR` ≠ `pt-PT`)                                                                                     |
| `model`           | text, not null                           | OpenRouter model id                                                                                                      |
| `prompt_hash`     | text, not null, default `''`             | sha256 of `{ glossary, rules, style }` (see `promptHash`); `''` when no hash was recorded                                |
| `media_scope`     | text, not null, default `''`             | work of the job's TMDB context (`tmdb:<kind>:<id>`, see `mediaScope`); `''` without a work (default of migration `0001`) |
| `source_text`     | text, not null                           | source payload with markers (`<gN>`, `<xN/>`, `<br/>`)                                                                   |
| `translated_text` | text, not null                           | translated payload with markers                                                                                          |
| `updated_at`      | integer (ms), default `unixepoch()*1000` | last rewrite of the translation                                                                                          |
| `last_used_at`    | integer (ms), default `unixepoch()*1000` | last hit or write; the prune works on this column                                                                        |

Indexes: unique `(context_hash, target_lang, model, prompt_hash, media_scope)`; `last_used_at`.

Repository: `src/main/database/repositories/job-memory.repository.ts` (`lookupMany`, `upsertMany` in one transaction, `touch`, `prune` + `incremental_vacuum`, `stats` with real on-disk bytes from `dbstat`). Policy lives in the service; see [`job-memory.md`](./job-memory.md).

### `jobs`

| Column                                                     | Type                   | Notes                                                                                           |
| ---------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------- |
| `id`                                                       | text PK (UUID)         |                                                                                                 |
| `kind`                                                     | text                   | `extract` / `translate` / `mux` / `pipeline`                                                    |
| `batch_id`                                                 | text, nullable         | reserved for batch mode                                                                         |
| `status`                                                   | text                   | see [`jobs.md`](./jobs.md)                                                                      |
| `step`                                                     | text, nullable         | current step, or where it stopped                                                               |
| `spec`                                                     | JSON                   | validated, frozen request (paths, options, **resolved preset snapshot**)                        |
| `progress`                                                 | JSON                   | last persisted progress (per step / translation chunk)                                          |
| `artifacts`                                                | JSON                   | per-step outputs with size + sha256 (retry resumes from the failed step)                        |
| `result`                                                   | JSON, nullable         | outputs, warnings, LLM usage, cache hits, failed lines                                          |
| `error`                                                    | JSON, nullable         | `{ code, message }`                                                                             |
| `attempt`                                                  | integer, default 1     | incremented by `jobs:retry`                                                                     |
| `created_at` / `updated_at` / `started_at` / `finished_at` | integer (ms)           |                                                                                                 |
| `archived_at`                                              | integer (ms), nullable | set when the job leaves the Queue (kept, not deleted); see [`jobs.md`](./jobs.md#archived-jobs) |

Indexes: `(status, created_at)` (FIFO queue), `(archived_at, created_at)` (the Queue and the archived listing), `(updated_at)` (stats fingerprint), `(batch_id, status)` (a batch's jobs, per-batch counts, the batch's `awaiting-confirmation` projection). Every transition is a single `UPDATE`.

### `media_cache`

`key` text PK (`tmdb:search:<query>`, `tmdb:movie:<id>`, `tmdb:tv:<id>`, `tmdb:episode:<id>:<s>:<e>`), `value` JSON (normalized response), `fetched_at` (ms). TTL is applied on read (searches 1 day, details 30 days; expired entries are still served offline). The periodic maintenance deletes entries past their TTL (`CachedMediaProvider.pruneExpired`). See [`media-context.md`](./media-context.md). Secrets: the TMDB credential lives in `secrets` as `tmdb.credential`.

### `batches`

`id` text PK, `name` (the name given at creation or the folder name; `''` for a loose-file batch, read as `null` by `BatchService` so each reader builds the "N files" label in its own language; a non-empty stored name is returned as is), `kind` (`extract` / `translate` / `pipeline`), `root` (source folder or `null`), `options` (JSON: preset id, notes, languages, output dir, mux options), `created_at`. Created together with its jobs in one transaction (`BatchRepository.insertWithJobs`); status is aggregated from `jobs.batch_id`. A batch left with no job (removed from the queue) is deleted by `jobs:clear-completed` and by the job garbage collection (`BatchRepository.deleteOrphans`).

Repositories: `preset.repository.ts` (custom presets; validation and built-ins in `PresetService`), `job.repository.ts`, `batch.repository.ts`.
