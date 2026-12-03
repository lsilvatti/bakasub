/**
 * English strings, the reference dictionary. Other locales (`pt.ts`) must provide the same keys:
 * `Dictionary` is derived from this object so a missing key is a type error.
 */
export const en = {
  'meta.title': 'BakaSub: AI subtitle translator for MKV and MP4',
  'meta.description':
    'Extract, translate with AI and mux the subtitles of your .mkv and .mp4 videos, from a desktop app, on your own machine.',
  'nav.home': 'BakaSub home',
  'nav.download': 'Download',
  'nav.docker': 'Docker',
  'nav.dockerLabel': 'Docker version',
  'nav.docs': 'Docs',
  'nav.docsLabel': 'Docs',
  'nav.github': 'GitHub',
  'nav.githubLabel': 'BakaSub on GitHub',
  'nav.primary': 'Main',
  'nav.language': 'Language',
  'hero.titleStrong': 'Extract, translate with AI and mux',
  'hero.titleRest': 'the subtitles of your .mkv and .mp4 videos.',
  'hero.lead':
    'A desktop app that runs on your own machine with your OpenRouter key. The video is never uploaded, but the subtitle text goes to OpenRouter.',
  'download.windows': 'Download for Windows (.exe)',
  'download.linux': 'Download for Linux (.AppImage)',
  'download.others': 'Other versions',
  'download.mobile':
    'BakaSub is a desktop app for Windows and Linux. Open this page on your computer to download it.',
  'download.version': 'Version {version}',
  'downloadPage.meta.title': 'Download BakaSub for Windows and Linux',
  'downloadPage.meta.description':
    'Installers, portable packages and earlier versions of the BakaSub desktop app for Windows and Linux.',
  'downloadPage.title': 'Download BakaSub',
  'downloadPage.lead':
    'Desktop app for Windows and Linux (x64). In-app updates work with the Windows installer and the AppImage.',
  // Placeholders: {version}, {date}.
  'downloadPage.released': 'Version {version}, released {date}',
  'downloadPage.col.system': 'System',
  'downloadPage.col.package': 'Package',
  'downloadPage.col.file': 'File and SHA-256',
  'downloadPage.col.size': 'Size',
  'downloadPage.col.action': 'Download',
  'downloadPage.kind.windowsSetup': 'Installer',
  'downloadPage.kind.linuxAppImage': 'AppImage',
  'downloadPage.kind.windowsZip': 'Portable (.zip)',
  'downloadPage.kind.linuxTarGz': 'Portable (.tar.gz)',
  'downloadPage.button': 'Download',
  // Placeholder: {file}.
  'downloadPage.buttonLabel': 'Download {file}',
  'downloadPage.checksums': 'SHA-256 of every file (SHA256SUMS.txt)',
  'downloadPage.earlierTitle': 'Earlier versions',
  'downloadPage.col.version': 'Version',
  'downloadPage.col.date': 'Date',
  'downloadPage.dockerQuestion': 'Running it on a home server or NAS?',
  'downloadPage.dockerLink': 'Use the Docker version',
  'downloadPage.unavailable': 'The download list could not be loaded when this page was built.',
  'downloadPage.unavailableLink': 'See the files on GitHub',
  'hero.source': 'View source',
  'hero.platforms': 'Windows x64 · Linux x64 · Free and open source',
  'screenshots.title': 'A look inside',
  'screenshots.lead': 'From the first file to the final mux, every step stays in front of you.',
  'carousel.label': 'BakaSub screenshots',
  'carousel.controls': 'Choose a screenshot',
  'carousel.prev': 'Previous screenshot',
  'carousel.next': 'Next screenshot',
  // Placeholders: {index}, {total}.
  'carousel.slide': '{index} of {total}',
  'carousel.goTo': 'Show screenshot {index}',
  'carousel.zoomHint': 'Click a screenshot to see it at full size.',
  'carousel.zoomLabel': 'Screenshot at full size',
  'carousel.close': 'Close',
  'carousel.placeholder': 'Screenshot coming soon.',
  'screenshots.wizard.caption': 'Translation wizard',
  'screenshots.wizard.alt': 'The translation wizard picking a subtitle track from an .mkv file.',
  'screenshots.cost.caption': 'Cost estimate',
  'screenshots.cost.alt':
    'Cost review with the estimated cost and how many lines go to the AI or come from the cache.',
  'screenshots.queue.caption': 'Job queue',
  'screenshots.queue.alt': 'The job queue with translations running, waiting and finished.',
  'screenshots.tmdb.caption': 'TMDB context',
  'screenshots.tmdb.alt':
    'Media context fetched from TMDB, with the backdrop and synopsis of the episode.',
  'screenshots.presets.caption': 'Presets & glossary',
  'screenshots.presets.alt': 'A translation preset with its glossary rules.',
  'footer.license': 'Free and open source software, licensed under',
  'footer.docker': 'Docker',
  'footer.docs': 'Documentation',
  'footer.releases': 'All versions',
  'footer.coffee': 'Buy me a coffee',
  'footer.source': 'Source code',
  'features.title': 'Built around the subtitle file, not just the text',
  'features.lead':
    'Translates .srt, .ass, .ssa and .vtt with any model from OpenRouter, and handles the video around them.',
  'features.cost.sample': '$0.042 · 18,240 tokens',
  'features.cost.title': 'Shows the cost before you pay',
  'features.cost.body':
    'A token count and a price estimate from live OpenRouter pricing, plus a list of what will not be translated.',
  'features.memory.sample': '312 of 412 lines cached',
  'features.memory.title': 'Remembers what it translated',
  'features.memory.body':
    'Translated lines are kept in a local cache. Reprocessing a file, or another one with the same lines, is nearly free.',
  'features.opensubtitles.sample': 'Starlight.Courier.S01E07.srt',
  'features.opensubtitles.title': 'Works when the video has no subtitle',
  'features.opensubtitles.body':
    'Bring your own subtitle file or search OpenSubtitles from the app, then translate it like any other.',
  'features.tmdb.sample': 'S01E07 · Starlight Courier',
  'features.tmdb.title': 'Knows what you are watching',
  'features.tmdb.body':
    'It reads the file name and can pull the synopsis and episode details from TMDB to improve the translation.',
  'features.presets.sample': 'senpai → senpai',
  'features.presets.title': 'Keeps your terms consistent',
  'features.presets.body':
    'Presets for Movie, Series, Anime, Documentary or your own, and a glossary for names, honorifics and jargon.',
  'features.batch.sample': 'Season 1 · 12 files',
  'features.batch.title': 'Works in bulk',
  'features.batch.body': 'Translate, extract or mux a whole folder or season at once.',
  'features.tags.sample': '{\\an8}Wait for me!',
  'features.tags.title': 'Leaves the formatting alone',
  'features.tags.body':
    'Only the text goes to the model: timestamps, styles and tags come back exactly where they were.',
  'features.clean.sample': '[DOOR SLAMS] Run! → Run!',
  'features.clean.title': 'Cleans SRT and WebVTT before translating',
  'features.clean.body':
    'Optional: removes hearing-impaired text, style tags and emoji, so they stay out of the result.',
  'pipeline.title': 'Three steps, one job',
  'pipeline.lead':
    'Use each step on its own or run them all in one go. A subtitle file alone goes straight to translation.',
  'pipeline.extract.title': 'Extract',
  'pipeline.extract.body':
    'Pick a text subtitle track from an .mkv or .mp4 video and save it. MP4 subtitles lose some formatting.',
  'pipeline.translate.title': 'Translate',
  'pipeline.translate.body':
    'The lines go to the OpenRouter model you chose, with neighboring lines as context. Lines already in the cache are not sent again.',
  'pipeline.remux.title': 'Mux',
  'pipeline.remux.body':
    'Embed the translated track in a new MKV, keeping the other tracks and the attached fonts. Or just save the subtitle file.',
  'pipeline.stepLabel': 'Step',
  'privacy.title': 'Your machine, your key, your files',
  'privacy.lead':
    'BakaSub is a desktop app, not a service. There is nothing to sign up for and nothing reports back to the author.',
  'privacy.account.title': 'No account',
  'privacy.account.body':
    'Install it and bring your own OpenRouter key. You pay OpenRouter directly for what you translate.',
  'privacy.telemetry.title': 'No telemetry',
  'privacy.telemetry.body':
    'Logs stay on your machine. The exported log file hides your API key and replaces your home folder with ~.',
  'privacy.local.title': 'Key and data stay local',
  'privacy.local.body':
    'Your key is stored encrypted with the OS keyring when there is one. Settings, cache and logs live in your user data folder.',
  'privacy.sentTitle': 'What does leave your computer',
  'privacy.sent.openrouter':
    'OpenRouter receives the subtitle text to translate, with neighboring lines as context. It also receives your notes, the preset instructions and glossary, and the TMDB synopsis if you include it. Timestamps and tags are not sent.',
  'privacy.sent.tmdb':
    'TMDB is contacted only if you add a TMDB key. It receives the title parsed from the file name, or the one you type, and, for series, the season and episode.',
  'privacy.sent.opensubtitles':
    'OpenSubtitles is contacted only if you add its key and open its search. It receives the title, season and episode parsed from the file name, plus a fingerprint of the video (its size and a checksum of its first and last 64 KiB). If you signed in, it also receives your account credentials.',
  'privacy.sent.github':
    "GitHub is contacted to check for app updates and to read the download list for mkvtoolnix and ffmpeg. The tools come from their publishers' sites and are checked against the SHA-256 in that list.",
  'privacy.guideLink': 'Read the full privacy notes in the user guide',
  'otherVersions.title': 'Other versions and Docker',
  'otherVersions.lead':
    'Run BakaSub on a home server or NAS in a Docker container, or pick another desktop package.',
  'otherVersions.dockerTitle': 'Docker server (linux/amd64)',
  'otherVersions.dockerBody':
    'Runs the same web interface and translation engine without Electron. Video tools (ffmpeg and mkvtoolnix) come pre-installed, and a read-only API feeds dashboards like Homepage.',
  'otherVersions.dockerCta': 'Docker & Homepage guide',
  'otherVersions.ghcrCta': 'View image on GHCR',
  'otherVersions.releasesCta': 'All desktop versions',
  'otherVersions.docsLink': 'Docker docs',
  'otherVersions.apiLink': 'Read-only API docs',
  'code.copy': 'Copy',
  'code.copied': 'Copied',
  'code.copyLabel': 'Copy {label}',
  'docker.meta.title': 'BakaSub for Docker: self-hosted subtitle translation',
  'docker.meta.description':
    'Run BakaSub in Docker (linux/amd64) with the web UI, local volume mounts, and a read-only API for Homepage.',
  'docker.title': 'BakaSub for Docker',
  'docker.lead':
    'The headless server runs the same web interface, presets and translation cache as the desktop app, without Electron. Built for NAS boxes, home servers and always-on setups where your media already lives.',
  'docker.ghcrCta': 'View image on GHCR',
  'docker.docsCta': 'Docker documentation',
  'docker.apiDocsCta': 'API documentation',
  'docker.audienceTitle': 'Who it is for',
  'docker.audienceBody':
    'Use Docker when your videos sit on a server or NAS and you want to open BakaSub from any browser on your network. Single-tenant: one admin token guards the web interface, and files are picked from mounted folders (no browser upload).',
  'docker.specsTitle': 'Requirements',
  'docker.specs.arch.label': 'Architecture',
  'docker.specs.arch.value': 'linux/amd64 only (no arm64 image).',
  'docker.specs.tools.label': 'Video tools',
  'docker.specs.tools.value': 'ffmpeg and mkvtoolnix are pre-installed in the image.',
  'docker.specs.port.label': 'Port & TLS',
  'docker.specs.port.value':
    'Listens on HTTP port 8080. Put Caddy, Nginx or Traefik in front for HTTPS.',
  'docker.specs.user.label': 'Container user',
  'docker.specs.user.value': 'Runs as non-root UID/GID 1000:1000.',
  'docker.volumesTitle': 'Volumes',
  'docker.volumesLead':
    'Keep /data on a local disk. Only /media and /output should point to network shares.',
  'docker.volumes.colPath': 'Container path',
  'docker.volumes.colPurpose': 'Purpose',
  'docker.volumes.colNotes': 'Notes',
  'docker.volumes.data.purpose': 'SQLite database (bakasub.db), logs and translation cache',
  'docker.volumes.data.notes': 'Local disk only (ext4, xfs, btrfs). Never put /data on NFS or SMB.',
  'docker.volumes.config.purpose': 'Vault master key (master_key), generated on first boot',
  'docker.volumes.config.notes':
    'Use a named volume or folder, kept apart from /data, and back it up.',
  'docker.volumes.media.purpose': 'Source videos and subtitles',
  'docker.volumes.media.notes':
    'Mount :ro if all outputs go to /output. NFS/SMB on the host is fine.',
  'docker.volumes.output.purpose': 'Translated subtitle files and muxed MKVs',
  'docker.volumes.output.notes': 'Must be writable by UID/GID 1000.',
  'docker.installTitle': 'Install and run',
  'docker.installLead': 'Docker Compose is recommended. No environment variable is required.',
  'docker.composeStep1': '1. Save docker-compose.yml with your media and output folders.',
  'docker.composeStep1Label': 'docker-compose.yml',
  'docker.composeStep2':
    '2. Start the container, read the access token from the log and open http://localhost:8080. Later the token is in Settings → Keys.',
  'docker.composeStep2Label': 'Start and read the access token',
  'docker.composeStep3':
    '3. Back up the master key from /config. Without it, the saved API keys are lost.',
  'docker.composeStep3Label': 'Back up the master key',
  'docker.runTitle': 'Or run with docker run',
  'docker.runLabel': 'docker run',
  'docker.proxyNote':
    'The port only answers on this machine. For other devices, use a reverse proxy with HTTPS: forward Host and X-Forwarded-Proto: https, disable buffering on /api/events and set BAKASUB_TRUST_PROXY.',
  'docker.envTitle': 'Optional environment variables',
  'docker.env.colName': 'Variable',
  'docker.env.colDefault': 'Default',
  'docker.env.colDesc': 'What it controls',
  'docker.env.adminToken':
    'Fixed access token for the web login, at least 64 characters. If unset, one is generated on first boot.',
  'docker.env.masterKey': 'Master key to use instead of the one generated in /config.',
  'docker.env.mediaDirs': 'Comma-separated folders visible in the file browser.',
  'docker.env.trustProxy':
    'IPs or networks of your reverse proxy, comma-separated. Keeps the login attempt limit per visitor.',
  'docker.tokenTitle': 'Choose your own access token',
  'docker.tokenLead':
    'Generate it in the terminal, save it in .env next to docker-compose.yml and uncomment BAKASUB_ADMIN_TOKEN. A fixed token cannot be changed in Settings → Keys.',
  'docker.tokenLabel': 'Generate the token',
  'docker.apiTitle': 'Homepage widget & read-only API',
  'docker.apiLead':
    'Connect dashboards like Homepage using a read-only API key generated in Settings → Keys. The key never exposes file paths, subtitle lines, prompts or saved keys, and cannot start or cancel jobs.',
  'docker.apiStepsTitle': 'Set up in Homepage',
  'docker.apiStep1':
    '1. Sign in to BakaSub, open Settings → Keys, and generate a read-only API key (bsk_…).',
  'docker.apiStep2': '2. Add the customapi block below to your Homepage services.yaml.',
  'docker.apiStep3':
    '3. Compact Homepage cards display up to 4 fields; pick the 4 metrics you prefer.',
  'docker.apiYamlLabel': 'Homepage services.yaml (customapi)',
  'docker.apiEndpointsTitle': 'Available endpoints',
  'docker.api.endpoints.health': 'Server and database status without sensitive details.',
  'docker.api.endpoints.stats': 'Queue counts, cache hit rate, cached lines and total USD cost.',
  'docker.api.endpoints.jobs': 'Paginated recent jobs with status, progress and cost.',
  'docker.apiMoreLink': 'See full API specification and payload examples',
  'docker.moreDocsLink': 'See backup, updates and reverse proxy guide'
} as const

export type Dictionary = { [K in keyof typeof en]: string }
export type TranslationKey = keyof Dictionary
