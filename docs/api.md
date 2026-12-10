# Read-only Dashboard API (`/api/v1`)

BakaSub's headless server exposes read-only `GET` endpoints under `/api/v1` for dashboards such as [Homepage](https://gethomepage.dev) (`customapi`). Responses are flat JSON objects, so each field maps straight to a widget.

No endpoint under `/api/v1` creates, modifies, or cancels jobs.

## Authentication

- All `/api/v1/*` routes require authentication (`401 UNAUTHORIZED` when missing or invalid).
- Pass the read-only dashboard API key (`bsk_…`), generated and rotated in **Settings → Keys**, in either:
  - `x-api-key: <key>` (recommended for Homepage)
  - `Authorization: Bearer <key>`
- The web sign-in cookie (`bakasub_session`, or `__Host-bakasub_session` over HTTPS) is also accepted on `/api/v1/*`, whereas the read-only API key is rejected (`403 FORBIDDEN`) on every other route (the ones the web interface itself uses) and on non-`GET` methods.
- `GET /healthz` stays unauthenticated for container liveness checks (`{ "status": "ok" }`).

## Privacy & Redaction

Responses under `/api/v1` never include:

- Full filesystem paths (`source` contains only the file basename; `outputs` and `outputDir` are omitted).
- API keys or vault metadata.
- Translation prompts, glossaries, user notes, or TMDB synopses.
- Subtitle text or `failedLines` excerpts.
- Raw error messages that could contain local paths (`errorCode` only).

---

## Endpoints

### `GET /api/v1/health`

Server and database readiness without sensitive details.

**Response (`200 OK`)**

```json
{
  "status": "ok",
  "version": "1.1.0",
  "database": "ok",
  "busy": false,
  "uptimeSeconds": 3600
}
```

| Field           | Type                 | Description                                        |
| --------------- | -------------------- | -------------------------------------------------- |
| `status`        | `"ok" \| "degraded"` | `"degraded"` if the SQLite check fails.            |
| `version`       | `string`             | Server version from `package.json`.                |
| `database`      | `"ok" \| "error"`    | Result of a lightweight `SELECT 1` database check. |
| `busy`          | `boolean`            | `true` while at least one job is running.          |
| `uptimeSeconds` | `number`             | Seconds elapsed since the HTTP server booted.      |

---

### `GET /api/v1/stats`

Aggregated queue counts, translation cache hit rate, and accumulated translation cost across all persisted jobs, archived ones included: removing a job from the Queue (which archives it) does not change these numbers. Only a permanent delete from the History removes a job from the stats. Current-state counters (`activeJobs`, `queuedJobs`, `awaitingConfirmationJobs`) ignore archived jobs.

The job aggregate is kept in memory and reused while the `jobs` table is unchanged (a cheap `COUNT(*)` + `MAX(updated_at)` + archived-count probe, so archiving and permanent deletes both invalidate it) and no `jobs:progress` event arrived, so frequent polling does not re-read every job. `memoryEntries` is always read live.

**Response (`200 OK`)**

```json
{
  "totalJobs": 42,
  "activeJobs": 1,
  "queuedJobs": 3,
  "awaitingConfirmationJobs": 0,
  "completedJobs": 35,
  "failedJobs": 2,
  "interruptedJobs": 0,
  "cancelledJobs": 1,
  "translatedLines": 18420,
  "cacheHits": 4120,
  "cacheMisses": 14300,
  "cacheHitRate": 22.4,
  "memoryEntries": 16890,
  "totalCostUsd": 0.4812,
  "costIncomplete": false
}
```

