<h1 align="center">
  <img src="./docs/bakasub-logo-en.svg" alt="BakaSub" width="560" />
</h1>

🇬🇧 **English** · 🇧🇷 [Português](./README-pt.md)

**Extract, translate with AI and mux the subtitles of your `.mkv` and `.mp4` videos**, from a desktop app or self-hosted Docker container, on your own hardware.

Windows x64, Linux x64 and Docker (`linux/amd64`) · [GPL-3.0](./LICENSE) · [Website](https://bakasub.silvatti.com.br/)

<p align="center">
  <a href="https://buymeacoffee.com/leosilvatto"><img src="https://img.shields.io/badge/Buy%20me%20a%20coffee-ffdd00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black" alt="Buy me a coffee" /></a>
</p>

## What it does

- **Translates** `.srt`, `.ass`, `.ssa` and `.vtt` with any model from [OpenRouter](https://openrouter.ai). Only the text goes to the model: timestamps, styles and tags come back exactly where they were.
- **Handles the whole video workflow**: extract a subtitle track, translate it, and mux it into the video (or just save the subtitle file). Use each step on its own or run them all in one go. MP4 works as a source; the video written is always MKV, and [some subtitle formatting is lost](./docs/user-guide.md#mp4-videos).
- **Cleans SRT and WebVTT before translating** (optional): removes hearing-impaired text, style tags and emoji, so they stay out of the result.
- **Shows the cost before you pay**: a token count and a price estimate from live OpenRouter pricing, plus a list of what will _not_ be translated.
- **Remembers what it translated**: a local cache makes reprocessing a file nearly free.
- **Works when the video has no subtitle**: bring your own subtitle file or search [OpenSubtitles](https://www.opensubtitles.com/) from the app, then translate it like any other.
- **Knows what you are watching**: it reads the file name and can pull the synopsis and episode details from TMDB to improve the translation.
- **Keeps your terms consistent** with presets (Movie, Series, Anime, Documentary, or your own) and a glossary for names, honorifics and jargon.
- **Works in bulk**: translate, extract or mux a whole folder or season at once.
- **Updates Jellyfin and Bazarr** (Docker / server mode, optional): notifies Jellyfin to rescan written subtitles and MKVs and asks Bazarr to run a disk scan on the affected series or movie after each job (without ever searching or downloading subtitles), with path mapping for Docker or remote libraries.
- **Browses your Sonarr and Radarr libraries** (Docker / server mode, optional): adds **Series** and **Movies** under **Library** with target-language subtitle coverage, filtering for titles missing subtitles, one-click translation from episodes, movies, or existing tracks, and automatic post-job rescans.
- English and Brazilian Portuguese interface. No account, no telemetry; your key and your videos stay on your computer.

## Install

Download the latest version from the [download page](https://github.com/lsilvatti/bakasub/releases):

| System  | File / Image                                                                               | Notes                                                                                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows | `bakasub-<v>-setup.exe`                                                                    | Windows may show a SmartScreen warning because the installer is not code-signed. Choose "More info" → "Run anyway".                                                                                                                |
| Linux   | `bakasub-<v>.AppImage`                                                                     | `chmod +x bakasub-<v>.AppImage`, then run it. Automatic updates only work with the AppImage.                                                                                                                                       |
| Docker  | [`ghcr.io/lsilvatti/bakasub`](https://github.com/lsilvatti/bakasub/pkgs/container/bakasub) | `linux/amd64` headless server with the web UI and read-only dashboard API. See the [Docker guide](https://bakasub.silvatti.com.br/docker/), [`docs/docker.md`](./docs/docker.md) and [`docker-compose.yml`](./docker-compose.yml). |

You can check a download against `SHA256SUMS.txt` from the same release.

### Docker & server mode

BakaSub also runs headless via [`src/server/`](./src/server/) (Fastify HTTP + SSE serving the same React UI without Electron) and ships as a `linux/amd64` image with `ffmpeg` and `mkvtoolnix` pre-installed (it never downloads them):

- **Volumes:** mount `/data` on **local disk** (never NFS/SMB, because SQLite WAL requires POSIX locking), `/config` as a separate volume, and your media folders (e.g. `/media`), writable, since outputs are saved next to each video: every folder you mount appears in the web UI under the same path.
- **No required environment:** on first boot the server generates the vault master key in `/config/master_key` (back it up). On first access the web UI asks for the one-time setup code printed in the container log (`docker logs bakasub`) and how to sign in: a user name and password (optionally not asked on the local network) or no sign-in. The choice lives in `/config/auth.json` and can be changed in **Settings → Keys**.
- **Hardened by default:** the example compose publishes the port on `127.0.0.1` only (use a reverse proxy with HTTPS for remote access, and set `BAKASUB_TRUST_PROXY`) and runs read-only, without capabilities and with `no-new-privileges`.
- **Auth & dashboard API:** web UI routes use an `HttpOnly` session cookie (`bakasub_session`), while `/api/v1/{health,stats,jobs}` accepts a read-only `bsk_…` key generated in **Settings → Keys** (for integrations such as [Homepage](https://gethomepage.dev) `customapi`). See [`docs/docker.md`](./docs/docker.md), [`docs/server.md`](./docs/server.md) and [`docs/api.md`](./docs/api.md).
- **From source:** `npm run build:web && npm run build:server`, then `npm run start:server -- --root ./local` (`./local/{data,config,media,output}`).

## Getting started

You need an **OpenRouter API key**: create one at [openrouter.ai/keys](https://openrouter.ai/keys). Some models are free (with a daily limit); others are paid per use.

1. Open BakaSub. The first-run guide asks for your OpenRouter key, then confirms a default model and language it picked for you.
2. BakaSub uses the **mkvtoolnix** on your system (103.0 or later). Without it, let the app download it when asked. mkvtoolnix is what reads videos and writes `.mkv`. Extracting subtitles from MP4 also takes **ffmpeg**, offered the same way. Subtitle files alone need neither.
3. Optionally add a free [TMDB](https://www.themoviedb.org/settings/api) key so the AI gets the synopsis as context.
4. Go to **Translate**, drop a video or a subtitle file, pick a preset, review the cost and confirm.

Progress, cost and results are in the **Queue**. A full walkthrough is in the [user guide](./docs/user-guide.md).

## Recommended models

Any OpenRouter model works. The app recommends three, tested in BakaSub from English to Brazilian Portuguese on the same 24-minute anime episode (466 lines sent to the AI, December 2026 prices):

| Model                 | Cost    | Time | Gender agreement |
| --------------------- | ------- | ---- | ---------------- |
| DeepSeek V4.1 Flash   | $0.0031 | 26 s | 20/20            |
| GPT-5.6 Luna          | $0.0126 | 18 s | 20/20            |
| Gemini 3.1 Flash Lite | $0.0188 | 14 s | 19/20            |

None of them left a line in English or put a line out of place. Nine other models were left out; the [user guide](./docs/user-guide.md#recommended-models) explains the test and why.

## Good to know

- **Cost and privacy.** You pay OpenRouter directly for what you translate. The subtitle text, your notes and the glossary are sent to OpenRouter. If you add a TMDB key, TMDB receives the title from the file name, or the one you type, and, for series, the season and episode. If you add an OpenSubtitles key and search there, it receives the title, season and episode, a partial hash of the video file (its size and its first and last 64 KiB) and, if you signed in, your credentials. The video is never uploaded. If you enable Jellyfin, Bazarr, Sonarr, or Radarr, BakaSub only talks to the servers you configured from its backend (API keys stay encrypted and never reach the browser; Sonarr/Radarr artwork is proxied and cached locally), sending only library queries, path updates, or single-item disk-scan/rescan requests (never triggering subtitle downloads in Bazarr). BakaSub also contacts GitHub to check for app updates and to read the download list for mkvtoolnix and ffmpeg, which are downloaded from their publishers' sites only if you confirm. Apart from that, nothing is sent without an action of yours, and nothing goes to the author. Details in the [user guide](./docs/user-guide.md#privacy-what-leaves-your-computer).
- **Your data** stays in your user data folder. Updating or uninstalling the app does not delete it. Development versions (`npm run dev`) use a separate folder, so they never touch the installed app's data:

  |         | Installed           | Development             |
  | ------- | ------------------- | ----------------------- |
  | Linux   | `~/.config/bakasub` | `~/.config/bakasub-dev` |
  | Windows | `%APPDATA%\bakasub` | `%APPDATA%\bakasub-dev` |

  Database, logs, downloaded tools and cache are all inside it. `BAKASUB_USER_DATA=<dir>` overrides the folder (tests, scripts). Details in [Development](./docs/development.md#dev-data-folder).

- **Not supported**: image-based subtitles (PGS, VobSub, DVB) and macOS.
- **Known limitations**: no overview screen for a batch after you leave its page (its jobs show one by one in the Queue); no manual encoding override, so a badly detected file should be re-saved as UTF-8.

## Documentation

- **Using the app**: [User guide](./docs/user-guide.md) · [Reporting a problem](./docs/reporting-issues.md)
- **Contributing**: [CONTRIBUTING.md](./CONTRIBUTING.md) · [Development](./docs/development.md) · [Architecture](./docs/architecture.md)
- **Internals** (English): [IPC](./docs/ipc.md) · [Docker](./docs/docker.md) · [Headless server](./docs/server.md) · [Read-only API](./docs/api.md) · [Sidecars](./docs/sidecars.md) · [Database](./docs/database.md) · [Subtitle parsing](./docs/parsing.md) · [Translation cache](./docs/job-memory.md) · [LLM translation](./docs/llm.md) · [Jobs](./docs/jobs.md) · [Preflight](./docs/preflight.md) · [Rate limits](./docs/rate-limits.md) · [Presets](./docs/presets.md) · [Media context](./docs/media-context.md) · [External subtitles](./docs/subtitle-sources.md) · [Integrations](./docs/integrations.md) · [Logging](./docs/logging.md) · [Renderer](./docs/renderer.md) · [Brand tokens](./docs/brand-tokens.md) · [UI and writing guidelines](./docs/ui-guidelines.md) · [Website](./docs/site.md) · [Build and release](./docs/release.md)

## Support and contributing

Found a bug or have an idea? [Open an issue](https://github.com/lsilvatti/bakasub/issues/new/choose); the [guide](./docs/reporting-issues.md) says what to include. Pull requests are welcome after a conversation in an issue: see [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

BakaSub is free software under the [GNU GPL v3](./LICENSE). ffmpeg and mkvtoolnix are separate programs, installed or downloaded by you and run as external processes; they keep their own licenses. Movie and series data comes from TMDB (attribution is shown in the app); this product uses the TMDB API but is not endorsed or certified by TMDB.
