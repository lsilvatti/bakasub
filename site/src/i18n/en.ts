/**
 * English strings, the reference dictionary. Other locales (`pt.ts`) must provide the same keys:
 * `Dictionary` is derived from this object so a missing key is a type error.
 */
export const en = {
  'meta.title': 'BakaSub: AI subtitle translator for MKV and MP4',
  'meta.description':
    'Extract, translate with AI and mux the subtitles of your .mkv and .mp4 videos, from a desktop app, on your own machine.',
  'nav.home': 'BakaSub home',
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
  'screenshots.cost.alt': 'Cost review with the line and token counts and the estimated cost.',
  'screenshots.queue.caption': 'Job queue',
  'screenshots.queue.alt': 'The job queue with translations running, waiting and finished.',
  'screenshots.tmdb.caption': 'TMDB context',
  'screenshots.tmdb.alt':
    'Media context fetched from TMDB, with the backdrop and synopsis of the episode.',
  'screenshots.presets.caption': 'Presets & glossary',
  'screenshots.presets.alt': 'A translation preset with its glossary rules.',
  'footer.license': 'Free and open source software, licensed under',
  'footer.docs': 'Documentation',
  'footer.releases': 'All releases',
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
  'privacy.guideLink': 'Read the full privacy notes in the user guide'
} as const

export type Dictionary = { [K in keyof typeof en]: string }
export type TranslationKey = keyof Dictionary