| Field                      | Type      | Description                                                                      |
| -------------------------- | --------- | -------------------------------------------------------------------------------- |
| `totalJobs`                | `number`  | Total number of jobs stored in SQLite, archived included.                                        |
| `activeJobs`               | `number`  | Jobs currently `running`.                                                        |
| `queuedJobs`               | `number`  | Jobs waiting in `queued`.                                                        |
| `awaitingConfirmationJobs` | `number`  | Jobs paused in `awaiting-confirmation`.                                          |
| `completedJobs`            | `number`  | Jobs in `completed` or `completed-with-warnings`.                                |
| `failedJobs`               | `number`  | Jobs in `failed`.                                                                |
| `interruptedJobs`          | `number`  | Jobs in `interrupted`.                                                           |
| `cancelledJobs`            | `number`  | Jobs in `cancelled`.                                                             |
| `translatedLines`          | `number`  | Total translated subtitle lines (plus live progress of active translation jobs). |
| `cacheHits`                | `number`  | Translation cache hits (jobs that skipped the cache are not counted).            |
| `cacheMisses`              | `number`  | Translation cache misses (jobs that skipped the cache are not counted).          |
| `cacheHitRate`             | `number`  | Cache hit percentage `0..100` (rounded to 1 decimal place; `0` when no lookups). |
| `memoryEntries`            | `number`  | Current number of cached translated lines.                                  |
| `totalCostUsd`             | `number`  | Accumulated USD cost across all jobs (including line retries and active jobs).   |
| `costIncomplete`           | `boolean` | `true` if any job had dynamic/missing OpenRouter pricing.                        |

---

### `GET /api/v1/jobs`

Paginated list of recent jobs (ordered newest first), with flat status and progress fields.

**Query parameters**

| Parameter | Type     | Default | Constraints                                                                                                                                  |
| --------- | -------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `limit`   | `number` | `20`    | Integer `1..100`.                                                                                                                            |
| `offset`  | `number` | `0`     | Integer `>= 0`.                                                                                                                              |
| `status`  | `string` | –       | Optional filter: `queued`, `running`, `awaiting-confirmation`, `completed`, `completed-with-warnings`, `failed`, `cancelled`, `interrupted`. |

Invalid query parameters return `400 INVALID_INPUT`.

**Response (`200 OK`)**

```json
{
  "total": 1,
  "limit": 20,
  "offset": 0,
  "hasMore": false,
  "items": [
    {
      "id": "b7c0c1b4-3c93-4e2f-94c8-2f89f8d8c112",
      "kind": "pipeline",
      "status": "running",
      "step": "translate",
      "source": "Show.S01E01.mkv",
      "progressPercent": 42.5,
      "linesDone": 170,
      "linesTotal": 400,
      "cacheHits": 48,
      "costUsd": 0.0041,
      "model": "deepseek/deepseek-chat",
      "targetLang": "pt-BR",
      "mediaTitle": "Example Show",
      "errorCode": null,
      "createdAt": "2026-12-02T18:00:00.000Z",
      "updatedAt": "2026-12-02T18:01:12.000Z",
      "startedAt": "2026-12-02T18:00:02.000Z",
      "finishedAt": null
    }
  ]
}
```

---

## Homepage (`customapi`) Widget Example

Add a service entry to Homepage's `services.yaml` pointing to `GET /api/v1/stats` with the read-only key generated in **Settings → Keys**:

```yaml
- BakaSub:
    icon: mdi-subtitles-outline
    href: http://bakasub:6565
    description: AI subtitle extraction, translation and muxing
    widget:
      type: customapi
      url: http://bakasub:6565/api/v1/stats
      method: GET
      refreshInterval: 10000
      headers:
        x-api-key: bsk_your_readonly_dashboard_key
      mappings:
        - field: queuedJobs
          label: Queue
          format: number
        - field: activeJobs
          label: Active
          format: number
        - field: failedJobs
          label: Failed
          format: number
        - field: totalCostUsd
          label: Cost
          format: float
          prefix: '$'
```

> Homepage's compact layout shows up to 4 fields. Swap any of them for another field of `/stats`, such as `cacheHitRate` (`format: percent`), or use `display: list` if your Homepage version supports more rows.
