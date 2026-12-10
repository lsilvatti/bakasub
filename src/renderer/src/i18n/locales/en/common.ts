export const common = {
  appName: 'BakaSub',
  nav: {
    library: 'Library',
    work: 'Work',
    manage: 'Manage',
    menu: 'Navigation',
    openMenu: 'Open menu',
    translate: 'Translate',
    series: 'Series',
    movies: 'Movies',
    extract: 'Extract',
    mux: 'Mux',
    queue: 'Queue',
    presets: 'Presets',
    models: 'Models',
    settings: 'Settings',
    needsYou_one: '{{count, number}} needs you',
    needsYou_other: '{{count, number}} need you'
  },
  status: {
    reconnecting: 'Reconnecting to the server…',
    running_one: '{{count, number}} running',
    running_other: '{{count, number}} running',
    awaiting_one: '{{count, number}} needs confirmation',
    awaiting_other: '{{count, number}} need confirmation',
    tools: { missing: 'Video tools missing', versions: 'Video tools' },
    apiKey: { missing: 'No API key' },
    tmdb: { missing: 'TMDB off' },
    version: 'v{{version}}',
    update: 'update available',
    cooldown: 'Rate limited · {{seconds}} s',
    sessionCost: 'US$ {{value}} this session'
  },
  pages: {
    translate: { title: 'Translate a file' },
    series: { title: 'Series' },
    movies: { title: 'Movies' },
    extract: { title: 'Extract subtitles' },
    mux: { title: 'Add subtitles to a video' },
    queue: { title: 'Queue' },
    presets: { title: 'Presets' },
    models: { title: 'Models' },
    logs: { title: 'Logs' },
    settings: { title: 'Settings' },
    notBuilt: 'This screen is not built yet.'
  },
  actions: {
    cancel: 'Cancel',
    close: 'Close',
    save: 'Save',
    retry: 'Retry',
    reload: 'Reload BakaSub',
    back: 'Back'
  },
  boundary: {
    title: 'Something went wrong on this screen',
    body: 'The error was saved to the log. Try again or reload BakaSub.'
  },
  guides: {
    'openrouter-key': 'How to get an OpenRouter key',
    'openrouter-limits': 'Limits, waits and retries',
    'tmdb-key': 'How to get a TMDB key',
    'opensubtitles-key': 'How to get an OpenSubtitles API key',
    'choosing-models': 'How to choose a model',
    openExternal: 'Opens in your browser'
  },
  wait: {
    'rate-limit': 'Waiting for the rate limit',
    cooldown: 'Paused after a rate limit',
    backoff: 'Retrying',
    in: '{{label}} · {{seconds}} s'
  },
  keyForm: {
    saved: 'Key saved',
    notSet: 'No key yet',
    replace: 'Replace key',
    remove: 'Remove key',
    save: 'Check and save',
    checking: 'Checking…',
    howTo: 'How to get one',
    noKeyring:
      'Your system has no password vault. The key is saved unprotected in your user account.'
  },
  models: {
    search: 'Search models',
    empty: 'No model matches.',
    offline: 'OpenRouter unreachable. Showing the saved list.',
    loading: 'Loading models from OpenRouter…',
    loadFailed: 'Could not load the model list.',
    favorite: 'Add to favorites',
    unfavorite: 'Remove from favorites',
    makeDefault: 'Make default',
    default: 'Default',
    free: 'Free',
    dynamicPrice: 'Variable price',
    perMillion: '${{input}} in · ${{output}} out per 1M tokens',
    perEpisode: '≈ {{cost}} per {{minutes}}-min episode',
    perEpisodeUnder: 'Under {{cost}} per {{minutes}}-min episode',
    recommendedTitle: 'Recommended for subtitles',
    allTitle: 'All models',
    showAll: 'See all models',
    showRecommended: 'Back to recommended',
    filters: 'Filters',
    moderated: 'Moderated',
    moderatedHint: 'The provider filters content, so some lines may stay untranslated.',
    sort: {
      label: 'Sort',
      catalog: 'OpenRouter order',
      'price-asc': 'Cheapest first',
      'price-desc': 'Most expensive first',
      'context-desc': 'Largest context first'
    },
    price: {
      label: 'Price per 1M tokens (input and output)',
      min: 'Minimum price',
      max: 'Maximum price'
    },
    family: 'Provider',
    allFamilies: 'All providers',
    filter: {
      freeOnly: 'Free only',
      jsonOnly: 'Reliable formatting',
      hideModerated: 'Not moderated',
      favoritesOnly: 'Favorites only'
    },
    shown: '{{shown, number}} of {{total, number}}',
    favoritesOnly: 'Favorites only',
    favoritesCount_one: '{{count, number}} favorite',
    favoritesCount_other: '{{count, number}} favorites'
  },
  languages: {
    search: 'Search languages',
    empty: 'No language matches.',
    makeDefault: 'Make default',
    default: 'Default',
    selectedCount_one: '{{count, number}} language',
    selectedCount_other: '{{count, number}} languages'
  },
  welcome: {
    title: 'Setup assistant',
    next: 'Continue',
    finish: 'Start translating',
    steps: {
      key: 'OpenRouter key',
      defaults: 'Defaults',
      tools: 'Video tools'
    },
    key: {
      heading: 'Connect your OpenRouter account',
      body: 'BakaSub translates through OpenRouter. Paste your API key. It is checked and stored encrypted on this computer.',
      label: 'OpenRouter API key'
    },
    defaults: {
      heading: 'Confirm your defaults',
      body: 'BakaSub picked a model and a language for you. You can change both later in Models and Settings → Translation.',
      model: 'Model',
      language: 'Translate into',
      change: 'Change',
      none: 'Not chosen',
      needModel: 'Add a model to favorites to continue.',
      needLanguage: 'Choose a language to continue.'
    },
    tools: {
      heading: 'Video tools',
      body: 'mkvtoolnix reads videos and embeds subtitles in them. Download it here, or install it on your system. ffmpeg is only needed to extract subtitles from MP4. Subtitle files work without them.',
      ready: 'The tools BakaSub needs for videos are ready.',
      source: {
        system: 'From your system',
        downloaded: 'Downloaded by BakaSub'
      },
      install: 'Install tools',
      installing: 'Installing…',
      declined: 'Installation cancelled. You can install the tools later in Settings.',
      offline: 'The tool list could not be updated. Installing may fail while you are offline.',
      ffmpeg: {
        option: 'Include ffmpeg',
        hint: 'Only needed to extract subtitles from MP4 videos.'
      },
      confirm: {
        title: 'Download video tools?',
        body: 'Each file goes through an integrity check before it is installed.',
        tool: 'Tool',
        version: 'Version',
        from: 'From',
        folder: 'Installed in',
        accept: 'Download and install'
      },
      phase: {
        downloading: 'Downloading',
        extracting: 'Unpacking',
        probing: 'Checking',
        done: 'Installed'
      },
      state: {
        ok: 'Installed',
        missing: 'Not installed',
        outdated: 'Update available',
        unsupported: 'Not available for this system',
        optional: 'Optional'
      }
    },
    tmdb: {
      label: 'TMDB key'
    }
  },
  tmdbInvite: {
    heading: 'First translation done',
    body: 'With a free TMDB key, BakaSub recognizes the title and sends its synopsis to the AI, which improves names and tone.',
    add: 'Add TMDB key',
    later: 'Not now'
  },
  videoTools: {
    lost: {
      'not-found': '{{name}} was not found at {{path}}.',
      'not-running': '{{name}} at {{path}} no longer runs.',
      'too-old': '{{name}} at {{path}} is version {{version}}. BakaSub needs {{minimum}} or later.'
    }
  },
  translate: {
    steps: { file: 'File', track: 'Track', preset: 'Preset & context', output: 'Output' },
    stepsLabel: 'Steps',
    fileChanged: 'The file changed. Review the next steps.',
    summary: {
      title: 'Summary',
      file: 'File',
      track: 'Track',
      preset: 'Preset',
      model: 'Model',
      language: 'Into',
      media: 'Media',
      mediaOff: 'Not included',
      output: 'Output',
      empty: 'Choose a file to get started.',
      change: 'Change',
      edit: 'Edit {{step}}',
      count_one: '{{count, number}} choice',
      count_other: '{{count, number}} choices'
    },
    existing: {
      title: 'There is already a subtitle in {{language}}',
      track: 'This video already has a {{language}} track ({{name}}). Translate anyway?',
      file: 'The file name says this subtitle is already in {{language}}. Translate anyway?',
      go: 'Translate anyway',
      inline: 'Already has a {{language}} subtitle'
    },
    next: 'Continue',
    back: 'Back',
    start: 'Estimate cost',
    startNow: 'Translate',
    starting: 'Preparing…',
    another: 'Translate another file',
    file: {
      heading: 'Choose what to translate',
      body: 'A video (.mkv, .mp4) or a subtitle file (.srt, .ass, .ssa, .vtt).',
      drop: 'Drop a file here',
      or: 'or',
      browse: 'Browse files',
      unsupported: 'Unsupported file type. Use .mkv, .mp4, .srt, .ass, .ssa or .vtt.',
      video: 'Video',
      subtitle: 'Subtitle file',
      change: 'Choose another file'
    },
    track: {
      heading: 'Pick the subtitle track',
      loading: 'Reading the tracks…',
      none: 'This video has no translatable subtitle tracks.',
      noneEmpty: 'This video has no subtitle tracks.',
      noneImage:
        'This video only has image subtitles (PGS, VobSub), which cannot be translated. Use an external subtitle file instead.',
      events_one: '{{count, number}} line',
      events_other: '{{count, number}} lines',
      default: 'Default',
      forced: 'Forced',
      sdh: 'Hearing impaired',
      origin: { embedded: 'In the video', folder: 'File in folder' },
      imageBased: 'Image subtitles are not supported',
      noParser: 'Format not supported',
      unknownLang: 'Unknown language'
    },
    external: {
      other: 'Use another subtitle',
      body: 'Translate a subtitle file instead of the video’s tracks.',
      bodyNone: 'Use a subtitle file of your own, or search OpenSubtitles for one.',
      file: 'Choose a subtitle file',
      search: 'Search OpenSubtitles',
      remove: 'Remove this subtitle',
      origin: { file: 'Your file', opensubtitles: 'OpenSubtitles', folder: 'File in folder' }
    },
    preset: {
      heading: 'How to translate',
      suggested: {
        anime: 'Suggested: Japanese animation on TMDB',
        movie: 'Suggested: a movie on TMDB',
        series: 'Suggested: a series on TMDB',
        documentary: 'Suggested: a documentary on TMDB'
      },
      suggestedByName: 'Suggested for this media type',
      useSuggestion: 'Back to the suggestion ({{preset}})',
      noSuggestion: 'No TMDB title. Using the default preset.',
      preset: 'Preset',
      builtin: 'Built-in',
      temperature: 'Fidelity',
      mediaType: 'Media type',
      glossary_one: '{{count, number}} glossary entry',
      glossary_other: '{{count, number}} glossary entries',
      noGlossary: 'No glossary',
      style: 'Style',
      model: 'Model',
      language: 'Translate into',
      notes: 'Notes for the AI (optional)',
      notesCount: '{{used, number}}/{{max, number}}',
      notesTooLong: 'Too long: {{used, number}}/{{max, number}} characters.',
      notesPlaceholder: 'e.g. Mira is an elf mage who speaks formally. Keep honorifics like -san.'
    },
    output: {
      heading: 'Output',
      setDefault: 'Make the translated subtitle the default track',
      keepOriginal: 'Keep the original subtitles in the video',
      includeOriginal: 'Also add the original subtitle to the video',
      mode: {
        label: 'What to save',
        mux: 'Embed in the video',
        muxHint:
          'The translation becomes a track in the video itself. From an MP4, an MKV is saved next to it.',
        subtitle: 'Subtitle file only',
        subtitleHint:
          'A separate file with the video’s name, next to it. Players load it on their own, and the video stays as it is.',
        both: 'Video and subtitle file',
        bothHint: 'Embeds it in the video and also saves the separate file.'
      },
      more: 'More options',
      sum: {
        setDefault: 'translated subtitle is the default',
        keepOriginal: 'keeps the original subtitles',
        dropOriginal: 'deletes the original subtitles',
        includeOriginal: 'adds the original subtitle',
        none: 'None selected'
      },
      previewLabel: 'Files that will be written',
      preview_one: 'Will be saved as',
      preview_other: 'Will be saved as',
      previewExample: 'Example, from the first file',
      dropsOriginal: 'The subtitles already in the video are deleted from the file.'
    }
  },
  cleanup: {
    title: 'Subtitle cleanup',
    intro:
      'Saved as the default. Applied before the cost estimate; the source file is not changed.',
    line: 'Cleanup: {{value}}',
    lineUnsupported: 'Cleanup: not available for ASS and SSA subtitles',
    change: 'Change',
    close: 'Done',
    short: {
      none: 'none',
      hearingImpaired: 'remove hearing-impaired text',
      hearingImpairedLyrics: 'remove hearing-impaired text, keep lyrics',
      removeTags: 'remove style tags',
      removeEmoji: 'remove emoji'
    },
    unsupported: 'Not available for ASS and SSA subtitles, to keep their positioning intact.',
    mixed: 'ASS and SSA files are not changed.',
    hearingImpaired: 'Remove hearing-impaired text',
    hearingImpairedHint:
      'Removes everything in [brackets] and (parentheses), even speech, and labels such as JOHN:',
    keepLyrics: 'Keep song lyrics',
    removeTags: 'Remove style tags',
    removeTagsHint: 'Italics, colors and fonts go. Position tags stay.',
    removeEmoji: 'Remove emoji'
  },
  choose: {
    toMany: 'Select several files',
    toSingle: 'Translate a single file',
    toSingleExtract: 'Extract from a single file',
    toSingleMux: 'Embed in a single video'
  },
  batch: {
    title: 'Translate several files',
    steps: {
      files: 'Files',
      tracks: 'Tracks',
      works: 'Titles',
      preset: 'Preset & context',
      output: 'Output'
    },
    review: {
      noEstimate: 'Estimate not available',
      nothing: 'All cached',
      empty: 'Nothing to send',
      dynamic: 'Variable price',
      quota: "The free model's daily quota may not be enough for every file.",
      pending_one:
        '{{count, number}} file still being prepared. It shows up here, and you can confirm, once its estimate is ready.',
      pending_other:
        '{{count, number}} files still being prepared. They show up here, and you can confirm, once their estimates are ready.'
    },
    files: {
      heading: 'Choose the files',
      body: 'A folder or several files, with videos (.mkv, .mp4) or subtitle files (.srt, .ass, .ssa, .vtt).',
      drop: 'Drop files here, or choose a folder',
      folder: 'Choose a folder',
      files: 'Choose files',
      recursive: 'Include subfolders',
      fromFolder: 'Folder <path>{{path}}</path>',
      fromFolderRecursive: 'Folder <path>{{path}}</path>, with subfolders',
      fromFiles_one: '{{count, number}} file',
      fromFiles_other: '{{count, number}} files',
      reading: 'Reading the files…',
      identifying: 'Recognizing the titles on TMDB…',
      oneWork: '1 title recognized:',
      change: 'Change',
      changeWork: 'Change title or episodes',
      none: 'No video (.mkv, .mp4) or subtitle file was found.',
      truncated: 'More than 2,000 files. Only the first ones are listed.',
      reason: {
        relative: 'invalid path',
        'not-found': 'not found',
        'not-a-file': 'not a file',
        'not-a-directory': 'not a folder',
        extension: 'unsupported file type',
        unreadable: 'no permission to read',
        'not-writable': 'no permission to write',
        'too-large': 'too large',
        unknown: 'could not be read'
      },
      rejected_one: '{{count, number}} file was refused:',
      rejected_other: '{{count, number}} files were refused:',
      both: 'This folder has videos and subtitle files. Translate:',
      videos_one: 'Video ({{count, number}})',
      videos_other: 'Videos ({{count, number}})',
      subtitles_one: 'Subtitle file ({{count, number}})',
      subtitles_other: 'Subtitle files ({{count, number}})'
    },
    status: {
      ready_one: '{{count, number}} ready',
      ready_other: '{{count, number}} ready',
      attention_one: '{{count, number}} needs you',
      attention_other: '{{count, number}} need you',
      out_one: '{{count, number}} left out',
      out_other: '{{count, number}} left out',
      works_one: '{{count, number}} title recognized',
      works_other: '{{count, number}} titles recognized'
    },
    problem: {
      'no-subtitle-track': 'No subtitles',
      'no-supported-track': 'Only image subtitles (PGS, VobSub)',
      'mp4-no-text': 'MP4 without a text subtitle',
      'probe-failed': 'The file could not be read',
      'no-track': 'Pick a track',
      'odd-track': 'Different track from the rest of the title',
      'no-episode': 'Episode not recognized'
    },
    issues: {
      title_one: 'Needs you ({{count, number}})',
      title_other: 'Need you ({{count, number}})',
      leaveOut: 'Leave out',
      include: 'Include',
      out_one: '{{count, number}} left out',
      out_other: '{{count, number}} left out',
      byYou: 'Left out by you',
      previousOutput: 'Looks like an earlier translation (the source is in the batch)',
      noSourceHint:
        'Videos with no text subtitle and no subtitle file next to them are left out. Translate each one on its own to search OpenSubtitles or pick a file.'
    },
    tracks: {
      heading: 'Check the subtitle tracks',
      body: 'Picked from your “Translate from” languages, among the video’s tracks and the subtitle files next to it. Change the track for a whole title or a single file.',
      workTrack: 'Track for the whole title',
      pick: 'Pick a track',
      different_one: '{{count, number}} different',
      different_other: '{{count, number}} different',
      noLanguage: 'No language',
      image: 'image',
      loose: 'Loose subtitle',
      forced: 'forced',
      sdh: 'SDH',
      inVideo: 'In the video',
      nextToVideo: 'Next to the video'
    },
    works: {
      heading: 'Check the titles',
      body: 'Files are grouped by the title recognized in their names; move files or merge titles if a group is wrong.',
      regroup: 'Group automatically again',
      name: 'Name',
      manual: 'Manual',
      tmdb: 'TMDB match',
      series: 'Series',
      movie: 'Movie',
      notFound: 'Not found on TMDB',
      mergeInto: 'Merge with…',
      moveTo: 'Move to…',
      newWork: 'New title',
      season: 'Season',
      episode: 'Episode',
      files_one: '{{count, number}} file',
      files_other: '{{count, number}} files'
    },
    preset: {
      heading: 'How to translate each title',
      body: 'Each title’s preset is suggested from TMDB. Model, language and notes follow the batch defaults, except in customized titles.',
      defaults: 'Batch model, language and notes',
      defaultsHint: 'Used by the titles that are not customized',
      modelLang: 'Model, language and notes',
      useDefaults: 'Use the batch defaults',
      customize: 'Customize this title',
      customized: 'Customized',
      usesDefaults: 'Batch defaults',
      notes: 'Notes for this title (optional)',
      includeMedia: 'Send the title, genres and synopsis (and the episode’s) to the AI',
      withMedia: 'with synopsis',
      withoutMedia: 'without synopsis',
      noMedia: 'No TMDB title, so only the notes go as context. Pick one in Titles.'
    },
    output: {
      heading: 'Output',
      review: 'Review'
    },
    summary: {
      title: 'Summary',
      source: 'Source',
      files: 'Files',
      tracks: 'Tracks',
      tracksValue: 'Per title, from “Translate from”',
      works: 'Titles',
      worksOne_one: '{{name}} · {{count, number}} episode',
      worksOne_other: '{{name}} · {{count, number}} episodes',
      preset: 'Preset',
      customized_one: '{{preset}} · {{count, number}} title customized',
      customized_other: '{{preset}} · {{count, number}} titles customized',
      model: 'Model',
      language: 'Into',
      output: 'Output',
      write: 'Write',
      included_one: '{{count, number}} included',
      included_other: '{{count, number}} included',
      includedOut_one: '{{count, number}} included · {{out, number}} out',
      includedOut_other: '{{count, number}} included · {{out, number}} out',
      none: '—',
      empty: 'Choose a folder or files to get started.'
    },
    start_one: 'Translate {{count, number}} file',
    start_other: 'Translate {{count, number}} files',
    starting: 'Creating…',
    detail: {
      label: 'Batch',
      progress_one: '{{done, number}} of {{count, number}} done',
      progress_other: '{{done, number}} of {{count, number}} done',
      confirmAll: 'Translate all',
      generateAll: 'Create subtitles',
      cancelAll: 'Cancel all',
      retryFailed_one: 'Retry the failed file',
      retryFailed_other: 'Retry the {{count, number}} failed files',
      openQueue: 'Open in the queue',
      another: 'Translate other files',
      files: 'Files',
      phase: {
        review: 'Preparing the files and estimating the cost…',
        awaiting: 'Waiting for you to confirm the cost.',
        run: 'Translating…',
        done: 'Batch done.',
        cancelled: 'Batch cancelled.'
      },
      count: {
        estimating_one: '{{count, number}} being prepared',
        estimating_other: '{{count, number}} being prepared',
        awaiting_one: '{{count, number}} waiting for you',
        awaiting_other: '{{count, number}} waiting for you',
        translating_one: '{{count, number}} translating',
        translating_other: '{{count, number}} translating',
        failed_one: '{{count, number}} failed',
        failed_other: '{{count, number}} failed',
        cancelled_one: '{{count, number}} cancelled',
        cancelled_other: '{{count, number}} cancelled'
      }
    }
  },
  jobs: {
    step: {
      probe: 'Reading the video',
      extract: 'Extracting the subtitle',
      preflight: 'Estimating the cost',
      translate: 'Translating',
      validate: 'Checking the result',
      write: 'Saving the subtitle',
      mux: 'Embedding the subtitle in the video'
    },
    status: {
      queued: 'Waiting in the queue',
      running: 'Running',
      'awaiting-confirmation': 'Waiting for your confirmation',
      completed: 'Done',
      'completed-with-warnings': 'Done, with warnings',
      failed: 'Failed',
      cancelled: 'Cancelled',
      interrupted: 'Interrupted when BakaSub closed'
    },
    lines_one: '{{done, number}} of {{count, number}} line',
    lines_other: '{{done, number}} of {{count, number}} lines',
    cached_one: '{{count, number}} from the cache',
    cached_other: '{{count, number}} from the cache',
    progressLabel: 'Translation progress',
    eta: {
      lessThanMinute: 'under 1 min',
      minutes_one: 'about {{count, number}} min',
      minutes_other: 'about {{count, number}} min',
      hours: 'about {{hours, number}} h {{minutes, number}} min',
      hoursOnly: 'about {{hours, number}} h'
    },
    cost: 'US$ {{value}} so far',
    confirm: 'Translate',
    cancel: 'Cancel job',
    cancelHint: 'Some providers keep generating (and billing) the request already in progress.',
    retry: 'Retry',
    memory: {
      option: 'Ignore the cache',
      off: 'Lines already in the cache are reused at no cost.',
      on: 'Every line goes to the AI again, and the new translations replace the cached ones.',
      skipped: 'Without cache'
    },
    details: 'Details',
    openQueue: 'Open in Queue',
    logs: 'Show logs',
    taskLogs: {
      title: 'Task logs',
      level: 'Level',
      levels: { warn: 'Warnings and errors', all: 'Everything' },
      export: "Export this job's logs",
      emptyWarn: 'No warnings or errors in this job.',
      emptyAll: 'No log lines for this job.',
      discarded: 'The full log of this job was removed to save space.',
      kept: 'Only its warnings and errors were kept.',
      keptTruncated: 'Only its latest warnings and errors were kept.',
      none: 'It had no warnings or errors.'
    },
    reveal: 'Show in folder',
    deleteFromHistory: 'Delete from history',
    removeHint: 'Takes this job off the Queue. It stays in History.',
    revealMissing_one: 'The file is no longer at {{paths}}. It was deleted or moved.',
    revealMissing_other: 'These files are no longer there: {{paths}}. They were deleted or moved.',
    subtitleFile: 'Subtitle saved to',
    outputs: 'Saved to',
    finalCost: 'Cost: US$ {{value}}',
    costIncomplete: 'Cost of interrupted requests could not be fully determined.',
    costCompare: {
      line: 'Cost {{actual}}',
      lineEstimated: 'Cost {{actual}} · estimated {{range}}',
      lineSoFar: 'Cost so far {{actual}}',
      actualPartial: 'at least US$ {{value}}',
      nothingSent: 'Nothing was sent to the AI, so nothing was billed.',
      below: '{{pct}}% below the estimate',
      belowNoPct: 'below the estimate',
      above: '{{pct}}% above the estimate',
      aboveNoPct: 'above the estimate',
      free: 'Free model. Nothing was billed.',
      partial: 'Partial value. Some interrupted requests did not report their cost.',
      approximate: 'Approximate estimate. This model counts tokens differently.'
    },
    retryLines_one: 'Retry this line',
    retryLines_other: 'Retry these {{count, number}} lines',
    lineRetry_one: 'Retry: {{translated, number}} of {{count, number}} line translated',
    lineRetry_other: 'Retry: {{translated, number}} of {{count, number}} lines translated',
    untranslated_one: '{{count, number}} line stayed in the original language',
    untranslated_other: '{{count, number}} lines stayed in the original language',
    noExcerpt: 'Line #{{id}} (text not recorded for this job)',
    warnings: 'Warnings',
    warning: {
      freeQuota_one:
        'Needed ~{{count, number}} free request, with {{remaining, number}} left that day.',
      freeQuota_other:
        'Needed ~{{count, number}} free requests, with {{remaining, number}} left that day.',
      mediaNotSent: 'The TMDB details were not sent to the AI.',
      onlyNotes: 'Only your notes went to the AI, without the TMDB details.',
      autoFixed: 'Problems fixed in the saved file: {{list}}.',
      outputMode:
        '{{model}} did not accept the safer format. Check whether any line was left untranslated.',
      tool: 'mkvtoolnix: {{message}}'
    },
    remove: 'Remove',
    kind: {
      extract: 'Extract',
      translate: 'Translate',
      mux: 'Embed',
      pipeline: 'Video translation'
    },
    batch: 'Batch',
    setup: {
      title: 'Translation setup',
      model: 'Model',
      preset: 'Preset',
      languages: 'Languages',
      autoSource: 'Detected automatically',
      notRecorded: 'Not recorded'
    },
    attempt: 'attempt {{n}}',
    hint: {
      dailyLimit: 'It resets at {{time}} (00:00 UTC). To avoid the wait, pick a paid model.',
      credits: 'Add credits on OpenRouter',
      privacy: 'Open OpenRouter privacy settings',
      sidecar: 'Install tools',
      toolsNotice: 'The notice at the top says what happened.',
      interrupted: 'Retrying resumes from the step that stopped.'
    }
  },
  queue: {
    new: 'New translation',
    clearDone: 'Remove finished',
    clearDoneHint:
      'Takes done and cancelled jobs off the Queue. They stay in History. Failed and interrupted ones stay in the Queue.',
    cleared_one: '{{count, number}} job removed from the Queue. It stays in History.',
    cleared_other: '{{count, number}} jobs removed from the Queue. They stay in History.',
    view: { label: 'Queue or History', queue: 'Queue', history: 'History' },
    filters: { all: 'All', active: 'Active', attention: 'Needs you', done: 'Done' },
    empty: {
      all: 'No jobs yet. Translate a file to see it here.',
      active: 'Nothing is running. Switch the filter or translate a file.',
      attention: 'Nothing needs your attention. Switch the filter to see other jobs.',
      done: 'No jobs done yet. Switch the filter or translate a file.'
    },
    select: 'Select a job to see its details.',
    pill: {
      queued: 'Queued',
      running: 'Running',
      'awaiting-confirmation': 'Confirm',
      completed: 'Done',
      'completed-with-warnings': 'Warnings',
      failed: 'Failed',
      cancelled: 'Cancelled',
      interrupted: 'Interrupted'
    },
    list: 'Jobs',
    detail: 'Job details',
    showAll_one: 'See the file',
    showAll_other: 'See all {{count, number}} files',
    batchAwaiting_one: '{{count, number}} to confirm',
    batchAwaiting_other: '{{count, number}} to confirm',
    viewCost: 'See cost',
    columns: {
      episode: 'Episode',
      status: 'Status',
      lines: 'Lines',
      cost: 'Cost',
      time: 'Time',
      when: 'Date'
    }
  },
  history: {
    list: 'Finished jobs',
    statusLabel: 'Outcome',
    status: {
      all: 'All',
      completed: 'Done',
      'completed-with-warnings': 'With warnings',
      failed: 'Failed',
      cancelled: 'Cancelled'
    },
    search: 'Search History',
    searchPlaceholder: 'File or title',
    loading: 'Loading History…',
    empty: 'History is empty. Jobs that finish appear here.',
    noMatch: 'No job matches. Change the search or the outcome.',
    shown: 'Showing {{shown, number}} of {{total, number}}',
    more: 'Show more',
    deleted: 'Job deleted from History.',
    confirm: {
      title: 'Are you sure you want to delete?',
      one: 'This job is deleted from History:',
      permanent: 'This cannot be undone. Deleted jobs no longer count in the statistics.',
      delete: 'Delete'
    }
  },
  lineCount: {
    list: {
      file: 'Lines in the file',
      removed: 'Removed by cleanup',
      skipped: 'Nothing to translate',
      untranslated: 'Kept as is',
      cached: 'From the cache',
      copies: 'Repeats',
      copiesHint: '(translated once)',
      toAi: 'Sent to the AI',
      changed_one: '{{count, number}} line changed by cleanup',
      changed_other: '{{count, number}} lines changed by cleanup'
    },
    inline: {
      file_one: '{{count, number}} line in the file',
      file_other: '{{count, number}} lines in the file',
      fileUnknown: '— lines in the file',
      removed_one: '{{count, number}} removed by cleanup',
      removed_other: '{{count, number}} removed by cleanup',
      skipped_one: '{{count, number}} nothing to translate',
      skipped_other: '{{count, number}} nothing to translate',
      untranslated_one: '{{count, number}} kept as is',
      untranslated_other: '{{count, number}} kept as is',
      cached_one: '{{count, number}} from the cache',
      cached_other: '{{count, number}} from the cache',
      copies_one: '{{count, number}} repeat',
      copies_other: '{{count, number}} repeats',
      toAi_one: '{{count, number}} sent to the AI',
      toAi_other: '{{count, number}} sent to the AI',
      batchRepeats_one: '{{count, number}} repeated in the batch',
      batchRepeats_other: '{{count, number}} repeated in the batch',
      changed_one: '{{count, number}} line changed by cleanup',
      changed_other: '{{count, number}} lines changed by cleanup'
    }
  },
  preflight: {
    parts_one: '{{count, number}} request',
    parts_other: '{{count, number}} requests',
    tokens: 'Tokens',
    tokensIn: '{{low}}–{{high}} in',
    tokensOut: '{{low}}–{{high}} out',
    cost: 'Estimated cost',
    costRange: 'US$ {{low}} – {{high}}',
    free: 'Free',
    variable: 'Variable price',
    variableHint: 'Only the tokens are estimated.',
    approximate: 'Approximate. This model counts tokens differently.',
    model: 'Model {{model}}, prices from {{date}}',
    zero_one: 'The only line is already translated. Nothing goes to the AI, at no cost.',
    zero_other:
      'All {{count, number}} lines are already translated. Nothing goes to the AI, at no cost.',
    zeroEmpty: 'This file has no lines to translate. No cost.',
    toAi_one: '{{count, number}} line goes to the AI',
    toAi_other: '{{count, number}} lines go to the AI',
    lineRetry_one: 'Only this line goes to the AI. The rest of the file stays as it is.',
    lineRetry_other:
      'Only these {{count, number}} lines go to the AI. The rest of the file stays as it is.',
    recalculating: 'Recalculating the cost…',
    sample: 'A line from your file',
    skipCache: 'Translate again without the cache',
    useCache: 'Use the cache',
    cacheSkipped: 'Cache ignored',
    details: 'Details',
    generate: 'Create subtitle',
    adjust: 'Back to adjust',
    manageModels: 'Manage models',
    autoSource: 'Auto',
    syncRisk:
      'This subtitle was not recognized as made for this file and may be out of sync. BakaSub does not adjust timing.',
    quotaShort_one:
      'Needs ~{{count, number}} free request and {{remaining, number}} are left today. If the limit runs out, what was translated is saved.',
    quotaShort_other:
      'Needs ~{{count, number}} free requests and {{remaining, number}} are left today. If the limit runs out, what was translated is saved.',
    quotaUnknown: 'Free models have a daily limit, and how much is left could not be checked.',
    quotaOk: '{{remaining, number}} of {{limit, number}} free requests left today'
  },
  promptSummary: {
    heading: 'What the AI receives',
    blocks: 'What goes into the instructions',
    glossary_one: 'Glossary ({{count, number}} term)',
    glossary_other: 'Glossary ({{count, number}} terms)',
    noGlossary: 'No glossary',
    style: 'Preset style',
    tmdb: 'TMDB details',
    episode: 'Episode synopsis',
    notes:
      'Sent with every part of the file. Short facts work best: who the characters are, how they speak.',
    noMedia: 'No TMDB details',
    unavailable: 'The TMDB details could not be fetched and will not be sent. {{reason}}',
    tokens: 'Instructions: {{value}} tokens, sent with every request',
    show: 'Show the exact instructions',
    missing: 'This job was created before BakaSub recorded the instructions.'
  },
  termConsistency: {
    heading_one: '{{count, number}} term translated in different ways',
    heading_other: '{{count, number}} terms translated in different ways',
    hint: 'Pick the translation of each term to save it to the glossary. Terms already there are not listed.',
    builtin: '“{{name}}” is built-in and cannot be edited. Save the terms in a preset of your own:',
    newName: 'New preset name',
    newDetails:
      'Media type “{{type}}” and the style instructions of “{{name}}”, plus its glossary.',
    create_one: 'Create preset with {{count, number}} term',
    create_other: 'Create preset with {{count, number}} terms',
    created_one:
      'Preset “{{name}}” created with {{count, number}} term. Choose it in your next jobs.',
    created_other:
      'Preset “{{name}}” created with {{count, number}} terms. Choose it in your next jobs.',
    target: 'Glossary of “{{name}}”',
    noneChosen: 'No translation chosen.',
    add_one: 'Add {{count, number}} term to the glossary',
    add_other: 'Add {{count, number}} terms to the glossary',
    added_one: '{{count, number}} term added to “{{name}}”',
    added_other: '{{count, number}} terms added to “{{name}}”',
    presetGone: 'The preset of this job (“{{name}}”) no longer exists.',
    lines_one: 'in {{count, number}} line',
    lines_other: 'in {{count, number}} lines',
    unmatched_one: '{{count, number}} line used different wording',
    unmatched_other: '{{count, number}} lines used different wording',
    glossaryIgnored: 'Glossary says “{{target}}”',
    kept: 'kept as in the original',
    choose: 'Use “{{target}}” for “{{term}}”',
    skip: 'Do not add to the glossary',
    skipTerm: 'Do not add “{{term}}” to the glossary',
    dismiss: 'Dismiss',
    ignoredHeading_one: 'The AI did not follow the glossary for {{count, number}} term',
    ignoredHeading_other: 'The AI did not follow the glossary for {{count, number}} terms'
  },
  fileCheck: {
    heading: 'File check',
    encHeading: 'Encoding',
    enc: 'Detected as {{name}}',
    bom: 'with UTF-8 signature',
    conf: {
      certain: 'Certain',
      high: 'High confidence',
      medium: 'Medium confidence',
      low: 'Low confidence'
    },
    lowWarn:
      'Uncertain encoding ({{name}}). Accented letters may come out garbled. Save the file as UTF-8 in a text editor and choose it again.',
    medWarn:
      'Encoding ({{name}}) detected with medium confidence. Check the accents in the lines below.',
    eol: {
      lf: 'Unix line endings',
      crlf: 'Windows line endings',
      cr: 'old Mac line endings',
      mixed: 'mixed line endings'
    },
    diagHeading: 'File warnings',
    diagNone: 'No file warnings.',
    diagErrors_one: '{{count, number}} error',
    diagErrors_other: '{{count, number}} errors',
    diagWarnings_one: '{{count, number}} warning',
    diagWarnings_other: '{{count, number}} warnings',
    diagNotes_one: '{{count, number}} note',
    diagNotes_other: '{{count, number}} notes',
    show: 'Show list',
    hide: 'Hide list',
    fixAuto: 'fixed on export',
    fixReport: 'report only',
    col: 'column {{column}}',
    truncated_one: 'Only {{count, number}} item is listed.',
    truncated_other: 'Only the first {{count, number}} are listed.',
    unknown: 'Unrecognized problem ({{code}})',
    loading: 'Checking the file…',
    failed: 'Could not check this file: {{message}}',
    sev: {
      info: 'Note',
      warn: 'Warning',
      error: 'Error'
    },
    code: {
      SRT_INDEX_MISSING: 'Line number missing',
      SRT_INDEX_DUPLICATE: 'Repeated line number',
      SRT_INDEX_GAP: 'Gap in the line numbering',
      SRT_TIME_DOT_SEPARATOR: 'Timestamp uses a dot instead of a comma',
      SRT_TIME_PADDING: 'Timestamp written with fewer digits than the standard',
      SRT_ARROW_SPACING: 'Odd spacing around the “-->” arrow',
      SRT_MISSING_BLANK_LINE: 'No blank row between subtitle lines',
      SRT_EOL_MIXED: 'Mixed line endings',
      SRT_TRAILING_WS: 'Trailing whitespace',
      SRT_END_BEFORE_START: 'A line ends before it starts',
      SRT_OVERLAP: 'A line overlaps the next one',
      SRT_EMPTY_CUE: 'Empty subtitle line',
      SRT_TIMING_EXTRAS: 'Extra settings after the timing',
      SRT_UNPARSEABLE_BLOCK: 'A block could not be read',
      SRT_AMBIGUOUS_INDEX: 'The line number is ambiguous',
      ASS_EOL_MIXED: 'Mixed line endings',
      ASS_TIME_FORMAT: 'Timestamp in an unusual format',
      ASS_END_BEFORE_START: 'A line ends before it starts',
      ASS_FORMAT_MISSING: 'The file does not describe how its lines are laid out',
      ASS_UNPARSEABLE_EVENT: 'A subtitle line could not be read',
      VTT_HEADER_MISSING: 'The WEBVTT header is missing',
      VTT_TIME_FORMAT: 'Timestamp in an unusual format',
      VTT_MISSING_BLANK_LINE: 'No blank row between subtitle lines',
      VTT_ARROW_IN_TEXT: 'The text contains “-->”',
      VTT_EOL_MIXED: 'Mixed line endings',
      VTT_END_BEFORE_START: 'A line ends before it starts',
      VTT_EMPTY_CUE: 'Empty subtitle line',
      VTT_UNPARSEABLE_BLOCK: 'A block could not be read',
      SEG_MARKER_COLLISION: 'The text contains codes that prevent a safe translation of this line'
    }
  },
  coverage: {
    heading: 'Not translated',
    kept_one: '{{count, number}} line kept in the original',
    kept_other: '{{count, number}} lines kept in the original',
    showSkipped: 'Show lines with nothing to translate',
    hideSkipped: 'Hide them',
    line: 'Line {{line}}',
    truncated: 'Showing {{shown, number}} of {{total, number}}.',
    omitted: 'Left out',
    reason: {
      SKIPPED_NO_LETTERS: 'No words (music notes, dots or only formatting)',
      SKIPPED_EMPTY_BLOCK: 'Empty block',
      SKIPPED_DRAWING: 'Vector drawing',
      SKIPPED_FRAGMENT: 'Karaoke fragment (one letter or syllable per line)',
      UNTRANSLATED_ORPHAN_TEXT: 'Text without timing after a blank line',
      UNTRANSLATED_BAD_TIMING: 'The timing line could not be read',
      UNTRANSLATED_MARKER_COLLISION:
        'The text contains codes that prevent a safe translation of this line',
      UNTRANSLATED_KARAOKE: 'Karaoke line (translating would break the syllable timing)',
      UNTRANSLATED_BAD_EVENT: 'Dialogue line that could not be read',
      UNTRANSLATED_VALIDATION_FAILED: 'The model kept breaking the formatting',
      UNTRANSLATED_CONTENT_FILTERED: "Blocked by the provider's moderation"
    }
  },
  opensubtitles: {
    title: 'Search OpenSubtitles',
    description: 'Subtitles for this video, to use as the translation source.',
    needsKey: 'OpenSubtitles requires a free API key. It stays saved in Settings.',
    query: 'Title',
    season: 'Season',
    episode: 'Episode',
    languages: 'Subtitle languages',
    anyLanguage: 'Any language',
    search: 'Search',
    searching: 'Searching…',
    noResults: 'No subtitles found. Try another title or another language.',
    downloads_one: '{{count, number}} download',
    downloads_other: '{{count, number}} downloads',
    badge: {
      hashMatch: 'Made for this file',
      trusted: 'Trusted uploader',
      hearingImpaired: 'Hearing impaired',
      machine: 'Machine translated'
    },
    use: 'Use',
    useNamed: 'Use {{name}}',
    downloading: 'Downloading…',
    syncUnconfirmed:
      'Sync is not confirmed: none of these subtitles was recognized as made for this file. BakaSub does not adjust timing.',
    fpsMismatch: 'May be out of sync: subtitle at {{subtitle}} fps, video at {{video}} fps.',
    syncNote:
      'Subtitles without the “Made for this file” mark may be out of sync. BakaSub does not adjust timing.',
    quotaNote:
      'Downloads are limited per day. Sign in to OpenSubtitles in Settings to raise the limit.',
    remaining_one: '{{count, number}} OpenSubtitles download left today',
    remaining_other: '{{count, number}} OpenSubtitles downloads left today'
  },
  media: {
    heading: 'What are you translating?',
    title: 'Title',
    searchPlaceholder: 'Search by title',
    searching: 'Searching TMDB for “{{query}}”…',
    noResults: 'No results for “{{query}}”. Try the original title or add the year.',
    identifying: 'Looking up “{{query}}” from the file name…',
    notFound:
      '“{{query}}” was not recognized. Search for the title above, or continue without TMDB details.',
    offline: 'TMDB could not be reached. You can continue without its details.',
    noKey: 'With a free TMDB key, BakaSub recognizes the title and gives the AI its synopsis.',
    addKey: 'Add TMDB key',
    recognized: 'Recognized from the file name',
    series: 'Series',
    movie: 'Movie',
    runtime: '{{minutes}} min',
    movieWithEpisode:
      'The file name looks like an episode ({{code}}), but this title is a movie. Check the choice.',
    season: 'Season',
    episode: 'Episode',
    fromFile: 'From the file name',
    changed: 'Changed (file name says {{code}})',
    notInFile: 'Not in the file name',
    absolute:
      'The file name uses absolute numbering (episode {{n}}). Enter the season and episode.',
    enterEpisode: 'Enter the season and episode to load its synopsis.',
    noEpisode: 'TMDB has no episode {{code}} for this title.',
    noEpisodeSynopsis: 'No synopsis for {{code}} on TMDB.',
    include:
      'The AI gets the synopses for names and tone. TMDB receives the title and, for series, the season and episode.',
    attribution: 'Metadata and images from TMDB',
    inEnglish: 'Details in English, as the AI receives them',
    showMore: 'Show more',
    showLess: 'Show less'
  },
  settings: {
    range: 'Use a value from {{min, number}} to {{max, number}}.',
    tabs: {
      general: 'General',
      translation: 'Translation',
      keys: 'Keys',
      integrations: 'Integrations',
      advanced: 'Advanced',
      about: 'About'
    },
    general: {
      language: 'Language',
      languageHint: 'Language of BakaSub and its guides.',
      system: 'Same as the system',
      notifications: 'System notifications',
      notificationsHint: 'Only shown while BakaSub is in the background.',
      historyBackdrop: 'Artwork in the background',
      historyBackdropHint: 'Screens without their own artwork show one from a title in the queue.',
      notifyJob: 'Jobs',
      notifyJobHint: 'A file is done, has failed or waits for the cost to be confirmed.',
      notifyBatch: 'Batches',
      notifyBatchHint: 'One per batch, when it finishes or waits for confirmation.',
      notifyUpdate: 'Updates',
      notifyUpdateHint: 'A new version of BakaSub is available.'
    },
    translation: {
      languages: 'Languages',
      languagesBody: 'Offered when you translate.',
      sourceLangs: 'Translate from',
      targetLangs: 'Translate into',
      targetLangsHint: 'The default comes selected.',
      keepOne: 'Keep at least one language to translate into.',
      add: 'Add language',
      remove: 'Remove {{name}}',
      up: 'Move {{name}} up',
      defaults: 'Defaults',
      defaultPreset: 'Default preset',
      defaultPresetHint: 'Selected when you start a translation.',
      autoConfirm: 'Translate without asking below',
      autoConfirmHint: 'Estimated cost. At 0, only free translations start without asking.',
      cache: 'Translation cache',
      history: 'Job history'
    },
    history: {
      body: 'Jobs you remove from the Queue stay in History. Delete the old ones here.',
      prune: 'Delete records older than',
      days_one: '{{count, number}} day',
      days_other: '{{count, number}} days',
      apply: 'Delete',
      confirmTitle: 'Are you sure you want to delete?',
      confirmBody_one:
        'Jobs removed from the Queue more than {{count, number}} day ago are deleted from History. Jobs still in the Queue stay.',
      confirmBody_other:
        'Jobs removed from the Queue more than {{count, number}} days ago are deleted from History. Jobs still in the Queue stay.',
      done_one: '{{count, number}} job deleted.',
      done_other: '{{count, number}} jobs deleted.',
      none: 'Nothing that old to delete.'
    },
    keys: {
      openrouter: 'OpenRouter',
      openrouterHint: 'Used for every translation.',
      tmdb: 'TMDB (optional)',
      tmdbHint: 'Recognizes movies and series and gives the AI their synopsis.',
      opensubtitles: 'OpenSubtitles (optional)',
      opensubtitlesHint: 'Finds subtitles for videos that have none.',
      opensubtitlesLabel: 'OpenSubtitles API key',
      opensubtitlesAccount: 'Account (optional)',
      opensubtitlesAccountHint:
        'Raises the daily download limit. The password is stored encrypted on this computer.',
      username: 'Username',
      usernameHint: 'Your OpenSubtitles username, not your email.',
      password: 'Password',
      connect: 'Sign in',
      connecting: 'Signing in…',
      connectedAs: 'Signed in as {{username}}',
      disconnect: 'Sign out',
      opensubtitlesNoKeyring:
        'Your system has no password vault. The API key and password are saved unprotected in your user account.',
      access: 'Access',
      accessHint:
        'How browsers sign in to BakaSub. A new user name or password signs out the other browsers.',
      accessSave: 'Save access',
      accessSaving: 'Saving…',
      accessSaved: 'Access saved.',
      accessLoadError: 'Could not load the access settings. Reload the page.',
      signOutOthers: 'Sign out other browsers',
      signOutOthersPending: 'Signing out…',
      signOutOthersHint:
        'Ends the session on every other browser, even after a restart. This browser stays signed in.',
      signOutOthersDone: 'Other browsers signed out.',
      dashboard: 'Dashboard API key',
      dashboardHint:
        'Read-only access for dashboards such as Homepage. Does not control translations or settings.',
      dashboardActive: 'API key active',
      dashboardGenerate: 'Generate API key',
      dashboardRotate: 'Generate a new key',
      dashboardRotating: 'Generating…',
      dashboardCopyHint: 'Copy this key now. It will not be shown again.',
      dashboardCopy: 'Copy',
      dashboardCopied: 'Copied'
    },
    integrations: {
      connectedLabel: 'connected',
      loading: 'Loading…',
      loadingFolders: 'Loading folders…',
      apiKey: 'API key',
      saving: 'Saving…',
      saved: 'Settings saved.',
      unsaved: 'Unsaved changes',
      testToSave: 'Test the connection to enable saving.',
      discard: 'Discard changes',
      url: {
        label: 'Server URL',
        invalid:
          'Use http:// or https://, with only the server address (no username, password, “?” or “#”).'
      },
      test: {
        button: 'Test',
        testing: 'Testing…',
        missingKeyHint: 'Save an API key to test the connection.'
      },
      jellyfin: {
        enable: 'Enable Jellyfin',
        enableHint: 'Tells Jellyfin to rescan written files after each job.',
        urlPlaceholderDesktop: 'http://localhost:8096',
        urlPlaceholderServer: 'http://jellyfin:8096',
        keyPlaceholder: 'Paste the key from your Jellyfin dashboard',
        connectedNamed: 'Connected to {{serverName}} · Jellyfin {{version}}',
        connected: 'Connected · Jellyfin {{version}}',
        testToList: 'Test the connection to list Jellyfin libraries.',
        noLibraries: 'No libraries found in Jellyfin.'
      },
      bazarr: {
        enable: 'Enable Bazarr',
        enableHint: 'Asks Bazarr to scan the affected series or movie after each job.',
        urlPlaceholderDesktop: 'http://localhost:6767',
        urlPlaceholderServer: 'http://bazarr:6767',
        keyPlaceholder: 'Paste the key from Bazarr settings',
        connected: 'Connected · Bazarr {{version}}',
        embeddedSubsTitle: '“Use Embedded Subtitles” is off in Bazarr',
        embeddedSubsWarning:
          'With this option off, Bazarr cannot see subtitles BakaSub embeds in MKV files and may download another.',
        mappingDescription:
          'Only fill this in if BakaSub and Bazarr reach the same folders through different paths.',
        inBazarr: 'In Bazarr',
        placeholderFrom: '/data/anime',
        lastScanTitle: 'Disk scan',
        never: 'No scans requested yet.',
        sent_one: '{{when}} · {{count, number}} title scanned',
        sent_other: '{{when}} · {{count, number}} titles scanned'
      },
      arr: {
        connected: 'Connected · {{appName}} {{version}}',
        rootFolders: '{{service}} root folders',
        inaccessible: 'inaccessible',
        languagesTitle: 'Target languages',
        defaultTargetLang: 'Default target language',
        globalDefaultNamed: 'BakaSub default ({{lang}})',
        globalDefault: 'BakaSub default',
        overrideByTag: 'Override by tag',
        tagColumn: 'Tag',
        langColumn: 'Target language',
        selectTag: 'Choose a tag',
        selectLang: 'Choose a language',
        tagAria: 'Tag {{n}}',
        langAria: 'Target language {{n}}',
        addRule: 'Add rule',
        removeRuleAria: 'Remove rule {{n}}',
        tagRulesEmpty: 'No tag rules. The default target language applies to all titles.',
        loadingTags: 'Loading tags…',
        noFavoriteLangs: 'Add favorite languages in Settings → Translation.',
        langNotFavoriteOption: '{{lang}} (not in favorites)',
        langNotFavoriteError: 'Choose a language from your favorites or use the BakaSub default.',
        missingTagOption: '{{label}} (removed in {{service}})',
        ruleError: {
          incomplete: 'Choose both a tag and a language.',
          duplicateTag: 'This tag already has a rule.',
          notFavorite: 'This language is no longer in your favorites.'
        }
      },
      sonarr: {
        enable: 'Enable Sonarr',
        enableHint: 'Asks Sonarr to rescan the series after each job.',
        urlPlaceholderDesktop: 'http://localhost:8989',
        urlPlaceholderServer: 'http://sonarr:8989',
        keyPlaceholder: 'Paste the key from Sonarr settings',
        testToList: 'Test the connection to list Sonarr root folders.',
        noFolders: 'No root folders configured in Sonarr.',
        defaultTargetLangHint: 'Used for series scanned from Sonarr.',
        overrideByTagHint:
          'Pick a different target language for series with a specific Sonarr tag.',
        testToListTags: 'Test the connection to list Sonarr tags.',
        noTags: 'No tags configured in Sonarr.',
        lastRescanTitle: 'Series rescan',
        never: 'No rescans requested yet.',
        sent_one: '{{when}} · {{count, number}} series rescanned',
        sent_other: '{{when}} · {{count, number}} series rescanned'
      },
      radarr: {
        enable: 'Enable Radarr',
        enableHint: 'Asks Radarr to rescan the movie after each job.',
        urlPlaceholderDesktop: 'http://localhost:7878',
        urlPlaceholderServer: 'http://radarr:7878',
        keyPlaceholder: 'Paste the key from Radarr settings',
        testToList: 'Test the connection to list Radarr root folders.',
        noFolders: 'No root folders configured in Radarr.',
        defaultTargetLangHint: 'Used for movies scanned from Radarr.',
        overrideByTagHint:
          'Pick a different target language for movies with a specific Radarr tag.',
        testToListTags: 'Test the connection to list Radarr tags.',
        noTags: 'No tags configured in Radarr.',
        lastRescanTitle: 'Movie rescan',
        never: 'No rescans requested yet.',
        sent_one: '{{when}} · {{count, number}} movie rescanned',
        sent_other: '{{when}} · {{count, number}} movies rescanned'
      },
      mapping: {
        title: 'Path mapping',
        description:
          'Only fill this in if BakaSub and {{service}} reach the same folders through different paths.',
        wildcardHelp:
          'Use * to match any subfolder (e.g. /mnt/*/anime). Add * on both sides to keep the folder name.',
        inBakaSub: 'In BakaSub',
        inService: 'In {{service}}',
        serverRoots: 'Server folders',
        noServerRoots: 'No server folders available.',
        desktopFolders: 'Local computer folders',
        desktopNote: 'Any local folder you pick when translating.',
        desktopExample: 'e.g. D:\\Anime or /home/user/Videos',
        remoteLibraries: '{{service}} libraries',
        remoteLibrariesSub: 'Folders configured on the server',
        empty: 'No mappings. Paths are sent as they are.',
        add: 'Add mapping',
        removeAria: 'Remove mapping {{n}}',
        placeholderFromServer: '/media/anime',
        placeholderFromDesktop: 'D:\\Anime',
        placeholderTo: '/data/anime',
        error: {
          incomplete: 'Fill in both paths.',
          invalidFrom: 'Use an absolute folder path in BakaSub.',
          invalidTo: 'Use an absolute folder path on the server.',
          duplicateFrom: 'This BakaSub path is already mapped.',
          invalidBazarr: 'Use an absolute folder path in Bazarr.',
          duplicateBazarr: 'This Bazarr path is already mapped.',
          invalidService: 'Use an absolute folder path in {{service}}.',
          duplicateService: 'This {{service}} path is already mapped.',
          doubleWildcardFrom: 'Use a single * instead of **.',
          doubleWildcardTo: 'Use a single * instead of **.',
          unmatchedWildcardTo: 'Each * here needs a matching * in the other path.'
        }
      },
      refresh: {
        title: 'Library refresh',
        button: 'Refresh libraries',
        refreshing: 'Refreshing…',
        never: 'No updates sent yet.',
        todayAt: 'Today at {{time}}',
        fullSuccess: 'Just now · full refresh requested',
        fullFailed: 'Just now · {{error}}',
        sent_one: '{{when}} · {{count, number}} file sent',
        sent_other: '{{when}} · {{count, number}} files sent',
        failed_one:
          '{{when}} · Failed to notify for {{count, number}} file ({{reason}}). Details in logs.',
        failed_other:
          '{{when}} · Failed to notify for {{count, number}} files ({{reason}}). Details in logs.',
        reasons: {
          unreachable: 'unreachable',
          timeout: 'timed out',
          auth: 'key rejected',
          http: 'HTTP error',
          disabled: 'disabled',
          unconfigured: 'not configured',
          unknown: 'unknown reason'
        }
      }
    },
    cache: {
      body: 'Translated lines are kept. Translating the same file again, or a similar one, is nearly free.',
      size: 'Size on disk',
      entries_one: '{{count, number}} line',
      entries_other: '{{count, number}} lines',
      oldest: 'Oldest last use: {{date}}',
      empty: 'The cache is empty. Translate a file and its lines are kept here.',
      prune: 'Remove lines not used for',
      days_one: 'more than {{count, number}} day',
      days_other: 'more than {{count, number}} days',
      all: 'Remove everything',
      apply: 'Remove',
      busy: 'Wait for the running jobs to finish to remove lines from the cache.',
      done_one: 'Removed {{count, number}} line.',
      done_other: 'Removed {{count, number}} lines.'
    },
    tools: {
      body: 'mkvtoolnix reads subtitle tracks from videos and embeds the translations. BakaSub uses your system’s copy when it is recent enough. ffmpeg is only needed to extract subtitles from MP4.',
      check: 'Check again',
      required: 'needs {{version}}'
    },
    advanced: {
      body: 'How BakaSub paces and retries requests to OpenRouter. The defaults follow its limits.',
      jobs: 'Jobs',
      paid: 'Paid models',
      free: 'Free models',
      retries: 'Attempts and waits',
      logs: 'Logs',
      rpm: 'Requests per minute',
      maxInFlight: 'Simultaneous requests',
      concurrency: 'Jobs at the same time',
      verbose: 'Detailed logs',
      verboseHint: 'Useful when reporting a problem.',
      tools: 'Video tools',
      quota: 'Used today',
      quotaValue: '{{used, number}} of {{limit, number}} requests used',
      quotaUnknown: 'Could not check the free-model quota.',
      tierAuto: 'Detected: {{tier}}',
      tier: {
        'under-10': 'under US$ 10 of credits bought (50 requests/day)',
        'over-10': 'US$ 10 or more bought (1000 requests/day)',
        unknown: 'unknown (assuming 50 requests/day)'
      },
      freeTier: 'Free-model tier',
      freeTierHint: 'Detected from your account. Change it only if it is wrong.',
      tierOptions: {
        auto: 'Automatic',
        'under-10': 'Under US$ 10 bought',
        'over-10': 'US$ 10 or more bought'
      },
      freeRpmHint:
        'Lower it if you use the same OpenRouter account in other apps at the same time.',
      paidRpmHint: 'Use if a provider often asks you to slow down. Leave it empty for no limit.',
      noLimit: 'No limit',
      maxThrottled: 'Attempts when asked to slow down',
      maxTransient: 'Attempts after errors',
      baseDelay: 'First wait between attempts',
      maxDelay: 'Longest wait between attempts',
      chunkRounds: 'Extra rounds for a failed part',
      chunkRoundsHint:
        'Waits 1 minute, then 2, before retrying that part. With 0, it fails right away.',
      seconds: 's',
      parallelBody:
        'The file is split into parts translated at the same time, each with the preceding context. Cost stays the same.',
      recommended: 'Recommended: {{min, number}} to {{max, number}}',
      perJob: 'Parallel requests per file',
      perJobLow: 'Sequential translation is much slower.',
      perJobHigh: 'With more cuts in the file, the translation may read less consistently.',
      paidMaxInFlightHint: 'Across all jobs. Lowers itself when a provider asks to slow down.',
      paidMaxInFlightLow: 'Limits parallelism when more than one job is running.',
      paidMaxInFlightHigh:
        'More likely that providers ask you to slow down and that your OpenRouter balance can’t cover them all at once.',
      freeMaxInFlightHint: 'Across all jobs. OpenRouter allows 20 per minute on free models.',
      freeMaxInFlightLow: 'Sequential translation is much slower.',
      freeMaxInFlightHigh: 'Will hit the 20-per-minute limit and cause waits.',
      requestCount_one: '{{count, number}} request',
      requestCount_other: '{{count, number}} requests',
      starved_one:
        '{{count, number}} job uses up to {{requestText}}, above the limit of {{limit, number}}. Some will wait their turn.',
      starved_other:
        '{{count, number}} jobs use up to {{requestText}} each, {{wanted, number}} in total, above the limit of {{limit, number}}. Some will wait their turn.',
      restore: 'Restore defaults',
      restored: 'Defaults restored.'
    },
    about: {
      version: 'Version {{version}}',
      platform: '{{platform}} {{arch}}, Electron {{electron}}',
      platformServer: 'Server version · {{platform}} {{arch}}',
      serverUpdate: 'To update, pull the new image and recreate the container.',
      upToDate: 'You have the latest version.',
      update: 'Version {{latest}} is available.',
      offline: 'Could not check for updates.',
      updates: 'Updates',
      checking: 'Checking for updates…',
      download: 'Download',
      downloading: 'Downloading version {{latest}}…',
      downloadProgress: 'Download progress',
      cancelDownload: 'Cancel download',
      ready: 'Version {{latest}} is ready to install.',
      install: 'Restart and update',
      retry: 'Retry',
      failed: 'The update failed. Nothing was changed.',
      unsupported:
        'This version cannot update itself. Download the new one from the download page.',
      devBuild:
        'Development version. In-app updates are off and never touch the installed BakaSub.',
      openRelease: 'Open the download page',
      showNotes: 'Show what’s new',
      hideNotes: 'Hide what’s new',
      autoCheck: 'Check for updates automatically',
      autoCheckHint: 'Shortly after BakaSub starts. Never downloads or installs on its own.',
      dialogTitle: 'A new version of BakaSub is available',
      dialogVersions: 'Version {{current}} → {{latest}}',
      dialogPublished: 'Published on {{date}}',
      dialogSize: 'Download size: {{size}}',
      dialogNotes: 'What’s new',
      dialogHint:
        'Nothing is downloaded until you decide. The download and restart happen in Settings → About.',
      dialogLater: 'Later',
      dialogUpdate: 'See details and update',
      jobsTitle: 'Jobs are running',
      jobsBody:
        'Updating restarts BakaSub and interrupts the jobs in progress. Afterwards, use Retry in the Queue to resume each one.',
      jobsBack: 'Back',
      jobsConfirm: 'Interrupt and update',
      author: 'Made by {{name}}',
      checkUpdate: 'Check for updates',
      repository: 'Repository',
      coffee: 'Buy me a coffee',
      data: 'Data folder',
      tmdb: 'This product uses the TMDB API but is not endorsed or certified by TMDB. Movie and series metadata and images come from The Movie Database (TMDB).',
      logs: 'Open logs',
      openrouter: 'Translations are made by the models you choose, through OpenRouter.'
    }
  },
  modelsPage: {
    keepOne: 'Keep at least one favorite model.',
    body: 'Your favorites are offered when translating. Pick a default too. Costs are estimates from OpenRouter prices.',
    refresh: 'Refresh list',
    updated: 'List from {{date}}',
    missingTitle: 'No longer on OpenRouter',
    missingBody: 'Translating with these favorites will fail. Remove them or pick another default.',
    remove: 'Remove',
    quota: '{{remaining, number}} of {{limit, number}} free-model requests left today'
  },
  common: { resize: 'Resize the list' },
  help: {
    label: 'What is this?',
    preset:
      'A preset holds style instructions, a glossary and a fidelity level. Built-in ones cover common media. Make your own in Presets.',
    model:
      'The AI model that translates. Price, speed and quality vary a lot (see “How to choose a model”). Only favorites are listed. Manage them in Models.',
    language: 'Only your languages are listed. Manage them in Settings → Translation.',
    notes:
      'Sent to the AI with every part of the file. Short facts work best, such as who the characters are, how they speak and which words to keep.',
    fidelity:
      'Faithful stays literal and consistent. Free adapts more and can improvise. The exact value is under Advanced.',
    temperature:
      'From 0 to 2. Faithful is 0.2, Balanced 0.4, Free 0.8. Above 1 the AI starts to improvise.',
    mediaType:
      'The kind of media, in your own words (anime, sitcom, documentary…). Also given to the AI as context.',
    prompt:
      'Tone and register, such as formal or casual. BakaSub adds the rules that protect timing and formatting.',
    glossary:
      'Terms the AI always translates the same way. Each needs a translation or a rule. Built-in presets have none.',
    include:
      'The AI gets the title, genres and synopses of the movie or series and the episode, to get names and tone right. TMDB receives the title and, for series, the season and episode.',
    concurrency: 'More jobs at once finish sooner, but they share the same OpenRouter limits.',
    autoConfirm: 'Jobs that start without asking still show their estimate in the queue.',
    sourceLangs:
      'When a video has several subtitle tracks, BakaSub uses the first language in this list as the source.',
    track: 'The track that will be translated. Image-based tracks (PGS, VobSub) are not supported.'
  },
  fidelity: { faithful: 'Faithful', balanced: 'Balanced', free: 'Free' },
  presetNames: { movie: 'Movie', series: 'Series', anime: 'Anime', documentary: 'Documentary' },
  mediaTypes: { movie: 'Movie', series: 'Series', anime: 'Anime', documentary: 'Documentary' },
  presets: {
    copyOf: '{{name}} (copy)',
    copyOfN: '{{name}} (copy {{n}})',
    body: 'Set the tone of the translation, a glossary of names and terms, and how closely the AI follows the original.',
    select: 'Choose a preset',
    new: 'New preset',
    import: 'Import',
    export: 'Export',
    exported_one: 'Exported {{count, number}} preset.',
    exported_other: 'Exported {{count, number}} presets.',
    builtin: 'Built-in',
    custom: 'Your presets',
    noCustom: 'No presets of your own yet. Create one, or duplicate a built-in preset.',
    readOnly: 'Built-in presets cannot be changed. Duplicate one to make your own version.',
    duplicateToEdit: 'Duplicate to edit',
    advanced: 'Advanced',
    exactTemperature: 'Temperature (number)',
    summary: { style: 'Style instructions', glossary: 'Glossary' },
    copiedFrom: 'Copied from {{name}}',
    duplicate: 'Duplicate',
    delete: 'Delete',
    deleteTitle: 'Delete “{{name}}”?',
    deleteBody: 'Jobs that already used it keep their settings.',
    save: 'Save preset',
    saved: 'Preset saved.',
    discard: 'Discard changes',
    unsaved: 'Unsaved changes',
    field: {
      name: 'Name',
      mediaType: 'Media type',
      temperature: 'Fidelity',
      prompt: 'Style instructions',
      promptHint: '{{used, number}}/{{max, number}}',
      promptLanguageTip:
        'Write these in English, whatever the target language. Models follow English instructions more reliably.'
    },
    error: {
      required: 'Required.',
      tooLong: 'Too long.',
      range: 'Use a value from 0 to 2.'
    },
    glossary: {
      title: 'Glossary',
      source: 'Term',
      target: 'Translation',
      rule: 'Rule',
      targetPlaceholder: 'Same as the term to keep it',
      rulePlaceholder: 'e.g. keep the honorific',
      add: 'Add entry',
      remove: 'Remove entry {{n}}',
      empty: 'No entries yet. Add one to keep a name or term the same in every translation.',
      tooMany: 'At most 500 entries.',
      rowError: {
        source: 'Enter the term.',
        targetOrRule: 'Add a translation or a rule.',
        tooLong: 'Too long.'
      }
    },
    importDialog: {
      title: 'Import presets',
      body: 'Choose a BakaSub presets file (.json). Imported presets are always added as new.',
      conflict: 'When a name already exists',
      rename: 'Import with a new name',
      skip: 'Skip it',
      choose: 'Choose file',
      imported_one: 'Imported {{count, number}} preset.',
      imported_other: 'Imported {{count, number}} presets.',
      skipped: 'Not imported',
      entry: 'Entry {{n}}',
      nameTaken: 'name already exists',
      done: 'Done'
    }
  },
  mp4: {
    extracted:
      'MP4 subtitles are saved as SRT. Italics and bold stay. Position, colors and other styling can be lost.',
    originals:
      'Subtitles already inside the MP4 go into the MKV without italics, bold or other styling.',
    ffmpegNeeded: 'Extracting subtitles from MP4 takes ffmpeg, which was not found.',
    ffmpegManual:
      'Extracting subtitles from MP4 takes ffmpeg. Install version {{version}} or later on your system.',
    ffmpegDownload: 'Download ffmpeg',
    ffmpegDeclined: 'Download cancelled. Nothing was installed.',
    noTextTitle: 'This MP4 has no text subtitle track.',
    noTextExtract:
      'Subtitles burned into the picture or stored as images cannot be extracted. To translate this video, open Translate and use a subtitle file or OpenSubtitles.',
    noTextTranslate:
      'Subtitles burned into the picture or stored as images cannot be extracted. Use a subtitle file of your own, or search OpenSubtitles for one.',
    noTextBatch:
      'Subtitles burned into the picture or stored as images cannot be extracted. Translate those one at a time, with a subtitle file or one from OpenSubtitles.'
  },
  files: {
    videoOnly: 'Choose a video file (.mkv, .mp4).'
  },
  volumes: {
    title: {
      media: 'Choose a video',
      subtitle: 'Choose a subtitle file',
      any: 'Choose a video or subtitle file',
      files: 'Choose files',
      folder: 'Choose a folder'
    },
    body: 'Only the folders mounted on the server are listed.',
    roots: 'Server folders',
    parent: 'Parent folder',
    name: 'Name',
    size: 'Size',
    loading: 'Opening the folder…',
    emptyFiles: 'This folder has no subfolders or files you can choose.',
    emptyFolders: 'This folder has no subfolders.',
    noRoots: 'No server folders are available. Add a media folder to the server.',
    truncated_one: 'Only the first {{count, number}} item is listed.',
    truncated_other: 'Only the first {{count, number}} items are listed.',
    filter: 'Filter by name',
    filterHint: 'Filter by name to search the whole folder.',
    searching: 'Searching the whole folder…',
    noMatch: 'No items with “{{query}}” in the name.',
    readOnly: 'This folder is read-only, so BakaSub cannot save next to these files.',
    selectAll: 'Select all files',
    selected_one: '{{count, number}} file selected',
    selected_other: '{{count, number}} files selected',
    choose: 'Choose',
    chooseFiles_one: 'Choose {{count, number}} file',
    chooseFiles_other: 'Choose {{count, number}} files',
    chooseFolder: 'Choose this folder',
    cancel: 'Cancel',
    open: 'Open {{name}}',
    pick: 'Choose from the server folders',
    pickBatch: 'Choose a folder or files on the server',
    noDrop:
      'Dragging files from your computer does not work in the browser. Choose them from the server folders.'
  },
  extractPage: {
    body: 'Save subtitle tracks from a video as separate files, without translating.',
    video: 'Video',
    tracks: 'Tracks to save',
    start: 'Extract',
    another: 'Extract from another video',
    naming: {
      label: 'File names',
      player: 'Player-compatible',
      playerHint: 'e.g. Episode.en.ass. Players load it on their own.',
      track: 'With the track id',
      trackHint: 'e.g. Episode.3.en.ass. Always unique, but players do not load it on their own.',
      ambiguous_one:
        '{{count, number}} file has tracks in the same language. They get a number (Episode.en.1.ass), and players may not load them on their own.',
      ambiguous_other:
        '{{count, number}} files have tracks in the same language. They get a number (Episode.en.1.ass), and players may not load them on their own.'
    },
    needTrack: 'Choose at least one track.'
  },
  extractBatch: {
    title: 'Extract from several files',
    steps: { files: 'Files', tracks: 'Tracks', output: 'Output' },
    files: {
      heading: 'Choose the videos',
      body: 'A folder or several videos (.mkv, .mp4).',
      none: 'No video (.mkv, .mp4) was found.'
    },
    tracks: {
      heading: 'Choose the tracks to save',
      body: 'Every text track is selected by default. Image subtitles cannot be extracted. Adjust by kind of track or per file.',
      kinds: 'Kinds of track',
      perFile: 'Files',
      count_one: '{{selected, number}} of {{count, number}} track',
      count_other: '{{selected, number}} of {{count, number}} tracks'
    },
    output: {
      heading: 'Output',
      review_one: '{{count, number}} track from {{fileText}} will be saved.',
      review_other: '{{count, number}} tracks from {{fileText}} will be saved.'
    },
    error: {
      item: 'The batch was not created. Fix {{file}}.',
      fix: 'Go to the tracks'
    },
    start_one: 'Extract {{count, number}} file',
    start_other: 'Extract {{count, number}} files',
    starting: 'Starting…',
    run: {
      running: 'Extracting…',
      done: 'Batch done.',
      progress_one: '{{done, number}} of {{count, number}} done',
      progress_other: '{{done, number}} of {{count, number}} done',
      another: 'Extract other files',
      count: {
        queued_one: '{{count, number}} waiting',
        queued_other: '{{count, number}} waiting',
        running_one: '{{count, number}} extracting',
        running_other: '{{count, number}} extracting',
        done_one: '{{count, number}} done',
        done_other: '{{count, number}} done',
        failed_one: '{{count, number}} failed',
        failed_other: '{{count, number}} failed',
        cancelled_one: '{{count, number}} cancelled',
        cancelled_other: '{{count, number}} cancelled'
      }
    }
  },
  muxBatch: {
    title: 'Embed in several videos',
    steps: { files: 'Files', pairing: 'Pairing', output: 'Output' },
    files: {
      heading: 'Choose the videos and subtitles',
      body: 'A folder or several files, with videos (.mkv, .mp4) and subtitles (.srt, .ass, .ssa, .vtt). They are paired by name, or by season and episode.',
      none: 'No video (.mkv, .mp4) was found.'
    },
    status: {
      paired_one: '{{count, number}} video with subtitles',
      paired_other: '{{count, number}} videos with subtitles',
      unmatchedSubs_one: '{{count, number}} subtitle needs a video',
      unmatchedSubs_other: '{{count, number}} subtitles need a video',
      unmatchedVideos_one: '{{count, number}} video without subtitles',
      unmatchedVideos_other: '{{count, number}} videos without subtitles'
    },
    pairing: {
      heading: 'Check the pairing',
      body: 'Adjust the language, track name and default track, or move and remove subtitles.',
      unresolved_one: '{{count, number}} subtitle without a video',
      unresolved_other: '{{count, number}} subtitles without a video',
      unresolvedBody:
        'No matching video, or more than one. Choose the video, or ignore the subtitle.',
      assignTo: 'Video for {{name}}',
      moveTo: 'Move {{name}} to another video',
      addTo: 'Add a subtitle to {{name}}',
      addSubtitle: 'Add a subtitle…',
      pickVideo: 'Choose the video',
      ignore: 'Ignore',
      restore: 'Restore',
      videos_one: '{{count, number}} video will get subtitles',
      videos_other: '{{count, number}} videos will get subtitles',
      noneIncluded: 'No video with subtitles.',
      count_one: '{{count, number}} subtitle',
      count_other: '{{count, number}} subtitles',
      max: 'Over 32 subtitles',
      byEpisode: 'By episode',
      manual: 'Chosen by you',
      undetermined: 'Undetermined',
      out_one: '{{count, number}} item left out',
      out_other: '{{count, number}} items left out',
      noSubtitle: 'no subtitles',
      blocked_one: 'Resolve {{count, number}} subtitle to continue.',
      blocked_other: 'Resolve {{count, number}} subtitles to continue.'
    },
    output: {
      heading: 'Output',
      space:
        'Each video is rewritten before it replaces the original, so you need free space about its size.',
      subs_one: '{{count, number}} subtitle',
      subs_other: '{{count, number}} subtitles',
      review_one: '{{count, number}} video will get {{subText}}.',
      review_other: '{{count, number}} videos will get {{subText}}.'
    },
    error: {
      item: 'The batch was not created. Fix {{file}}.',
      fix: 'Go to the pairing'
    },
    start_one: 'Embed in {{count, number}} video',
    start_other: 'Embed in {{count, number}} videos',
    starting: 'Starting…',
    run: {
      running: 'Embedding…',
      done: 'Batch done.',
      progress_one: '{{done, number}} of {{count, number}} done',
      progress_other: '{{done, number}} of {{count, number}} done',
      another: 'Embed in other videos',
      count: {
        queued_one: '{{count, number}} waiting',
        queued_other: '{{count, number}} waiting',
        running_one: '{{count, number}} embedding',
        running_other: '{{count, number}} embedding',
        done_one: '{{count, number}} done',
        done_other: '{{count, number}} done',
        failed_one: '{{count, number}} failed',
        failed_other: '{{count, number}} failed',
        cancelled_one: '{{count, number}} cancelled',
        cancelled_other: '{{count, number}} cancelled'
      }
    }
  },
  muxPage: {
    body: 'Add subtitles to a video. The new tracks go into the video file itself.',
    video: 'Video',
    subtitles: 'Subtitles to add',
    add: 'Add subtitle files',
    empty: 'No subtitles yet. Add subtitle files to put into the video.',
    language: 'Language',
    name: 'Track name',
    namePlaceholder: 'Defaults to the language name',
    isDefault: 'Default track',
    remove: 'Remove {{name}}',
    guessed: 'From the file name',
    sameLanguage: 'The video already has a subtitle in this language. Both will stay.',
    needLanguage: 'Choose the language.',
    options: 'Options',
    setDefault: 'Remove the default mark from the subtitles already in the video',
    keepOriginal: 'Keep the subtitles already in the video',
    start: 'Embed subtitles',
    another: 'Embed in another video',
    max: 'At most 32 subtitles.'
  },
  logsPage: {
    body: 'What BakaSub did, newest at the bottom. Keys and other secrets never go into the log.',
    live: 'Live',
    level: 'Level',
    levels: {
      debug: 'Everything',
      info: 'Info and above',
      warn: 'Warnings and errors',
      error: 'Errors only'
    },
    scope: 'Area',
    allScopes: 'All areas',
    job: 'Job {{id}}',
    filteredJob: 'Only job: {{name}}',
    clearJob: 'Show all jobs',
    openFolder: 'Open log folder',
    export: 'Export logs',
    exported: 'Logs exported.',
    empty: 'No log lines match the filters.',
    jobEmpty: 'No log lines for this job. Older lines are removed over time.',
    loading: 'Reading the log…',
    loadFailed: 'Could not read the log.',
    search: 'Search',
    searchHint: 'Text, level or area',
    toEnd: 'Jump to the end',
    details: 'Details',
    count_one: '{{shown, number}} of {{count, number}} line',
    count_other: '{{shown, number}} of {{count, number}} lines'
  },
  auth: {
    username: 'User name',
    password: 'Password',
    login: {
      title: 'Sign in to BakaSub',
      submit: 'Sign in',
      submitting: 'Signing in…',
      forgot:
        'Forgot the password? Delete auth.json from the /config volume and restart the server.'
    },
    setup: {
      title: 'Set up access',
      body: 'Choose how browsers sign in to BakaSub. You can change it later in Settings → Keys.',
      code: 'Setup code',
      codeHint: 'Printed in the server log at startup (docker logs bakasub).',
      submit: 'Save and continue',
      submitting: 'Saving…'
    },
    access: {
      method: 'Sign-in',
      methodForms: 'User name and password',
      methodNone: 'No sign-in',
      noneWarning:
        'Anyone who can reach this address can use BakaSub and spend your OpenRouter credits.',
      required: 'Ask to sign in',
      requiredAlways: 'Always',
      requiredExceptLocal: 'Except on the local network',
      localProxyHint: 'Not safe behind a reverse proxy unless BAKASUB_TRUST_PROXY lists it.',
      newPassword: 'New password',
      keepPassword: 'Leave empty to keep the current password.',
      passwordHint: 'At least {{min, number}} characters.',
      confirmPassword: 'Confirm password',
      mismatch: 'The passwords do not match.',
      currentPassword: 'Current password',
      wrongCurrentPassword: 'Wrong password. Enter the one you use to sign in.'
    },
    logout: 'Sign out'
  },
  library: {
    coverageNotWanted: 'Not wanted',
    coverageNotWantedHint: 'Bazarr has no language set for this title. Change it in Bazarr.',
    controls: {
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      searchPlaceholder: 'Search by title…',
      searchLabel: 'Search by title',
      clearSearch: 'Clear search',
      targetLangLabel: 'Target language',
      targetLangDefault: 'Target: Default',
      targetLangValue: 'Target: {{lang}}',
      sortBy: 'Sort by',
      sortTitle: 'Title',
      sortAdded: 'Added',
      sortYear: 'Year',
      sortCoverage: 'Coverage',
      sortAsc: 'Ascending',
      sortDesc: 'Descending',
      clearFilters: 'Clear filters',
      openSettings: 'Settings → Integrations',
      computing: 'Checking…',
      notComputed: 'Not checked. Refresh to try again.',
      computingFooter: 'Checking coverage: {{done, number}}/{{total, number}}'
    },
    job: {
      running: 'Translating',
      runningPct: 'Translating · {{pct, number}}%',
      queued: 'Queued',
      confirm: 'Confirm',
      viewInQueue: 'View in queue'
    },
    series: {
      count_one: '{{count, number}} series',
      count_other: '{{count, number}} series',
      filteredCount: '{{shown, number}} of {{total, number}}',
      incomplete: 'Incomplete',
      incompleteHint: 'Coverage below 100%',
      footer: 'Select a series to view episodes and create subtitles.',
      cols: {
        title: 'Title',
        year: 'Year',
        originalLang: 'Original language',
        targetLang: 'Target language',
        coverage: 'Coverage'
      },
      status: {
        continuing: 'Continuing',
        ended: 'Ended',
        upcoming: 'Upcoming',
        deleted: 'Removed'
      },
      coverageError: 'Error',
      disabledTitle: 'Sonarr is off',
      disabledBody: 'Enable Sonarr in Settings → Integrations to view your series.',
      errorTitle: 'Could not reach Sonarr',
      emptyTitle: 'No series in Sonarr',
      emptyBody: 'Series added in Sonarr appear here with their subtitle coverage.',
      noMatchTitle: 'No series match',
      noMatchBody: 'No series match your search or active filter.',
      loading: 'Loading series from Sonarr…'
    },
    movies: {
      count_one: '{{count, number}} movie',
      count_other: '{{count, number}} movies',
      filteredCount: '{{shown, number}} of {{total, number}}',
      incomplete: 'Incomplete',
      incompleteHint: 'Missing subtitle in the target language',
      footer: 'Select a movie to inspect tracks and create subtitles.',
      cols: {
        title: 'Title',
        year: 'Year',
        targetLang: 'Target language',
        coverage: 'Coverage',
        subtitles: 'Subtitles'
      },
      coverageCovered: 'Has subtitle',
      coverageMissing: 'Missing',
      coverageFileMissing: 'File missing',
      coverageNoFile: 'No file',
      coverageError: 'Error',
      unknownLang: '—',
      tagEmbedded: 'embedded',
      tagLoose: 'loose',
      tagForced: 'forced',
      tagSdh: 'Hearing impaired',
      moreSubtitles_one: '+{{count, number}}',
      moreSubtitles_other: '+{{count, number}}',
      disabledTitle: 'Radarr is off',
      disabledBody: 'Enable Radarr in Settings → Integrations to view your movies.',
      errorTitle: 'Could not reach Radarr',
      emptyTitle: 'No movies in Radarr',
      emptyBody: 'Movies added in Radarr appear here with their subtitle coverage.',
      noMatchTitle: 'No movies match',
      noMatchBody: 'No movies match your search or active filter.',
      loading: 'Loading movies from Radarr…'
    },
    seriesDetail: {
      backToSeries: 'Back to Series',
      loading: 'Loading series details from Sonarr…',
      errorTitle: 'Could not load series from Sonarr',
      invalidIdTitle: 'Series not found',
      invalidIdBody: 'This series ID is invalid.',
      seasonsCount_one: '<data>1</data> season',
      seasonsCount_other: '<data>{{count, number}}</data> seasons',
      episodesWithFile_one: '<data>1</data> episode with file',
      episodesWithFile_other: '<data>{{count, number}}</data> episodes with file',
      coverageFor: 'Coverage in {{lang}}:',
      coverageGeneric: 'Coverage:',
      coverageValue:
        '<data>{{covered, number}}/{{total, number}}</data> episodes (<data>{{pct, number}}%</data>)',
      forcedExcludedNote: 'Forced subtitles do not count toward coverage.',
      unreadableFoldersNote_one:
        '<data>1</data> folder could not be read; loose subtitles there were skipped.',
      unreadableFoldersNote_other:
        '<data>{{count, number}}</data> folders could not be read; loose subtitles there were skipped.',
      selectedNone: 'No episodes selected',
      selectedCount_one: '<data>1</data> episode selected',
      selectedCount_other: '<data>{{count, number}}</data> episodes selected',
      clearSelection: 'Clear',
      translateSelected: 'Translate selected',
      translateEpisode: 'Translate',
      noEpisodesTitle: 'No episodes with files',
      noEpisodesBody: 'Sonarr has not recorded any downloaded episode files for this series yet.',
      seasonTitle: 'Season {{num, number}}',
      seasonSpecials: 'Specials',
      seasonSelectLabel: 'Select all episodes in {{season}}',
      seasonStatsWithLang:
        '<data>{{total, number}}</data> with file · <data>{{covered, number}}/{{total, number}}</data> in <data>{{lang}}</data>',
      seasonStats: '<data>{{total, number}}</data> with file',
      seasonComplete: 'Complete',
      seasonMissing_one: 'Missing {{count, number}}',
      seasonMissing_other: 'Missing {{count, number}}',
      audioLabel: 'Audio',
      unknownLang: '—',
      embedded: 'embedded',
      loose: 'loose',
      forced: 'forced',
      sdh: 'Hearing impaired',
      probingTag: 'Reading the video…',
      tagTitleLoose: 'Translate from this loose subtitle',
      tagTitleEmbedded: 'Read this video and translate this track',
      fileNotFoundTitle: 'File not found on this computer',
      fileNotFoundDesc: 'The path returned by Sonarr does not exist. Fix the path mapping.',
      folderUnreadableWarning: 'Could not read folder to check loose subtitles.',
      legendLabel: 'Tags:',
      legendTarget: 'target language ({{lang}})',
      legendTargetGeneric: 'target language',
      legendEmbedded: 'embedded in video',
      legendLoose: 'loose file in folder',
      legendForced: 'forced (excluded from coverage)'
    },
    movieDetail: {
      backToMovies: 'Back to Movies',
      loading: 'Loading movie details from Radarr…',
      errorTitle: 'Could not load movie from Radarr',
      invalidIdTitle: 'Movie not found',
      invalidIdBody: 'This movie ID is invalid.',
      coverageOkWithLang: 'Has {{lang}} subtitle',
      coverageOkGeneric: 'Has subtitle in the target language',
      coverageMissingWithLang: 'Missing full {{lang}} subtitle',
      coverageMissingGeneric: 'Missing full subtitle in the target language',
      coverageNoFile: 'No file recorded in Radarr',
      forcedOnly: 'forced only',
      fileHeading: 'Movie file',
      translate: 'Translate',
      noFileTitle: 'No movie file',
      noFileBody: 'Radarr has not recorded a downloaded file for this movie yet.',
      noSubtitles: 'No subtitles found',
      fileNotFoundDesc: 'The path returned by Radarr does not exist. Fix the path mapping.'
    }
  }
}
