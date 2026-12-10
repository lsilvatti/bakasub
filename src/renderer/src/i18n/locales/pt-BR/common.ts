import type { LocaleShape } from '../../locale-shape'
import type { common as en } from '../en/common'

export const common: LocaleShape<typeof en> = {
  appName: 'BakaSub',
  nav: {
    library: 'Biblioteca',
    work: 'Ferramentas',
    manage: 'Gerenciar',
    menu: 'Navegação',
    openMenu: 'Abrir menu',
    translate: 'Traduzir',
    series: 'Séries',
    movies: 'Filmes',
    extract: 'Extrair',
    mux: 'Mux',
    queue: 'Fila',
    presets: 'Presets',
    models: 'Modelos',
    settings: 'Configurações',
    needsYou_one: '{{count, number}} pendente',
    needsYou_other: '{{count, number}} pendentes'
  },
  status: {
    reconnecting: 'Reconectando ao servidor…',
    running_one: '{{count, number}} em andamento',
    running_other: '{{count, number}} em andamento',
    awaiting_one: '{{count, number}} aguarda confirmação',
    awaiting_other: '{{count, number}} aguardam confirmação',
    tools: { missing: 'Faltam ferramentas de vídeo', versions: 'Ferramentas de vídeo' },
    apiKey: { missing: 'Sem chave de API' },
    tmdb: { missing: 'TMDB desligado' },
    version: 'v{{version}}',
    update: 'atualização disponível',
    cooldown: 'Limite de requisições · {{seconds}} s',
    sessionCost: 'US$ {{value}} nesta sessão'
  },
  pages: {
    translate: { title: 'Traduzir um arquivo' },
    series: { title: 'Séries' },
    movies: { title: 'Filmes' },
    extract: { title: 'Extrair legendas' },
    mux: { title: 'Adicionar legendas a um vídeo' },
    queue: { title: 'Fila' },
    presets: { title: 'Presets' },
    models: { title: 'Modelos' },
    logs: { title: 'Logs' },
    settings: { title: 'Configurações' },
    notBuilt: 'Esta tela ainda não foi construída.'
  },
  actions: {
    cancel: 'Cancelar',
    close: 'Fechar',
    save: 'Salvar',
    retry: 'Tentar de novo',
    reload: 'Recarregar o BakaSub',
    back: 'Voltar'
  },
  boundary: {
    title: 'Algo deu errado nesta tela',
    body: 'O erro foi salvo no log. Tente de novo ou recarregue o BakaSub.'
  },
  guides: {
    'openrouter-key': 'Como conseguir uma chave do OpenRouter',
    'openrouter-limits': 'Limites, esperas e novas tentativas',
    'tmdb-key': 'Como conseguir uma chave do TMDB',
    'opensubtitles-key': 'Como conseguir uma chave de API do OpenSubtitles',
    'choosing-models': 'Como escolher um modelo',
    openExternal: 'Abre no navegador'
  },
  wait: {
    'rate-limit': 'Aguardando o limite de requisições',
    cooldown: 'Pausado após limite de requisições',
    backoff: 'Tentando de novo',
    in: '{{label}} · {{seconds}} s'
  },
  keyForm: {
    saved: 'Chave salva',
    notSet: 'Nenhuma chave ainda',
    replace: 'Trocar chave',
    remove: 'Remover chave',
    save: 'Conferir e salvar',
    checking: 'Conferindo…',
    howTo: 'Como conseguir',
    noKeyring:
      'Seu sistema não tem cofre de senhas. A chave fica salva sem proteção na sua conta de usuário.'
  },
  models: {
    search: 'Buscar modelos',
    empty: 'Nenhum modelo encontrado.',
    offline: 'Sem acesso ao OpenRouter. Mostrando a lista salva.',
    loading: 'Carregando modelos do OpenRouter…',
    loadFailed: 'Não foi possível carregar a lista de modelos.',
    favorite: 'Adicionar aos favoritos',
    unfavorite: 'Remover dos favoritos',
    makeDefault: 'Tornar padrão',
    default: 'Padrão',
    free: 'Grátis',
    dynamicPrice: 'Preço variável',
    perMillion: '${{input}} entrada · ${{output}} saída por 1M tokens',
    perEpisode: '≈ {{cost}} por episódio de {{minutes}} min',
    perEpisodeUnder: 'Menos de {{cost}} por episódio de {{minutes}} min',
    recommendedTitle: 'Recomendados para legendas',
    allTitle: 'Todos os modelos',
    showAll: 'Ver todos os modelos',
    showRecommended: 'Voltar aos recomendados',
    filters: 'Filtros',
    moderated: 'Moderado',
    moderatedHint: 'O provedor filtra conteúdo, e algumas falas podem ficar sem tradução.',
    sort: {
      label: 'Ordenar',
      catalog: 'Ordem do OpenRouter',
      'price-asc': 'Mais baratos primeiro',
      'price-desc': 'Mais caros primeiro',
      'context-desc': 'Maior contexto primeiro'
    },
    price: {
      label: 'Preço por 1M tokens (entrada e saída)',
      min: 'Preço mínimo',
      max: 'Preço máximo'
    },
    family: 'Provedor',
    allFamilies: 'Todos os provedores',
    filter: {
      freeOnly: 'Só grátis',
      jsonOnly: 'Formatação confiável',
      hideModerated: 'Sem moderação',
      favoritesOnly: 'Só favoritos'
    },
    shown: '{{shown, number}} de {{total, number}}',
    favoritesOnly: 'Só favoritos',
    favoritesCount_one: '{{count, number}} favorito',
    favoritesCount_other: '{{count, number}} favoritos'
  },
  languages: {
    search: 'Buscar idiomas',
    empty: 'Nenhum idioma encontrado.',
    makeDefault: 'Tornar padrão',
    default: 'Padrão',
    selectedCount_one: '{{count, number}} idioma',
    selectedCount_other: '{{count, number}} idiomas'
  },
  welcome: {
    title: 'Configuração inicial',
    next: 'Continuar',
    finish: 'Começar a traduzir',
    steps: {
      key: 'Chave do OpenRouter',
      defaults: 'Padrões',
      tools: 'Ferramentas de vídeo'
    },
    key: {
      heading: 'Conecte sua conta do OpenRouter',
      body: 'O BakaSub traduz pelo OpenRouter. Cole sua chave de API, que é conferida e guardada criptografada neste computador.',
      label: 'Chave de API do OpenRouter'
    },
    defaults: {
      heading: 'Confirme seus padrões',
      body: 'O BakaSub escolheu um modelo e um idioma para você. Dá para mudar os dois depois em Modelos e Configurações → Tradução.',
      model: 'Modelo',
      language: 'Traduzir para',
      change: 'Trocar',
      none: 'Não escolhido',
      needModel: 'Adicione um modelo aos favoritos para continuar.',
      needLanguage: 'Escolha um idioma para continuar.'
    },
    tools: {
      heading: 'Ferramentas de vídeo',
      body: 'O mkvtoolnix lê vídeos e embute legendas neles. Baixe por aqui ou instale no seu sistema. O ffmpeg só é necessário para extrair legendas de MP4. Arquivos de legenda funcionam sem eles.',
      ready: 'As ferramentas de vídeo necessárias estão prontas.',
      source: {
        system: 'Do sistema',
        downloaded: 'Baixada pelo BakaSub'
      },
      install: 'Instalar ferramentas',
      installing: 'Instalando…',
      declined: 'Instalação cancelada. Você pode instalar depois em Configurações.',
      offline: 'A lista de ferramentas não foi atualizada. Sem conexão, a instalação pode falhar.',
      ffmpeg: {
        option: 'Incluir o ffmpeg',
        hint: 'Só é necessário para extrair legendas de vídeos MP4.'
      },
      confirm: {
        title: 'Baixar as ferramentas de vídeo?',
        body: 'Cada arquivo passa por verificação de integridade antes de ser instalado.',
        tool: 'Ferramenta',
        version: 'Versão',
        from: 'Origem',
        folder: 'Instaladas em',
        accept: 'Baixar e instalar'
      },
      phase: {
        downloading: 'Baixando',
        extracting: 'Descompactando',
        probing: 'Verificando',
        done: 'Instalada'
      },
      state: {
        ok: 'Instalada',
        missing: 'Não instalada',
        outdated: 'Atualização disponível',
        unsupported: 'Indisponível para este sistema',
        optional: 'Opcional'
      }
    },
    tmdb: {
      label: 'Chave do TMDB'
    }
  },
  tmdbInvite: {
    heading: 'Primeira tradução concluída',
    body: 'Com uma chave grátis do TMDB, o BakaSub reconhece a obra e envia a sinopse à IA, o que melhora nomes e tom.',
    add: 'Adicionar chave do TMDB',
    later: 'Agora não'
  },
  videoTools: {
    lost: {
      'not-found': '{{name}} não foi encontrado em {{path}}.',
      'not-running': '{{name}} em {{path}} não roda mais.',
      'too-old':
        '{{name}} em {{path}} está na versão {{version}}. O BakaSub precisa da {{minimum}} ou mais nova.'
    }
  },
  translate: {
    steps: { file: 'Arquivo', track: 'Faixa', preset: 'Preset e contexto', output: 'Saída' },
    stepsLabel: 'Passos',
    fileChanged: 'O arquivo mudou. Revise os próximos passos.',
    summary: {
      title: 'Resumo',
      file: 'Arquivo',
      track: 'Faixa',
      preset: 'Preset',
      model: 'Modelo',
      language: 'Para',
      media: 'Mídia',
      mediaOff: 'Não incluída',
      output: 'Saída',
      empty: 'Escolha um arquivo para começar.',
      change: 'Trocar',
      edit: 'Editar {{step}}',
      count_one: '{{count, number}} escolha',
      count_other: '{{count, number}} escolhas'
    },
    existing: {
      title: 'Já existe uma legenda em {{language}}',
      track: 'Este vídeo já tem uma faixa em {{language}} ({{name}}). Traduzir mesmo assim?',
      file: 'O nome do arquivo indica que esta legenda já está em {{language}}. Traduzir mesmo assim?',
      go: 'Traduzir mesmo assim',
      inline: 'Já tem legenda em {{language}}'
    },
    next: 'Continuar',
    back: 'Voltar',
    start: 'Estimar custo',
    startNow: 'Traduzir',
    starting: 'Preparando…',
    another: 'Traduzir outro arquivo',
    file: {
      heading: 'Escolha o que traduzir',
      body: 'Um vídeo (.mkv, .mp4) ou um arquivo de legenda (.srt, .ass, .ssa, .vtt).',
      drop: 'Solte um arquivo aqui',
      or: 'ou',
      browse: 'Procurar arquivos',
      unsupported: 'Tipo de arquivo não aceito. Use .mkv, .mp4, .srt, .ass, .ssa ou .vtt.',
      video: 'Vídeo',
      subtitle: 'Arquivo de legenda',
      change: 'Escolher outro arquivo'
    },
    track: {
      heading: 'Escolha a faixa de legenda',
      loading: 'Lendo as faixas…',
      none: 'Este vídeo não tem faixas de legenda traduzíveis.',
      noneEmpty: 'Este vídeo não tem faixas de legenda.',
      noneImage:
        'Este vídeo só tem legendas em imagem (PGS, VobSub), que não podem ser traduzidas. Use um arquivo de legenda externo.',
      events_one: '{{count, number}} fala',
      events_other: '{{count, number}} falas',
      default: 'Padrão',
      forced: 'Forçada',
      sdh: 'Para surdos',
      origin: { embedded: 'No vídeo', folder: 'Arquivo na pasta' },
      imageBased: 'Legendas em imagem não são aceitas',
      noParser: 'Formato não aceito',
      unknownLang: 'Idioma desconhecido'
    },
    external: {
      other: 'Usar outra legenda',
      body: 'Traduza um arquivo de legenda em vez das faixas do vídeo.',
      bodyNone: 'Use um arquivo de legenda seu ou busque um no OpenSubtitles.',
      file: 'Escolher arquivo de legenda',
      search: 'Buscar no OpenSubtitles',
      remove: 'Remover esta legenda',
      origin: { file: 'Seu arquivo', opensubtitles: 'OpenSubtitles', folder: 'Arquivo na pasta' }
    },
    preset: {
      heading: 'Como traduzir',
      suggested: {
        anime: 'Sugerido: animação japonesa no TMDB',
        movie: 'Sugerido: filme no TMDB',
        series: 'Sugerido: série no TMDB',
        documentary: 'Sugerido: documentário no TMDB'
      },
      suggestedByName: 'Sugerido para este tipo de mídia',
      useSuggestion: 'Voltar à sugestão ({{preset}})',
      noSuggestion: 'Sem obra do TMDB. Usando o preset padrão.',
      preset: 'Preset',
      builtin: 'Do BakaSub',
      temperature: 'Fidelidade',
      mediaType: 'Tipo de mídia',
      glossary_one: '{{count, number}} entrada no glossário',
      glossary_other: '{{count, number}} entradas no glossário',
      noGlossary: 'Sem glossário',
      style: 'Estilo',
      model: 'Modelo',
      language: 'Traduzir para',
      notes: 'Notas para a IA (opcional)',
      notesCount: '{{used, number}}/{{max, number}}',
      notesTooLong: 'Longo demais: {{used, number}}/{{max, number}} caracteres.',
      notesPlaceholder:
        'ex.: Mira é uma maga elfa que fala de modo formal. Mantenha honoríficos como -san.'
    },
    output: {
      heading: 'Saída',
      setDefault: 'Tornar a legenda traduzida a faixa padrão',
      keepOriginal: 'Manter as legendas originais no vídeo',
      includeOriginal: 'Incluir também a legenda original no vídeo',
      mode: {
        label: 'O que salvar',
        mux: 'Embutir no vídeo',
        muxHint:
          'A tradução vira uma faixa do próprio vídeo. De um MP4, sai um MKV na mesma pasta.',
        subtitle: 'Só o arquivo de legenda',
        subtitleHint:
          'Um arquivo separado, com o nome do vídeo, na mesma pasta dele. O player carrega sozinho e o vídeo fica como está.',
        both: 'Vídeo e arquivo de legenda',
        bothHint: 'Embute no vídeo e também salva o arquivo separado.'
      },
      more: 'Mais opções',
      sum: {
        setDefault: 'legenda traduzida como padrão',
        keepOriginal: 'mantém as legendas originais',
        dropOriginal: 'apaga as legendas originais',
        includeOriginal: 'inclui a legenda original',
        none: 'Nenhuma ativa'
      },
      previewLabel: 'Arquivos que serão gravados',
      preview_one: 'Será salvo como',
      preview_other: 'Serão salvos como',
      previewExample: 'Exemplo, a partir do primeiro arquivo',
      dropsOriginal: 'As legendas que já estão no vídeo são apagadas do arquivo.'
    }
  },
  cleanup: {
    title: 'Limpeza da legenda',
    intro:
      'Salva como padrão. Aplicada antes da estimativa de custo; o arquivo de origem não muda.',
    line: 'Limpeza: {{value}}',
    lineUnsupported: 'Limpeza: indisponível para legendas ASS e SSA',
    change: 'Alterar',
    close: 'Pronto',
    short: {
      none: 'nenhuma',
      hearingImpaired: 'remover descrições para surdos',
      hearingImpairedLyrics: 'remover descrições para surdos, manter letras',
      removeTags: 'remover tags de estilo',
      removeEmoji: 'remover emojis'
    },
    unsupported: 'Indisponível para legendas ASS e SSA, para preservar o posicionamento.',
    mixed: 'Arquivos ASS e SSA não são alterados.',
    hearingImpaired: 'Remover descrições para surdos',
    hearingImpairedHint:
      'Remove tudo entre [colchetes] e (parênteses), mesmo que seja fala, e rótulos como JOÃO:',
    keepLyrics: 'Manter letras de música',
    removeTags: 'Remover tags de estilo',
    removeTagsHint: 'Saem itálico, cores e fontes. As tags de posição ficam.',
    removeEmoji: 'Remover emojis'
  },
  choose: {
    toMany: 'Selecionar vários arquivos',
    toSingle: 'Traduzir um arquivo só',
    toSingleExtract: 'Extrair de um arquivo só',
    toSingleMux: 'Embutir em um vídeo só'
  },
  batch: {
    title: 'Traduzir vários arquivos',
    steps: {
      files: 'Arquivos',
      tracks: 'Faixas',
      works: 'Obras',
      preset: 'Preset e contexto',
      output: 'Saída'
    },
    review: {
      noEstimate: 'Estimativa indisponível',
      nothing: 'Tudo em cache',
      empty: 'Nada a enviar',
      dynamic: 'Preço variável',
      quota: 'A cota diária do modelo grátis pode não bastar para todos os arquivos.',
      pending_one:
        '{{count, number}} arquivo ainda em preparação. Ele aparece aqui, e dá para confirmar, quando a estimativa ficar pronta.',
      pending_other:
        '{{count, number}} arquivos ainda em preparação. Eles aparecem aqui, e dá para confirmar, quando as estimativas ficarem prontas.'
    },
    files: {
      heading: 'Escolha os arquivos',
      body: 'Uma pasta ou vários arquivos, com vídeos (.mkv, .mp4) ou legendas (.srt, .ass, .ssa, .vtt).',
      drop: 'Arraste os arquivos para cá ou escolha uma pasta',
      folder: 'Escolher pasta',
      files: 'Escolher arquivos',
      recursive: 'Incluir subpastas',
      fromFolder: 'Pasta <path>{{path}}</path>',
      fromFolderRecursive: 'Pasta <path>{{path}}</path>, com subpastas',
      fromFiles_one: '{{count, number}} arquivo',
      fromFiles_other: '{{count, number}} arquivos',
      reading: 'Lendo os arquivos…',
      oneWork: '1 obra reconhecida:',
      change: 'Trocar',
      changeWork: 'Alterar obra ou episódios',
      identifying: 'Reconhecendo as obras no TMDB…',
      none: 'Nenhum vídeo (.mkv, .mp4) ou legenda foi encontrado.',
      truncated: 'Há mais de 2.000 arquivos, e só os primeiros foram listados.',
      reason: {
        relative: 'caminho inválido',
        'not-found': 'não encontrado',
        'not-a-file': 'não é um arquivo',
        'not-a-directory': 'não é uma pasta',
        extension: 'tipo de arquivo não aceito',
        unreadable: 'sem permissão de leitura',
        'not-writable': 'sem permissão de escrita',
        'too-large': 'grande demais',
        unknown: 'não pôde ser lido'
      },
      rejected_one: '{{count, number}} arquivo foi recusado:',
      rejected_other: '{{count, number}} arquivos foram recusados:',
      both: 'Esta pasta tem vídeos e legendas. Traduzir:',
      videos_one: 'Vídeo ({{count, number}})',
      videos_other: 'Vídeos ({{count, number}})',
      subtitles_one: 'Legenda ({{count, number}})',
      subtitles_other: 'Legendas ({{count, number}})'
    },
    status: {
      ready_one: '{{count, number}} pronto',
      ready_other: '{{count, number}} prontos',
      attention_one: '{{count, number}} pendente',
      attention_other: '{{count, number}} pendentes',
      out_one: '{{count, number}} fica de fora',
      out_other: '{{count, number}} ficam de fora',
      works_one: '{{count, number}} obra reconhecida',
      works_other: '{{count, number}} obras reconhecidas'
    },
    problem: {
      'no-subtitle-track': 'Sem legendas',
      'no-supported-track': 'Só legendas em imagem (PGS, VobSub)',
      'mp4-no-text': 'MP4 sem legenda de texto',
      'probe-failed': 'Não foi possível ler o arquivo',
      'no-track': 'Escolha uma faixa',
      'odd-track': 'Faixa diferente das outras da obra',
      'no-episode': 'Episódio não reconhecido'
    },
    issues: {
      title_one: 'Pendente ({{count, number}})',
      title_other: 'Pendentes ({{count, number}})',
      leaveOut: 'Deixar de fora',
      include: 'Incluir',
      out_one: '{{count, number}} fica de fora',
      out_other: '{{count, number}} ficam de fora',
      byYou: 'Deixado de fora por você',
      previousOutput: 'Parece uma tradução anterior (o original está no lote)',
      noSourceHint:
        'Vídeos sem legenda de texto e sem arquivo de legenda ao lado ficam de fora. Traduza cada um sozinho para buscar no OpenSubtitles ou escolher um arquivo.'
    },
    tracks: {
      heading: 'Confira as faixas de legenda',
      body: 'Escolhidas pelos idiomas de “Traduzir de”, entre as faixas do vídeo e os arquivos de legenda ao lado dele. Troque a faixa de uma obra inteira ou de um arquivo só.',
      workTrack: 'Faixa da obra inteira',
      pick: 'Escolha a faixa',
      different_one: '{{count, number}} diferente',
      different_other: '{{count, number}} diferentes',
      noLanguage: 'Sem idioma',
      image: 'imagem',
      loose: 'Legenda solta',
      forced: 'forçada',
      sdh: 'SDH',
      inVideo: 'No vídeo',
      nextToVideo: 'Ao lado do vídeo'
    },
    works: {
      heading: 'Confira as obras',
      body: 'Os arquivos são agrupados pela obra reconhecida no nome; mova arquivos ou junte obras se um grupo estiver errado.',
      regroup: 'Reagrupar automaticamente',
      name: 'Nome da obra',
      manual: 'Manual',
      tmdb: 'Obra no TMDB',
      series: 'Série',
      movie: 'Filme',
      notFound: 'Não encontrada no TMDB',
      mergeInto: 'Juntar com…',
      moveTo: 'Mover para…',
      newWork: 'Nova obra',
      season: 'Temporada',
      episode: 'Episódio',
      files_one: '{{count, number}} arquivo',
      files_other: '{{count, number}} arquivos'
    },
    preset: {
      heading: 'Como traduzir cada obra',
      body: 'O preset de cada obra é sugerido pelo TMDB. Modelo, idioma e notas seguem o padrão do lote, exceto nas obras personalizadas.',
      defaults: 'Modelo, idioma e notas do lote',
      defaultsHint: 'Usados pelas obras não personalizadas',
      modelLang: 'Modelo, idioma e notas',
      useDefaults: 'Usar o padrão do lote',
      customize: 'Personalizar esta obra',
      customized: 'Personalizada',
      usesDefaults: 'Padrão do lote',
      notes: 'Notas desta obra (opcional)',
      includeMedia: 'Enviar título, gêneros e sinopse (e a do episódio) para a IA',
      withMedia: 'com sinopse',
      withoutMedia: 'sem sinopse',
      noMedia: 'Sem obra do TMDB, só as notas vão como contexto. Escolha a obra em Obras.'
    },
    output: {
      heading: 'Saída',
      review: 'Revisão'
    },
    summary: {
      title: 'Resumo',
      source: 'Origem',
      files: 'Arquivos',
      tracks: 'Faixas',
      tracksValue: 'Por obra, por “Traduzir de”',
      works: 'Obras',
      worksOne_one: '{{name}} · {{count, number}} episódio',
      worksOne_other: '{{name}} · {{count, number}} episódios',
      preset: 'Preset',
      customized_one: '{{preset}} · {{count, number}} obra personalizada',
      customized_other: '{{preset}} · {{count, number}} obras personalizadas',
      model: 'Modelo',
      language: 'Para',
      output: 'Saída',
      write: 'Gravar',
      included_one: '{{count, number}} incluído',
      included_other: '{{count, number}} incluídos',
      includedOut_one: '{{count, number}} incluído · {{out, number}} de fora',
      includedOut_other: '{{count, number}} incluídos · {{out, number}} de fora',
      none: '—',
      empty: 'Escolha uma pasta ou arquivos para começar.'
    },
    start_one: 'Traduzir {{count, number}} arquivo',
    start_other: 'Traduzir {{count, number}} arquivos',
    starting: 'Criando…',
    detail: {
      label: 'Lote',
      progress_one: '{{done, number}} de {{count, number}} concluído',
      progress_other: '{{done, number}} de {{count, number}} concluídos',
      confirmAll: 'Traduzir todos',
      generateAll: 'Gerar legendas',
      cancelAll: 'Cancelar todos',
      retryFailed_one: 'Tentar de novo o arquivo que falhou',
      retryFailed_other: 'Tentar de novo os {{count, number}} que falharam',
      openQueue: 'Abrir na fila',
      another: 'Traduzir outros arquivos',
      files: 'Arquivos',
      phase: {
        review: 'Preparando os arquivos e estimando o custo…',
        awaiting: 'Aguardando você confirmar o custo.',
        run: 'Traduzindo…',
        done: 'Lote concluído.',
        cancelled: 'Lote cancelado.'
      },
      count: {
        estimating_one: '{{count, number}} em preparação',
        estimating_other: '{{count, number}} em preparação',
        awaiting_one: '{{count, number}} aguardando você',
        awaiting_other: '{{count, number}} aguardando você',
        translating_one: '{{count, number}} traduzindo',
        translating_other: '{{count, number}} traduzindo',
        failed_one: '{{count, number}} com falha',
        failed_other: '{{count, number}} com falha',
        cancelled_one: '{{count, number}} cancelado',
        cancelled_other: '{{count, number}} cancelados'
      }
    }
  },
  jobs: {
    step: {
      probe: 'Lendo o vídeo',
      extract: 'Extraindo a legenda',
      preflight: 'Estimando o custo',
      translate: 'Traduzindo',
      validate: 'Conferindo o resultado',
      write: 'Salvando a legenda',
      mux: 'Embutindo a legenda no vídeo'
    },
    status: {
      queued: 'Aguardando na fila',
      running: 'Em andamento',
      'awaiting-confirmation': 'Aguardando sua confirmação',
      completed: 'Concluída',
      'completed-with-warnings': 'Concluída, com avisos',
      failed: 'Falhou',
      cancelled: 'Cancelada',
      interrupted: 'Interrompida quando o BakaSub fechou'
    },
    lines_one: '{{done, number}} de {{count, number}} fala',
    lines_other: '{{done, number}} de {{count, number}} falas',
    cached_one: '{{count, number}} do cache',
    cached_other: '{{count, number}} do cache',
    progressLabel: 'Andamento da tradução',
    eta: {
      lessThanMinute: 'menos de 1 min',
      minutes_one: 'cerca de {{count, number}} min',
      minutes_other: 'cerca de {{count, number}} min',
      hours: 'cerca de {{hours, number}} h {{minutes, number}} min',
      hoursOnly: 'cerca de {{hours, number}} h'
    },
    cost: 'US$ {{value}} até agora',
    confirm: 'Traduzir',
    cancel: 'Cancelar tarefa',
    cancelHint: 'Alguns provedores continuam gerando (e cobrando) a requisição já em andamento.',
    retry: 'Tentar de novo',
    memory: {
      option: 'Ignorar o cache',
      off: 'Falas que já estão no cache são reaproveitadas sem custo.',
      on: 'Todas as falas vão de novo para a IA, e as novas traduções substituem as do cache.',
      skipped: 'Sem cache'
    },
    details: 'Detalhes',
    openQueue: 'Abrir na fila',
    logs: 'Ver logs',
    taskLogs: {
      title: 'Logs da tarefa',
      level: 'Nível',
      levels: { warn: 'Avisos e erros', all: 'Tudo' },
      export: 'Exportar logs desta tarefa',
      emptyWarn: 'Nenhum aviso ou erro nesta tarefa.',
      emptyAll: 'Nenhuma linha de log para esta tarefa.',
      discarded: 'O log completo desta tarefa foi removido para liberar espaço.',
      kept: 'Só os avisos e erros foram guardados.',
      keptTruncated: 'Só os avisos e erros mais recentes foram guardados.',
      none: 'Ela não teve avisos nem erros.'
    },
    reveal: 'Mostrar na pasta',
    deleteFromHistory: 'Excluir do histórico',
    removeHint: 'Tira esta tarefa da Fila. Ela continua no Histórico.',
    revealMissing_one: 'O arquivo não está mais em {{paths}}. Foi apagado ou movido.',
    revealMissing_other: 'Estes arquivos não estão mais lá: {{paths}}. Foram apagados ou movidos.',
    subtitleFile: 'Legenda salva em',
    outputs: 'Salvo em',
    finalCost: 'Custo: US$ {{value}}',
    costIncomplete: 'Não foi possível determinar todo o custo das requisições interrompidas.',
    costCompare: {
      line: 'Custou {{actual}}',
      lineEstimated: 'Custou {{actual}} · estimado {{range}}',
      lineSoFar: 'Custo até aqui {{actual}}',
      actualPartial: 'pelo menos US$ {{value}}',
      nothingSent: 'Nada foi enviado à IA, então nada foi cobrado.',
      below: '{{pct}}% abaixo da estimativa',
      belowNoPct: 'abaixo da estimativa',
      above: '{{pct}}% acima da estimativa',
      aboveNoPct: 'acima da estimativa',
      free: 'Modelo grátis. Nada foi cobrado.',
      partial: 'Valor parcial. Algumas requisições interrompidas não informaram o custo.',
      approximate: 'Estimativa aproximada, porque este modelo conta tokens de outro jeito.'
    },
    retryLines_one: 'Tentar esta fala de novo',
    retryLines_other: 'Tentar estas {{count, number}} falas de novo',
    lineRetry_one: 'Nova tentativa: {{translated, number}} de {{count, number}} fala traduzida',
    lineRetry_other: 'Nova tentativa: {{translated, number}} de {{count, number}} falas traduzidas',
    untranslated_one: '{{count, number}} fala ficou no idioma original',
    untranslated_other: '{{count, number}} falas ficaram no idioma original',
    noExcerpt: 'Fala nº {{id}} (texto não registrado nesta tarefa)',
    warnings: 'Avisos',
    warning: {
      freeQuota_one:
        'Precisava de ~{{count, number}} requisição grátis, e restavam {{remaining, number}} no dia.',
      freeQuota_other:
        'Precisava de ~{{count, number}} requisições grátis, e restavam {{remaining, number}} no dia.',
      mediaNotSent: 'Os detalhes do TMDB não foram enviados à IA.',
      onlyNotes: 'Só as suas notas foram para a IA, sem os detalhes do TMDB.',
      autoFixed: 'Problemas corrigidos no arquivo salvo: {{list}}.',
      outputMode:
        '{{model}} não aceitou o formato mais seguro. Confira se alguma fala ficou sem tradução.',
      tool: 'mkvtoolnix: {{message}}'
    },
    remove: 'Remover',
    kind: {
      extract: 'Extração',
      translate: 'Tradução',
      mux: 'Embutir',
      pipeline: 'Tradução de vídeo'
    },
    batch: 'Lote',
    setup: {
      title: 'Configuração da tradução',
      model: 'Modelo',
      preset: 'Preset',
      languages: 'Idiomas',
      autoSource: 'Detectado automaticamente',
      notRecorded: 'Não registrado'
    },
    attempt: 'tentativa {{n}}',
    hint: {
      dailyLimit: 'O limite volta às {{time}} (00:00 UTC). Para não esperar, use um modelo pago.',
      credits: 'Adicionar créditos no OpenRouter',
      privacy: 'Abrir as configurações de privacidade do OpenRouter',
      sidecar: 'Instalar ferramentas',
      toolsNotice: 'O aviso no topo diz o que aconteceu.',
      interrupted: 'Tentar de novo retoma da etapa em que parou.'
    }
  },
  queue: {
    new: 'Nova tradução',
    clearDone: 'Remover finalizadas',
    clearDoneHint:
      'Tira da Fila as tarefas concluídas e canceladas. Elas continuam no Histórico. As que falharam ou foram interrompidas ficam na Fila.',
    cleared_one: '{{count, number}} tarefa removida da Fila. Ela continua no Histórico.',
    cleared_other: '{{count, number}} tarefas removidas da Fila. Elas continuam no Histórico.',
    view: { label: 'Fila ou Histórico', queue: 'Fila', history: 'Histórico' },
    filters: { all: 'Todas', active: 'Ativas', attention: 'Atenção', done: 'Concluídas' },
    empty: {
      all: 'Nenhuma tarefa ainda. Traduza um arquivo para vê-la aqui.',
      active: 'Nada em andamento. Troque o filtro ou traduza um arquivo.',
      attention: 'Nada precisa da sua atenção. Troque o filtro para ver outras tarefas.',
      done: 'Nenhuma tarefa concluída. Troque o filtro ou traduza um arquivo.'
    },
    select: 'Selecione uma tarefa para ver os detalhes.',
    pill: {
      queued: 'Na fila',
      running: 'Em andamento',
      'awaiting-confirmation': 'Confirmar',
      completed: 'Concluída',
      'completed-with-warnings': 'Avisos',
      failed: 'Falhou',
      cancelled: 'Cancelada',
      interrupted: 'Interrompida'
    },
    list: 'Tarefas',
    detail: 'Detalhes da tarefa',
    showAll_one: 'Ver o arquivo',
    showAll_other: 'Ver os {{count, number}} arquivos',
    batchAwaiting_one: '{{count, number}} para confirmar',
    batchAwaiting_other: '{{count, number}} para confirmar',
    viewCost: 'Ver custo',
    columns: {
      episode: 'Episódio',
      status: 'Status',
      lines: 'Falas',
      cost: 'Custo',
      time: 'Tempo',
      when: 'Data'
    }
  },
  history: {
    list: 'Tarefas terminadas',
    statusLabel: 'Resultado',
    status: {
      all: 'Todas',
      completed: 'Concluídas',
      'completed-with-warnings': 'Com avisos',
      failed: 'Falhou',
      cancelled: 'Canceladas'
    },
    search: 'Buscar no Histórico',
    searchPlaceholder: 'Arquivo ou obra',
    loading: 'Carregando o Histórico…',
    empty: 'O Histórico está vazio. As tarefas que terminam aparecem aqui.',
    noMatch: 'Nenhuma tarefa encontrada. Mude a busca ou o resultado.',
    shown: 'Mostrando {{shown, number}} de {{total, number}}',
    more: 'Mostrar mais',
    deleted: 'Tarefa excluída do Histórico.',
    confirm: {
      title: 'Tem certeza que quer excluir?',
      one: 'Esta tarefa será excluída do Histórico:',
      permanent: 'Não dá para desfazer. As tarefas excluídas deixam de contar nas estatísticas.',
      delete: 'Excluir'
    }
  },
  lineCount: {
    list: {
      file: 'Falas no arquivo',
      removed: 'Removidas pela limpeza',
      skipped: 'Sem texto',
      untranslated: 'Mantidas no original',
      cached: 'Do cache',
      copies: 'Repetidas',
      copiesHint: '(traduzidas uma vez)',
      toAi: 'Para a IA',
      changed_one: '{{count, number}} fala alterada pela limpeza',
      changed_other: '{{count, number}} falas alteradas pela limpeza'
    },
    inline: {
      file_one: '{{count, number}} fala no arquivo',
      file_other: '{{count, number}} falas no arquivo',
      fileUnknown: '— falas no arquivo',
      removed_one: '{{count, number}} removida pela limpeza',
      removed_other: '{{count, number}} removidas pela limpeza',
      skipped_one: '{{count, number}} sem texto',
      skipped_other: '{{count, number}} sem texto',
      untranslated_one: '{{count, number}} mantida no original',
      untranslated_other: '{{count, number}} mantidas no original',
      cached_one: '{{count, number}} do cache',
      cached_other: '{{count, number}} do cache',
      copies_one: '{{count, number}} repetida',
      copies_other: '{{count, number}} repetidas',
      toAi_one: '{{count, number}} para a IA',
      toAi_other: '{{count, number}} para a IA',
      batchRepeats_one: '{{count, number}} repetida no lote',
      batchRepeats_other: '{{count, number}} repetidas no lote',
      changed_one: '{{count, number}} alterada pela limpeza',
      changed_other: '{{count, number}} alteradas pela limpeza'
    }
  },
  preflight: {
    parts_one: '{{count, number}} requisição',
    parts_other: '{{count, number}} requisições',
    tokens: 'Tokens',
    tokensIn: '{{low}}–{{high}} de entrada',
    tokensOut: '{{low}}–{{high}} de saída',
    cost: 'Custo estimado',
    costRange: 'US$ {{low}} – {{high}}',
    free: 'Grátis',
    variable: 'Preço variável',
    variableHint: 'Só os tokens são estimados.',
    approximate: 'Aproximado, porque este modelo conta tokens de outro jeito.',
    model: 'Modelo {{model}}, preços de {{date}}',
    zero_one: 'A única fala já está traduzida. Nada vai para a IA, custo zero.',
    zero_other: 'As {{count, number}} falas já estão traduzidas. Nada vai para a IA, custo zero.',
    zeroEmpty: 'Este arquivo não tem falas para traduzir. Custo zero.',
    toAi_one: '{{count, number}} fala vai para a IA',
    toAi_other: '{{count, number}} falas vão para a IA',
    lineRetry_one: 'Só esta fala vai para a IA. O resto do arquivo fica como está.',
    lineRetry_other:
      'Só estas {{count, number}} falas vão para a IA. O resto do arquivo fica como está.',
    recalculating: 'Recalculando o custo…',
    sample: 'Uma fala do seu arquivo',
    skipCache: 'Traduzir de novo sem usar o cache',
    useCache: 'Usar o cache',
    cacheSkipped: 'Cache ignorado',
    details: 'Detalhes',
    generate: 'Gerar legenda',
    adjust: 'Voltar e ajustar',
    manageModels: 'Gerenciar modelos',
    autoSource: 'Auto',
    syncRisk:
      'Esta legenda não foi reconhecida como feita para este arquivo e pode ficar fora de sincronia. O BakaSub não ajusta o tempo.',
    quotaShort_one:
      'Precisa de ~{{count, number}} requisição grátis e restam {{remaining, number}} hoje. Se o limite acabar, o que foi traduzido fica salvo.',
    quotaShort_other:
      'Precisa de ~{{count, number}} requisições grátis e restam {{remaining, number}} hoje. Se o limite acabar, o que foi traduzido fica salvo.',
    quotaUnknown: 'Os modelos grátis têm limite diário, e não foi possível verificar quanto resta.',
    quotaOk: '{{remaining, number}} de {{limit, number}} requisições grátis restantes hoje'
  },
  promptSummary: {
    heading: 'O que a IA recebe',
    blocks: 'O que entra nas instruções',
    glossary_one: 'Glossário ({{count, number}} termo)',
    glossary_other: 'Glossário ({{count, number}} termos)',
    noGlossary: 'Sem glossário',
    style: 'Estilo do preset',
    tmdb: 'Detalhes do TMDB',
    episode: 'Sinopse do episódio',
    notes:
      'Vão com cada parte do arquivo. Fatos curtos funcionam melhor: quem são os personagens, como falam.',
    noMedia: 'Sem detalhes do TMDB',
    unavailable: 'Não foi possível buscar os detalhes do TMDB, que não serão enviados. {{reason}}',
    tokens: 'Instruções: {{value}} tokens, enviadas em cada requisição',
    show: 'Ver as instruções exatas',
    missing: 'Esta tarefa foi criada antes de o BakaSub registrar as instruções.'
  },
  termConsistency: {
    heading_one: '{{count, number}} termo traduzido de formas diferentes',
    heading_other: '{{count, number}} termos traduzidos de formas diferentes',
    hint: 'Escolha a tradução de cada termo para salvar no glossário. Os que já estão lá não aparecem.',
    builtin: '“{{name}}” é do BakaSub e não pode ser editado. Salve os termos num preset seu:',
    newName: 'Nome do novo preset',
    newDetails:
      'Tipo de mídia “{{type}}” e as instruções de estilo de “{{name}}”, mais o glossário dele.',
    create_one: 'Criar preset com {{count, number}} termo',
    create_other: 'Criar preset com {{count, number}} termos',
    created_one:
      'Preset “{{name}}” criado com {{count, number}} termo. Escolha-o nas próximas tarefas.',
    created_other:
      'Preset “{{name}}” criado com {{count, number}} termos. Escolha-o nas próximas tarefas.',
    target: 'Glossário de “{{name}}”',
    noneChosen: 'Nenhuma tradução escolhida.',
    add_one: 'Adicionar {{count, number}} termo ao glossário',
    add_other: 'Adicionar {{count, number}} termos ao glossário',
    added_one: '{{count, number}} termo adicionado a “{{name}}”',
    added_other: '{{count, number}} termos adicionados a “{{name}}”',
    presetGone: 'O preset desta tarefa (“{{name}}”) não existe mais.',
    lines_one: 'em {{count, number}} fala',
    lines_other: 'em {{count, number}} falas',
    unmatched_one: '{{count, number}} fala usou outra expressão',
    unmatched_other: '{{count, number}} falas usaram outra expressão',
    glossaryIgnored: 'Glossário diz “{{target}}”',
    kept: 'mantido como no original',
    choose: 'Usar “{{target}}” para “{{term}}”',
    skip: 'Não adicionar ao glossário',
    skipTerm: 'Não adicionar “{{term}}” ao glossário',
    dismiss: 'Dispensar',
    ignoredHeading_one: 'A IA não seguiu o glossário em {{count, number}} termo',
    ignoredHeading_other: 'A IA não seguiu o glossário em {{count, number}} termos'
  },
  fileCheck: {
    heading: 'Verificação do arquivo',
    encHeading: 'Codificação',
    enc: 'Detectada como {{name}}',
    bom: 'com assinatura UTF-8',
    conf: {
      certain: 'Certeza',
      high: 'Confiança alta',
      medium: 'Confiança média',
      low: 'Confiança baixa'
    },
    lowWarn:
      'Codificação incerta ({{name}}). Os acentos podem sair errados. Salve o arquivo como UTF-8 num editor de texto e escolha-o de novo.',
    medWarn:
      'Codificação ({{name}}) detectada com confiança média. Confira os acentos nas falas abaixo.',
    eol: {
      lf: 'quebras de linha do Unix',
      crlf: 'quebras de linha do Windows',
      cr: 'quebras de linha do Mac antigo',
      mixed: 'quebras de linha misturadas'
    },
    diagHeading: 'Avisos do arquivo',
    diagNone: 'Nenhum aviso no arquivo.',
    diagErrors_one: '{{count, number}} erro',
    diagErrors_other: '{{count, number}} erros',
    diagWarnings_one: '{{count, number}} aviso',
    diagWarnings_other: '{{count, number}} avisos',
    diagNotes_one: '{{count, number}} nota',
    diagNotes_other: '{{count, number}} notas',
    show: 'Mostrar lista',
    hide: 'Ocultar lista',
    fixAuto: 'corrigido na exportação',
    fixReport: 'só informativo',
    col: 'coluna {{column}}',
    truncated_one: 'Só {{count, number}} item está listado.',
    truncated_other: 'Só os primeiros {{count, number}} estão listados.',
    unknown: 'Problema não reconhecido ({{code}})',
    loading: 'Verificando o arquivo…',
    failed: 'Não foi possível verificar este arquivo: {{message}}',
    sev: {
      info: 'Nota',
      warn: 'Aviso',
      error: 'Erro'
    },
    code: {
      SRT_INDEX_MISSING: 'Número da fala ausente',
      SRT_INDEX_DUPLICATE: 'Número de fala repetido',
      SRT_INDEX_GAP: 'Salto na numeração das falas',
      SRT_TIME_DOT_SEPARATOR: 'Tempo usa ponto em vez de vírgula',
      SRT_TIME_PADDING: 'Tempo escrito com menos dígitos que o padrão',
      SRT_ARROW_SPACING: 'Espaçamento estranho em volta da seta “-->”',
      SRT_MISSING_BLANK_LINE: 'Falta a linha em branco entre falas',
      SRT_EOL_MIXED: 'Quebras de linha misturadas',
      SRT_TRAILING_WS: 'Espaços no fim da linha',
      SRT_END_BEFORE_START: 'Uma fala termina antes de começar',
      SRT_OVERLAP: 'Uma fala se sobrepõe à seguinte',
      SRT_EMPTY_CUE: 'Fala vazia',
      SRT_TIMING_EXTRAS: 'Parâmetros extras após o tempo',
      SRT_UNPARSEABLE_BLOCK: 'Um bloco não pôde ser lido',
      SRT_AMBIGUOUS_INDEX: 'O número da fala é ambíguo',
      ASS_EOL_MIXED: 'Quebras de linha misturadas',
      ASS_TIME_FORMAT: 'Tempo em formato incomum',
      ASS_END_BEFORE_START: 'Uma fala termina antes de começar',
      ASS_FORMAT_MISSING: 'O arquivo não descreve como as falas estão organizadas',
      ASS_UNPARSEABLE_EVENT: 'Uma fala não pôde ser lida',
      VTT_HEADER_MISSING: 'Falta o cabeçalho WEBVTT',
      VTT_TIME_FORMAT: 'Tempo em formato incomum',
      VTT_MISSING_BLANK_LINE: 'Falta a linha em branco entre falas',
      VTT_ARROW_IN_TEXT: 'O texto contém “-->”',
      VTT_EOL_MIXED: 'Quebras de linha misturadas',
      VTT_END_BEFORE_START: 'Uma fala termina antes de começar',
      VTT_EMPTY_CUE: 'Fala vazia',
      VTT_UNPARSEABLE_BLOCK: 'Um bloco não pôde ser lido',
      SEG_MARKER_COLLISION: 'O texto contém códigos que impedem a tradução segura desta fala'
    }
  },
  coverage: {
    heading: 'Não traduzido',
    kept_one: '{{count, number}} fala mantida no original',
    kept_other: '{{count, number}} falas mantidas no original',
    showSkipped: 'Mostrar falas sem texto',
    hideSkipped: 'Esconder',
    line: 'Linha {{line}}',
    truncated: 'Mostrando {{shown, number}} de {{total, number}}.',
    omitted: 'Deixada de fora',
    reason: {
      SKIPPED_NO_LETTERS: 'Sem palavras (notas musicais, pontos ou só formatação)',
      SKIPPED_EMPTY_BLOCK: 'Bloco vazio',
      SKIPPED_DRAWING: 'Desenho vetorial',
      SKIPPED_FRAGMENT: 'Fragmento de karaokê (uma letra ou sílaba por fala)',
      UNTRANSLATED_ORPHAN_TEXT: 'Texto sem tempo depois de uma linha em branco',
      UNTRANSLATED_BAD_TIMING: 'Não foi possível ler a linha de tempo',
      UNTRANSLATED_MARKER_COLLISION:
        'O texto contém códigos que impedem a tradução segura desta fala',
      UNTRANSLATED_KARAOKE: 'Fala de karaokê (traduzir quebraria o tempo das sílabas)',
      UNTRANSLATED_BAD_EVENT: 'Fala que não pôde ser lida',
      UNTRANSLATED_VALIDATION_FAILED: 'O modelo continuou quebrando a formatação',
      UNTRANSLATED_CONTENT_FILTERED: 'Bloqueada pela moderação do provedor'
    }
  },
  opensubtitles: {
    title: 'Buscar no OpenSubtitles',
    description: 'Legendas deste vídeo para usar como origem da tradução.',
    needsKey: 'O OpenSubtitles exige uma chave de API grátis. Ela fica salva em Configurações.',
    query: 'Título',
    season: 'Temporada',
    episode: 'Episódio',
    languages: 'Idiomas da legenda',
    anyLanguage: 'Qualquer idioma',
    search: 'Buscar',
    searching: 'Buscando…',
    noResults: 'Nenhuma legenda encontrada. Tente outro título ou outro idioma.',
    downloads_one: '{{count, number}} download',
    downloads_other: '{{count, number}} downloads',
    badge: {
      hashMatch: 'Feita para este arquivo',
      trusted: 'Autor confiável',
      hearingImpaired: 'Para surdos',
      machine: 'Tradução automática'
    },
    use: 'Usar',
    useNamed: 'Usar {{name}}',
    downloading: 'Baixando…',
    syncUnconfirmed:
      'Sincronia não confirmada: nenhuma destas legendas foi reconhecida como feita para este arquivo. O BakaSub não ajusta o tempo.',
    fpsMismatch: 'Pode ficar fora de sincronia: legenda a {{subtitle}} fps, vídeo a {{video}} fps.',
    syncNote:
      'Legendas sem a marca “Feita para este arquivo” podem estar fora de sincronia. O BakaSub não ajusta o tempo.',
    quotaNote:
      'Os downloads têm limite diário. Entre na sua conta do OpenSubtitles em Configurações para aumentá-lo.',
    remaining_one: 'Resta {{count, number}} download do OpenSubtitles hoje',
    remaining_other: 'Restam {{count, number}} downloads do OpenSubtitles hoje'
  },
  media: {
    heading: 'O que você está traduzindo?',
    title: 'Título',
    searchPlaceholder: 'Buscar pelo título',
    searching: 'Buscando “{{query}}” no TMDB…',
    noResults: 'Nenhum resultado para “{{query}}”. Tente o título original ou acrescente o ano.',
    identifying: 'Procurando “{{query}}” pelo nome do arquivo…',
    notFound:
      '“{{query}}” não foi reconhecido. Busque o título acima ou continue sem os detalhes do TMDB.',
    offline: 'Não foi possível acessar o TMDB. Você pode continuar sem os detalhes dele.',
    noKey: 'Com uma chave grátis do TMDB, o BakaSub reconhece a obra e envia a sinopse à IA.',
    addKey: 'Adicionar chave do TMDB',
    recognized: 'Reconhecido pelo nome do arquivo',
    series: 'Série',
    movie: 'Filme',
    runtime: '{{minutes}} min',
    movieWithEpisode:
      'O nome do arquivo indica um episódio ({{code}}), mas esta obra é um filme. Confira a escolha.',
    season: 'Temporada',
    episode: 'Episódio',
    fromFile: 'Pelo nome do arquivo',
    changed: 'Alterado (o nome do arquivo diz {{code}})',
    notInFile: 'Não está no nome do arquivo',
    absolute:
      'O nome do arquivo usa numeração absoluta (episódio {{n}}). Informe a temporada e o episódio.',
    enterEpisode: 'Informe a temporada e o episódio para carregar a sinopse.',
    noEpisode: 'O TMDB não tem o episódio {{code}} desta obra.',
    noEpisodeSynopsis: 'Sem sinopse para {{code}} no TMDB.',
    include:
      'A IA recebe as sinopses. O TMDB recebe o título e, em séries, a temporada e o episódio.',
    attribution: 'Metadados e imagens do TMDB',
    inEnglish: 'Detalhes em inglês, como a IA os recebe',
    showMore: 'Ver mais',
    showLess: 'Ver menos'
  },
  settings: {
    range: 'Use um valor de {{min, number}} a {{max, number}}.',
    tabs: {
      general: 'Geral',
      translation: 'Tradução',
      keys: 'Chaves',
      integrations: 'Integrações',
      advanced: 'Avançado',
      about: 'Sobre'
    },
    general: {
      language: 'Idioma',
      languageHint: 'Idioma do BakaSub e dos guias.',
      system: 'Igual ao do sistema',
      notifications: 'Notificações do sistema',
      notificationsHint: 'Só aparecem com o BakaSub em segundo plano.',
      historyBackdrop: 'Arte no fundo',
      historyBackdropHint: 'Telas sem arte própria mostram a de uma obra da fila.',
      notifyJob: 'Tarefas',
      notifyJobHint: 'Um arquivo foi concluído, falhou ou aguarda a confirmação do custo.',
      notifyBatch: 'Lotes',
      notifyBatchHint: 'Uma por lote, quando termina ou aguarda confirmação.',
      notifyUpdate: 'Atualizações',
      notifyUpdateHint: 'Uma versão nova do BakaSub está disponível.'
    },
    translation: {
      languages: 'Idiomas',
      languagesBody: 'Aparecem ao traduzir.',
      sourceLangs: 'Traduzir de',
      targetLangs: 'Traduzir para',
      targetLangsHint: 'O padrão já vem selecionado.',
      keepOne: 'Mantenha pelo menos um idioma de destino.',
      add: 'Adicionar idioma',
      remove: 'Remover {{name}}',
      up: 'Subir {{name}}',
      defaults: 'Padrões',
      defaultPreset: 'Preset padrão',
      defaultPresetHint: 'Selecionado ao começar uma tradução.',
      autoConfirm: 'Traduzir sem perguntar abaixo de',
      autoConfirmHint: 'Custo estimado. Com 0, só traduções grátis começam sem perguntar.',
      cache: 'Cache de tradução',
      history: 'Histórico de tarefas'
    },
    history: {
      body: 'As tarefas que você remove da Fila continuam no Histórico. Exclua as antigas aqui.',
      prune: 'Excluir registros com mais de',
      days_one: '{{count, number}} dia',
      days_other: '{{count, number}} dias',
      apply: 'Excluir',
      confirmTitle: 'Tem certeza que quer excluir?',
      confirmBody_one:
        'As tarefas removidas da Fila há mais de {{count, number}} dia serão excluídas do Histórico. As que ainda estão na Fila ficam.',
      confirmBody_other:
        'As tarefas removidas da Fila há mais de {{count, number}} dias serão excluídas do Histórico. As que ainda estão na Fila ficam.',
      done_one: '{{count, number}} tarefa excluída.',
      done_other: '{{count, number}} tarefas excluídas.',
      none: 'Nada tão antigo para excluir.'
    },
    keys: {
      openrouter: 'OpenRouter',
      openrouterHint: 'Usada em toda tradução.',
      tmdb: 'TMDB (opcional)',
      tmdbHint: 'Reconhece filmes e séries e envia a sinopse à IA.',
      opensubtitles: 'OpenSubtitles (opcional)',
      opensubtitlesHint: 'Busca legendas para vídeos que não têm nenhuma.',
      opensubtitlesLabel: 'Chave de API do OpenSubtitles',
      opensubtitlesAccount: 'Conta (opcional)',
      opensubtitlesAccountHint:
        'Aumenta o limite diário de downloads. A senha fica guardada criptografada neste computador.',
      username: 'Usuário',
      usernameHint: 'Seu nome de usuário do OpenSubtitles, não o e-mail.',
      password: 'Senha',
      connect: 'Entrar',
      connecting: 'Entrando…',
      connectedAs: 'Conectado como {{username}}',
      disconnect: 'Sair',
      opensubtitlesNoKeyring:
        'Seu sistema não tem cofre de senhas. A chave e a senha ficam salvas sem proteção na sua conta.',
      access: 'Acesso',
      accessHint:
        'Como os navegadores entram no BakaSub. Trocar o usuário ou a senha desconecta os outros navegadores.',
      accessSave: 'Salvar acesso',
      accessSaving: 'Salvando…',
      accessSaved: 'Acesso salvo.',
      accessLoadError: 'Não foi possível carregar as configurações de acesso. Recarregue a página.',
      signOutOthers: 'Desconectar os outros navegadores',
      signOutOthersPending: 'Desconectando…',
      signOutOthersHint:
        'Encerra a sessão em todos os outros navegadores, mesmo depois de reiniciar o servidor. Este navegador continua conectado.',
      signOutOthersDone: 'Outros navegadores desconectados.',
      dashboard: 'Chave de API para leitura',
      dashboardHint:
        'Acesso somente leitura para painéis como o Homepage. Não controla traduções nem configurações.',
      dashboardActive: 'Chave de API ativa',
      dashboardGenerate: 'Gerar chave de API',
      dashboardRotate: 'Gerar nova chave',
      dashboardRotating: 'Gerando…',
      dashboardCopyHint: 'Copie esta chave agora. Ela não será exibida de novo.',
      dashboardCopy: 'Copiar',
      dashboardCopied: 'Copiada'
    },
    integrations: {
      connectedLabel: 'conectado',
      loading: 'Carregando…',
      loadingFolders: 'Carregando pastas…',
      apiKey: 'Chave de API',
      saving: 'Salvando…',
      saved: 'Configurações salvas.',
      unsaved: 'Alterações não salvas',
      testToSave: 'Teste a conexão para liberar o salvamento.',
      discard: 'Descartar alterações',
      url: {
        label: 'URL do servidor',
        invalid:
          'Use http:// ou https://, só com o endereço do servidor (sem usuário, senha, “?” ou “#”).'
      },
      test: {
        button: 'Testar',
        testing: 'Testando…',
        missingKeyHint: 'Salve uma chave de API para testar a conexão.'
      },
      jellyfin: {
        enable: 'Ativar Jellyfin',
        enableHint: 'Avisa o Jellyfin para reescanear os arquivos gravados após cada tarefa.',
        urlPlaceholderDesktop: 'http://localhost:8096',
        urlPlaceholderServer: 'http://jellyfin:8096',
        keyPlaceholder: 'Cole a chave gerada no painel do Jellyfin',
        connectedNamed: 'Conectado a {{serverName}} · Jellyfin {{version}}',
        connected: 'Conectado · Jellyfin {{version}}',
        testToList: 'Teste a conexão para listar as bibliotecas do Jellyfin.',
        noLibraries: 'Nenhuma biblioteca encontrada no Jellyfin.'
      },
      bazarr: {
        enable: 'Ativar o Bazarr',
        enableHint: 'Pede ao Bazarr para reescanear a série ou o filme afetado após cada tarefa.',
        urlPlaceholderDesktop: 'http://localhost:6767',
        urlPlaceholderServer: 'http://bazarr:6767',
        keyPlaceholder: 'Cole a chave das configurações do Bazarr',
        connected: 'Conectado · Bazarr {{version}}',
        embeddedSubsTitle: '“Usar legendas embutidas” está desligado no Bazarr',
        embeddedSubsWarning:
          'Com essa opção desligada, o Bazarr não vê as legendas que o BakaSub embute no MKV e pode baixar outra.',
        mappingDescription:
          'Preencha apenas se o BakaSub e o Bazarr acessarem as mesmas pastas por caminhos diferentes.',
        inBazarr: 'No Bazarr',
        placeholderFrom: '/data/anime',
        lastScanTitle: 'Escaneamento',
        never: 'Nenhum escaneamento pedido ainda.',
        sent_one: '{{when}} · {{count, number}} obra escaneada',
        sent_other: '{{when}} · {{count, number}} obras escaneadas'
      },
      arr: {
        connected: 'Conectado · {{appName}} {{version}}',
        rootFolders: 'Pastas raiz no {{service}}',
        inaccessible: 'inacessível',
        languagesTitle: 'Idiomas de destino',
        defaultTargetLang: 'Idioma de destino padrão',
        globalDefaultNamed: 'Padrão do BakaSub ({{lang}})',
        globalDefault: 'Padrão do BakaSub',
        overrideByTag: 'Sobrescrever por tag',
        tagColumn: 'Tag',
        langColumn: 'Idioma de destino',
        selectTag: 'Escolha uma tag',
        selectLang: 'Escolha um idioma',
        tagAria: 'Tag {{n}}',
        langAria: 'Idioma de destino {{n}}',
        addRule: 'Adicionar regra',
        removeRuleAria: 'Remover regra {{n}}',
        tagRulesEmpty: 'Nenhuma regra de tag. O idioma de destino padrão vale para todas as obras.',
        loadingTags: 'Carregando tags…',
        noFavoriteLangs: 'Adicione idiomas favoritos em Configurações → Tradução.',
        langNotFavoriteOption: '{{lang}} (fora dos favoritos)',
        langNotFavoriteError: 'Escolha um idioma dos seus favoritos ou use o padrão do BakaSub.',
        missingTagOption: '{{label}} (removida no {{service}})',
        ruleError: {
          incomplete: 'Escolha a tag e o idioma.',
          duplicateTag: 'Esta tag já tem uma regra.',
          notFavorite: 'Este idioma não está mais nos favoritos.'
        }
      },
      sonarr: {
        enable: 'Ativar Sonarr',
        enableHint: 'Pede ao Sonarr para reescanear a série após cada tarefa.',
        urlPlaceholderDesktop: 'http://localhost:8989',
        urlPlaceholderServer: 'http://sonarr:8989',
        keyPlaceholder: 'Cole a chave das configurações do Sonarr',
        testToList: 'Teste a conexão para listar as pastas raiz do Sonarr.',
        noFolders: 'Nenhuma pasta raiz configurada no Sonarr.',
        defaultTargetLangHint: 'Usado nas séries escaneadas do Sonarr.',
        overrideByTagHint:
          'Define outro idioma de destino para séries com uma tag específica do Sonarr.',
        testToListTags: 'Teste a conexão para listar as tags do Sonarr.',
        noTags: 'Nenhuma tag configurada no Sonarr.',
        lastRescanTitle: 'Reescaneamento de séries',
        never: 'Nenhum reescaneamento pedido ainda.',
        sent_one: '{{when}} · {{count, number}} série reescaneada',
        sent_other: '{{when}} · {{count, number}} séries reescaneadas'
      },
      radarr: {
        enable: 'Ativar Radarr',
        enableHint: 'Pede ao Radarr para reescanear o filme após cada tarefa.',
        urlPlaceholderDesktop: 'http://localhost:7878',
        urlPlaceholderServer: 'http://radarr:7878',
        keyPlaceholder: 'Cole a chave das configurações do Radarr',
        testToList: 'Teste a conexão para listar as pastas raiz do Radarr.',
        noFolders: 'Nenhuma pasta raiz configurada no Radarr.',
        defaultTargetLangHint: 'Usado nos filmes escaneados do Radarr.',
        overrideByTagHint:
          'Define outro idioma de destino para filmes com uma tag específica do Radarr.',
        testToListTags: 'Teste a conexão para listar as tags do Radarr.',
        noTags: 'Nenhuma tag configurada no Radarr.',
        lastRescanTitle: 'Reescaneamento de filmes',
        never: 'Nenhum reescaneamento pedido ainda.',
        sent_one: '{{when}} · {{count, number}} filme reescaneado',
        sent_other: '{{when}} · {{count, number}} filmes reescaneados'
      },
      mapping: {
        title: 'Mapeamento de caminhos',
        description:
          'Preencha apenas se o BakaSub e o {{service}} acessarem as mesmas pastas por caminhos diferentes.',
        wildcardHelp:
          'Use * para corresponder a qualquer subpasta (ex.: /mnt/*/animes). Use * nos dois lados para manter o nome.',
        inBakaSub: 'No BakaSub',
        inService: 'No {{service}}',
        serverRoots: 'Pastas do servidor',
        noServerRoots: 'Nenhuma pasta do servidor disponível.',
        desktopFolders: 'Pastas locais do computador',
        desktopNote: 'Qualquer pasta local escolhida ao traduzir.',
        desktopExample: 'ex. D:\\Animes ou /home/user/Vídeos',
        remoteLibraries: 'Bibliotecas no {{service}}',
        remoteLibrariesSub: 'Pastas configuradas no servidor',
        empty: 'Nenhum mapeamento. Os caminhos são enviados como estão.',
        add: 'Adicionar mapeamento',
        removeAria: 'Remover mapeamento {{n}}',
        placeholderFromServer: '/media/anime',
        placeholderFromDesktop: 'D:\\Animes',
        placeholderTo: '/data/anime',
        error: {
          incomplete: 'Preencha os dois caminhos.',
          invalidFrom: 'Use um caminho absoluto no BakaSub.',
          invalidTo: 'Use um caminho absoluto no servidor.',
          duplicateFrom: 'Este caminho do BakaSub já foi mapeado.',
          invalidBazarr: 'Use um caminho absoluto no Bazarr.',
          duplicateBazarr: 'Este caminho do Bazarr já foi mapeado.',
          invalidService: 'Use um caminho absoluto no {{service}}.',
          duplicateService: 'Este caminho do {{service}} já foi mapeado.',
          doubleWildcardFrom: 'Use apenas um *, sem **.',
          doubleWildcardTo: 'Use apenas um *, sem **.',
          unmatchedWildcardTo: 'Cada * aqui precisa de um * correspondente do outro lado.'
        }
      },
      refresh: {
        title: 'Atualização das bibliotecas',
        button: 'Atualizar bibliotecas',
        refreshing: 'Atualizando…',
        never: 'Nenhuma atualização enviada ainda.',
        todayAt: 'Hoje às {{time}}',
        fullSuccess: 'Agora mesmo · atualização geral solicitada',
        fullFailed: 'Agora mesmo · {{error}}',
        sent_one: '{{when}} · {{count, number}} arquivo enviado',
        sent_other: '{{when}} · {{count, number}} arquivos enviados',
        failed_one:
          '{{when}} · Falha ao avisar sobre {{count, number}} arquivo ({{reason}}). Detalhes nos logs.',
        failed_other:
          '{{when}} · Falha ao avisar sobre {{count, number}} arquivos ({{reason}}). Detalhes nos logs.',
        reasons: {
          unreachable: 'sem resposta',
          timeout: 'tempo esgotado',
          auth: 'chave recusada',
          http: 'erro HTTP',
          disabled: 'desligado',
          unconfigured: 'não configurado',
          unknown: 'motivo desconhecido'
        }
      }
    },
    cache: {
      body: 'As falas traduzidas ficam guardadas. Traduzir de novo o mesmo arquivo, ou um parecido, sai quase de graça.',
      size: 'Tamanho em disco',
      entries_one: '{{count, number}} fala',
      entries_other: '{{count, number}} falas',
      oldest: 'Uso mais antigo: {{date}}',
      empty: 'O cache está vazio. Traduza um arquivo e as linhas ficam guardadas aqui.',
      prune: 'Remover falas não usadas há',
      days_one: 'mais de {{count, number}} dia',
      days_other: 'mais de {{count, number}} dias',
      all: 'Remover tudo',
      apply: 'Remover',
      busy: 'Aguarde as tarefas em andamento terminarem para remover falas do cache.',
      done_one: '{{count, number}} fala removida.',
      done_other: '{{count, number}} falas removidas.'
    },
    tools: {
      body: 'O mkvtoolnix lê as faixas de legenda dos vídeos e embute as traduções. O BakaSub usa o do seu sistema quando a versão é recente. O ffmpeg só é necessário para extrair legendas de MP4.',
      check: 'Verificar de novo',
      required: 'precisa da {{version}}'
    },
    advanced: {
      body: 'Como o BakaSub espaça e repete as requisições ao OpenRouter. Os padrões seguem os limites dele.',
      jobs: 'Tarefas',
      paid: 'Modelos pagos',
      free: 'Modelos grátis',
      retries: 'Tentativas e esperas',
      logs: 'Logs',
      rpm: 'Requisições por minuto',
      maxInFlight: 'Requisições simultâneas',
      concurrency: 'Tarefas ao mesmo tempo',
      verbose: 'Logs detalhados',
      verboseHint: 'Útil para relatar um problema.',
      tools: 'Ferramentas de vídeo',
      quota: 'Uso hoje',
      quotaValue: '{{used, number}} de {{limit, number}} requisições usadas',
      quotaUnknown: 'Não foi possível verificar a cota dos modelos grátis.',
      tierAuto: 'Detectado: {{tier}}',
      tier: {
        'under-10': 'menos de US$ 10 em créditos comprados (50 requisições/dia)',
        'over-10': 'US$ 10 ou mais comprados (1000 requisições/dia)',
        unknown: 'desconhecido (assumindo 50 requisições/dia)'
      },
      freeTier: 'Nível da conta grátis',
      freeTierHint: 'Detectado pela sua conta. Mude só se estiver errado.',
      tierOptions: {
        auto: 'Automático',
        'under-10': 'Menos de US$ 10 comprados',
        'over-10': 'US$ 10 ou mais comprados'
      },
      freeRpmHint: 'Diminua se usar a mesma conta do OpenRouter em outros apps ao mesmo tempo.',
      paidRpmHint:
        'Use se um provedor pede com frequência para diminuir o ritmo. Deixe vazio para não limitar.',
      noLimit: 'Sem limite',
      maxThrottled: 'Tentativas quando pedem para diminuir o ritmo',
      maxTransient: 'Tentativas após erros',
      baseDelay: 'Primeira espera entre tentativas',
      maxDelay: 'Maior espera entre tentativas',
      chunkRounds: 'Rodadas extras para uma parte que falhou',
      chunkRoundsHint:
        'Espera 1 minuto, depois 2, antes de tentar essa parte de novo. Com 0, falha na hora.',
      seconds: 's',
      parallelBody:
        'O arquivo é dividido em partes traduzidas ao mesmo tempo, cada uma com o contexto anterior. O custo não muda.',
      recommended: 'Recomendado: {{min, number}} a {{max, number}}',
      perJob: 'Requisições em paralelo por arquivo',
      perJobLow: 'A tradução em sequência é bem mais lenta.',
      perJobHigh: 'Com mais cortes no arquivo, a tradução pode perder coerência.',
      paidMaxInFlightHint:
        'Somando todas as tarefas. Cai sozinho se o provedor pedir para diminuir o ritmo.',
      paidMaxInFlightLow: 'Limita o paralelismo quando há mais de uma tarefa em andamento.',
      paidMaxInFlightHigh:
        'Mais chance de o provedor pedir para diminuir o ritmo e de o seu saldo no OpenRouter não cobrir todas ao mesmo tempo.',
      freeMaxInFlightHint:
        'Somando todas as tarefas. O OpenRouter aceita 20 por minuto nos modelos grátis.',
      freeMaxInFlightLow: 'A tradução em sequência é bem mais lenta.',
      freeMaxInFlightHigh: 'Vai esbarrar no limite de 20 por minuto e gerar esperas.',
      requestCount_one: '{{count, number}} requisição',
      requestCount_other: '{{count, number}} requisições',
      starved_one:
        '{{count, number}} tarefa usa até {{requestText}}, acima do limite de {{limit, number}}. Algumas vão esperar a vez.',
      starved_other:
        '{{count, number}} tarefas usam até {{requestText}} cada, {{wanted, number}} no total, acima do limite de {{limit, number}}. Algumas vão esperar a vez.',
      restore: 'Restaurar padrões',
      restored: 'Padrões restaurados.'
    },
    about: {
      version: 'Versão {{version}}',
      platform: '{{platform}} {{arch}}, Electron {{electron}}',
      platformServer: 'Versão para servidor · {{platform}} {{arch}}',
      serverUpdate: 'Para atualizar, baixe a nova imagem e recrie o container.',
      upToDate: 'Você está na versão mais recente.',
      update: 'A versão {{latest}} está disponível.',
      offline: 'Não foi possível verificar atualizações.',
      updates: 'Atualizações',
      checking: 'Verificando atualizações…',
      download: 'Baixar',
      downloading: 'Baixando a versão {{latest}}…',
      downloadProgress: 'Progresso do download',
      cancelDownload: 'Cancelar download',
      ready: 'A versão {{latest}} está pronta para instalar.',
      install: 'Reiniciar e atualizar',
      retry: 'Tentar de novo',
      failed: 'A atualização falhou. Nada foi alterado.',
      unsupported: 'Esta versão não se atualiza pelo app. Baixe a nova na página de download.',
      devBuild:
        'Versão de desenvolvimento. A atualização pelo app fica desligada e não mexe no BakaSub instalado.',
      openRelease: 'Abrir a página de download',
      showNotes: 'Ver notas da versão',
      hideNotes: 'Ocultar notas da versão',
      autoCheck: 'Verificar atualizações automaticamente',
      autoCheckHint: 'Logo depois de abrir o BakaSub. Nunca baixa nem instala sozinho.',
      dialogTitle: 'Uma nova versão do BakaSub está disponível',
      dialogVersions: 'Versão {{current}} → {{latest}}',
      dialogPublished: 'Publicada em {{date}}',
      dialogSize: 'Tamanho do download: {{size}}',
      dialogNotes: 'Notas da versão',
      dialogHint:
        'Nada é baixado sem você decidir. O download e a reinicialização ficam em Configurações → Sobre.',
      dialogLater: 'Depois',
      dialogUpdate: 'Ver detalhes e atualizar',
      jobsTitle: 'Há tarefas em andamento',
      jobsBody:
        'Atualizar reinicia o BakaSub e interrompe as tarefas em andamento. Depois, retome cada uma com “Tentar de novo” na Fila.',
      jobsBack: 'Voltar',
      jobsConfirm: 'Interromper e atualizar',
      author: 'Feito por {{name}}',
      checkUpdate: 'Verificar atualizações',
      repository: 'Repositório',
      coffee: 'Pague um café',
      data: 'Pasta de dados',
      tmdb: 'Este produto usa a API do TMDB, mas não é endossado nem certificado pelo TMDB. Os metadados e imagens de filmes e séries vêm do The Movie Database (TMDB).',
      logs: 'Abrir logs',
      openrouter: 'As traduções são feitas pelos modelos que você escolhe, por meio do OpenRouter.'
    }
  },
  modelsPage: {
    keepOne: 'Mantenha pelo menos um modelo favorito.',
    body: 'Os favoritos aparecem ao traduzir. Escolha também o padrão. Os custos são estimativas com os preços do OpenRouter.',
    refresh: 'Atualizar lista',
    updated: 'Lista de {{date}}',
    missingTitle: 'Não estão mais no OpenRouter',
    missingBody: 'Traduzir com estes favoritos vai falhar. Remova-os ou escolha outro padrão.',
    remove: 'Remover',
    quota: '{{remaining, number}} de {{limit, number}} requisições de modelos grátis restantes hoje'
  },
  common: { resize: 'Redimensionar a lista' },
  help: {
    label: 'O que é isto?',
    preset:
      'Um preset reúne instruções de estilo, glossário e fidelidade. Os do BakaSub cobrem os tipos comuns de mídia. Crie os seus em Presets.',
    model:
      'O modelo de IA que traduz. Preço, velocidade e qualidade variam bastante (veja “Como escolher um modelo”). Só os favoritos aparecem. Gerencie em Modelos.',
    language: 'Só seus idiomas aparecem. Gerencie em Configurações → Tradução.',
    notes:
      'Vão para a IA com cada parte do arquivo. Prefira fatos curtos sobre os personagens, o jeito de falar e as palavras a manter.',
    fidelity:
      'Fiel fica literal e consistente. Livre adapta mais e pode improvisar. O valor exato fica em Avançado.',
    temperature:
      'De 0 a 2. Fiel é 0,2, Equilibrado 0,4, Livre 0,8. Acima de 1, a IA começa a improvisar.',
    mediaType:
      'O tipo de mídia, com suas palavras (anime, sitcom, documentário…). Também vai para a IA como contexto.',
    prompt:
      'Tom e registro, como formal ou casual. O BakaSub já acrescenta as regras de tempo e formatação.',
    glossary:
      'Termos que a IA sempre traduz igual. Cada um precisa de tradução ou regra. Presets do BakaSub não têm.',
    include:
      'A IA recebe o título, os gêneros e as sinopses da obra e do episódio, para acertar nomes e tom. O TMDB recebe o título e, em séries, a temporada e o episódio.',
    concurrency:
      'Mais tarefas ao mesmo tempo terminam antes, mas dividem os mesmos limites do OpenRouter.',
    autoConfirm: 'Tarefas que começam sem perguntar continuam mostrando a estimativa na fila.',
    sourceLangs:
      'Quando um vídeo tem várias faixas de legenda, o BakaSub usa como origem o primeiro idioma desta lista.',
    track: 'A faixa que será traduzida. Faixas em imagem (PGS, VobSub) não são aceitas.'
  },
  fidelity: { faithful: 'Fiel', balanced: 'Equilibrado', free: 'Livre' },
  presetNames: { movie: 'Filme', series: 'Série', anime: 'Anime', documentary: 'Documentário' },
  mediaTypes: { movie: 'Filme', series: 'Série', anime: 'Anime', documentary: 'Documentário' },
  presets: {
    copyOf: '{{name}} (cópia)',
    copyOfN: '{{name}} (cópia {{n}})',
    body: 'Definem o tom da tradução, o glossário de nomes e termos e o quanto a IA segue o original.',
    select: 'Escolher preset',
    new: 'Novo preset',
    import: 'Importar',
    export: 'Exportar',
    exported_one: '{{count, number}} preset exportado.',
    exported_other: '{{count, number}} presets exportados.',
    builtin: 'Do BakaSub',
    custom: 'Seus presets',
    noCustom: 'Você ainda não tem presets próprios. Crie um ou duplique um do BakaSub.',
    readOnly: 'Presets do BakaSub não podem ser alterados. Duplique para ter sua versão.',
    duplicateToEdit: 'Duplicar para editar',
    advanced: 'Avançado',
    exactTemperature: 'Temperatura (número)',
    summary: { style: 'Instruções de estilo', glossary: 'Glossário' },
    copiedFrom: 'Copiado de {{name}}',
    duplicate: 'Duplicar',
    delete: 'Excluir',
    deleteTitle: 'Excluir “{{name}}”?',
    deleteBody: 'Tarefas que já o usaram mantêm as configurações.',
    save: 'Salvar preset',
    saved: 'Preset salvo.',
    discard: 'Descartar alterações',
    unsaved: 'Alterações não salvas',
    field: {
      name: 'Nome',
      mediaType: 'Tipo de mídia',
      temperature: 'Fidelidade',
      prompt: 'Instruções de estilo',
      promptHint: '{{used, number}}/{{max, number}}',
      promptLanguageTip:
        'Escreva em inglês, qualquer que seja o idioma de destino. Os modelos seguem instruções em inglês com mais precisão.'
    },
    error: {
      required: 'Obrigatório.',
      tooLong: 'Longo demais.',
      range: 'Use um valor de 0 a 2.'
    },
    glossary: {
      title: 'Glossário',
      source: 'Termo',
      target: 'Tradução',
      rule: 'Regra',
      targetPlaceholder: 'Igual ao termo para não traduzir',
      rulePlaceholder: 'ex.: manter o honorífico',
      add: 'Adicionar entrada',
      remove: 'Remover entrada {{n}}',
      empty:
        'Nenhuma entrada ainda. Adicione uma para manter um nome ou termo igual em todas as traduções.',
      tooMany: 'No máximo 500 entradas.',
      rowError: {
        source: 'Informe o termo.',
        targetOrRule: 'Adicione uma tradução ou uma regra.',
        tooLong: 'Longo demais.'
      }
    },
    importDialog: {
      title: 'Importar presets',
      body: 'Escolha um arquivo de presets do BakaSub (.json). Os importados sempre entram como novos.',
      conflict: 'Quando o nome já existir',
      rename: 'Importar com outro nome',
      skip: 'Pular',
      choose: 'Escolher arquivo',
      imported_one: '{{count, number}} preset importado.',
      imported_other: '{{count, number}} presets importados.',
      skipped: 'Não importados',
      entry: 'Entrada {{n}}',
      nameTaken: 'o nome já existe',
      done: 'Concluir'
    }
  },
  mp4: {
    extracted:
      'Legendas de MP4 são salvas em SRT. Itálico e negrito ficam. Posição, cores e outros estilos podem se perder.',
    originals:
      'As legendas que já estão no MP4 entram no MKV sem itálico, negrito e outros estilos.',
    ffmpegNeeded: 'Para extrair legendas de MP4 é preciso o ffmpeg, que não foi encontrado.',
    ffmpegManual:
      'Para extrair legendas de MP4 é preciso o ffmpeg. Instale a versão {{version}} ou mais recente no seu sistema.',
    ffmpegDownload: 'Baixar o ffmpeg',
    ffmpegDeclined: 'Download cancelado. Nada foi instalado.',
    noTextTitle: 'Este MP4 não tem faixa de legenda de texto.',
    noTextExtract:
      'Não dá para extrair legenda gravada na imagem ou em formato de imagem. Para traduzir este vídeo, abra Traduzir e use um arquivo de legenda ou o OpenSubtitles.',
    noTextTranslate:
      'Não dá para extrair legenda gravada na imagem ou em formato de imagem. Use um arquivo de legenda seu ou busque um no OpenSubtitles.',
    noTextBatch:
      'Não dá para extrair legenda gravada na imagem ou em formato de imagem. Traduza esses vídeos um por vez, com um arquivo de legenda ou do OpenSubtitles.'
  },
  files: {
    videoOnly: 'Escolha um arquivo de vídeo (.mkv, .mp4).'
  },
  volumes: {
    title: {
      media: 'Escolha um vídeo',
      subtitle: 'Escolha um arquivo de legenda',
      any: 'Escolha um vídeo ou arquivo de legenda',
      files: 'Escolha os arquivos',
      folder: 'Escolha uma pasta'
    },
    body: 'Só aparecem as pastas montadas no servidor.',
    roots: 'Pastas do servidor',
    parent: 'Pasta acima',
    name: 'Nome',
    size: 'Tamanho',
    loading: 'Abrindo a pasta…',
    emptyFiles: 'Esta pasta não tem subpastas nem arquivos que você possa escolher.',
    emptyFolders: 'Esta pasta não tem subpastas.',
    noRoots: 'Nenhuma pasta do servidor está disponível. Adicione uma pasta de mídia ao servidor.',
    truncated_one: 'Só aparece o primeiro {{count, number}} item.',
    truncated_other: 'Só aparecem os primeiros {{count, number}} itens.',
    filter: 'Filtrar por nome',
    filterHint: 'Filtre pelo nome para buscar na pasta inteira.',
    searching: 'Buscando na pasta inteira…',
    noMatch: 'Nenhum item com “{{query}}” no nome.',
    readOnly:
      'Esta pasta é somente leitura, então o BakaSub não consegue salvar na mesma pasta destes arquivos.',
    selectAll: 'Selecionar todos os arquivos',
    selected_one: '{{count, number}} arquivo selecionado',
    selected_other: '{{count, number}} arquivos selecionados',
    choose: 'Escolher',
    chooseFiles_one: 'Escolher {{count, number}} arquivo',
    chooseFiles_other: 'Escolher {{count, number}} arquivos',
    chooseFolder: 'Escolher esta pasta',
    cancel: 'Cancelar',
    open: 'Abrir {{name}}',
    pick: 'Escolha nas pastas do servidor',
    pickBatch: 'Escolha uma pasta ou arquivos do servidor',
    noDrop:
      'Arrastar arquivos do computador não funciona no navegador. Escolha nas pastas do servidor.'
  },
  extractPage: {
    body: 'Salve faixas de legenda de um vídeo como arquivos separados, sem traduzir.',
    video: 'Vídeo',
    tracks: 'Faixas para salvar',
    start: 'Extrair',
    another: 'Extrair de outro vídeo',
    naming: {
      label: 'Nome dos arquivos',
      player: 'Compatível com player',
      playerHint: 'Ex.: Episodio.en.ass. Os players carregam sozinhos.',
      track: 'Com o id da faixa',
      trackHint: 'Ex.: Episodio.3.en.ass. Sempre único, mas os players não carregam sozinhos.',
      ambiguous_one:
        '{{count, number}} arquivo tem faixas no mesmo idioma. Elas ganham um número (Episodio.en.1.ass) e podem não carregar sozinhas no player.',
      ambiguous_other:
        '{{count, number}} arquivos têm faixas no mesmo idioma. Elas ganham um número (Episodio.en.1.ass) e podem não carregar sozinhas no player.'
    },
    needTrack: 'Escolha pelo menos uma faixa.'
  },
  extractBatch: {
    title: 'Extrair de vários arquivos',
    steps: { files: 'Arquivos', tracks: 'Faixas', output: 'Saída' },
    files: {
      heading: 'Escolha os vídeos',
      body: 'Uma pasta ou vários vídeos (.mkv, .mp4).',
      none: 'Nenhum vídeo (.mkv, .mp4) foi encontrado.'
    },
    tracks: {
      heading: 'Escolha as faixas a salvar',
      body: 'Todas as faixas de texto vêm marcadas. Legendas em imagem não podem ser extraídas. Ajuste por tipo de faixa ou por arquivo.',
      kinds: 'Tipos de faixa',
      perFile: 'Arquivos',
      count_one: '{{selected, number}} de {{count, number}} faixa',
      count_other: '{{selected, number}} de {{count, number}} faixas'
    },
    output: {
      heading: 'Saída',
      review_one: '{{count, number}} faixa de {{fileText}} será salva.',
      review_other: '{{count, number}} faixas de {{fileText}} serão salvas.'
    },
    error: {
      item: 'O lote não foi criado. Corrija {{file}}.',
      fix: 'Ir para as faixas'
    },
    start_one: 'Extrair {{count, number}} arquivo',
    start_other: 'Extrair {{count, number}} arquivos',
    starting: 'Iniciando…',
    run: {
      running: 'Extraindo…',
      done: 'Lote concluído.',
      progress_one: '{{done, number}} de {{count, number}} concluído',
      progress_other: '{{done, number}} de {{count, number}} concluídos',
      another: 'Extrair outros arquivos',
      count: {
        queued_one: '{{count, number}} aguardando',
        queued_other: '{{count, number}} aguardando',
        running_one: '{{count, number}} extraindo',
        running_other: '{{count, number}} extraindo',
        done_one: '{{count, number}} concluído',
        done_other: '{{count, number}} concluídos',
        failed_one: '{{count, number}} com falha',
        failed_other: '{{count, number}} com falha',
        cancelled_one: '{{count, number}} cancelado',
        cancelled_other: '{{count, number}} cancelados'
      }
    }
  },
  muxBatch: {
    title: 'Embutir em vários vídeos',
    steps: { files: 'Arquivos', pairing: 'Pareamento', output: 'Saída' },
    files: {
      heading: 'Escolha os vídeos e as legendas',
      body: 'Uma pasta ou vários arquivos, com vídeos (.mkv, .mp4) e legendas (.srt, .ass, .ssa, .vtt). O pareamento usa o nome ou a temporada e o episódio.',
      none: 'Nenhum vídeo (.mkv, .mp4) encontrado.'
    },
    status: {
      paired_one: '{{count, number}} vídeo com legendas',
      paired_other: '{{count, number}} vídeos com legendas',
      unmatchedSubs_one: '{{count, number}} legenda precisa de um vídeo',
      unmatchedSubs_other: '{{count, number}} legendas precisam de um vídeo',
      unmatchedVideos_one: '{{count, number}} vídeo sem legendas',
      unmatchedVideos_other: '{{count, number}} vídeos sem legendas'
    },
    pairing: {
      heading: 'Confira o pareamento',
      body: 'Ajuste idioma, nome e faixa padrão, ou mova e remova legendas.',
      unresolved_one: '{{count, number}} legenda sem vídeo',
      unresolved_other: '{{count, number}} legendas sem vídeo',
      unresolvedBody:
        'Nenhum vídeo correspondente, ou mais de um. Escolha o vídeo ou ignore a legenda.',
      assignTo: 'Vídeo de {{name}}',
      moveTo: 'Mover {{name}} para outro vídeo',
      addTo: 'Adicionar uma legenda a {{name}}',
      addSubtitle: 'Adicionar uma legenda…',
      pickVideo: 'Escolha o vídeo',
      ignore: 'Ignorar',
      restore: 'Restaurar',
      videos_one: '{{count, number}} vídeo vai receber legendas',
      videos_other: '{{count, number}} vídeos vão receber legendas',
      noneIncluded: 'Nenhum vídeo com legendas.',
      count_one: '{{count, number}} legenda',
      count_other: '{{count, number}} legendas',
      max: 'Mais de 32 legendas',
      byEpisode: 'Por episódio',
      manual: 'Escolhida por você',
      undetermined: 'Indeterminado',
      out_one: '{{count, number}} item de fora',
      out_other: '{{count, number}} itens de fora',
      noSubtitle: 'sem legendas',
      blocked_one: 'Resolva {{count, number}} legenda para continuar.',
      blocked_other: 'Resolva {{count, number}} legendas para continuar.'
    },
    output: {
      heading: 'Saída',
      space:
        'Cada vídeo é regravado antes de substituir o original, então é preciso espaço livre do tamanho dele.',
      subs_one: '{{count, number}} legenda',
      subs_other: '{{count, number}} legendas',
      review_one: '{{count, number}} vídeo vai receber {{subText}}.',
      review_other: '{{count, number}} vídeos vão receber {{subText}}.'
    },
    error: {
      item: 'O lote não foi criado. Corrija {{file}}.',
      fix: 'Ir para o pareamento'
    },
    start_one: 'Embutir em {{count, number}} vídeo',
    start_other: 'Embutir em {{count, number}} vídeos',
    starting: 'Iniciando…',
    run: {
      running: 'Embutindo…',
      done: 'Lote concluído.',
      progress_one: '{{done, number}} de {{count, number}} concluído',
      progress_other: '{{done, number}} de {{count, number}} concluídos',
      another: 'Embutir em outros vídeos',
      count: {
        queued_one: '{{count, number}} aguardando',
        queued_other: '{{count, number}} aguardando',
        running_one: '{{count, number}} embutindo',
        running_other: '{{count, number}} embutindo',
        done_one: '{{count, number}} concluído',
        done_other: '{{count, number}} concluídos',
        failed_one: '{{count, number}} com falha',
        failed_other: '{{count, number}} com falha',
        cancelled_one: '{{count, number}} cancelado',
        cancelled_other: '{{count, number}} cancelados'
      }
    }
  },
  muxPage: {
    body: 'Adicione legendas a um vídeo. As faixas novas vão para o próprio arquivo de vídeo.',
    video: 'Vídeo',
    subtitles: 'Legendas para adicionar',
    add: 'Adicionar arquivos de legenda',
    empty: 'Nenhuma legenda ainda. Adicione arquivos de legenda para colocar no vídeo.',
    language: 'Idioma',
    name: 'Nome da faixa',
    namePlaceholder: 'Por padrão, o nome do idioma',
    isDefault: 'Faixa padrão',
    remove: 'Remover {{name}}',
    guessed: 'Pelo nome do arquivo',
    sameLanguage: 'O vídeo já tem uma legenda neste idioma. As duas vão ficar.',
    needLanguage: 'Escolha o idioma.',
    options: 'Opções',
    setDefault: 'Tirar a marca de padrão das legendas que já estão no vídeo',
    keepOriginal: 'Manter as legendas que já estão no vídeo',
    start: 'Embutir legendas',
    another: 'Embutir em outro vídeo',
    max: 'No máximo 32 legendas.'
  },
  logsPage: {
    body: 'O que o BakaSub fez, com o mais recente embaixo. Chaves e outros segredos nunca entram no log.',
    live: 'Ao vivo',
    level: 'Nível',
    levels: {
      debug: 'Tudo',
      info: 'Info e acima',
      warn: 'Avisos e erros',
      error: 'Só erros'
    },
    scope: 'Área',
    allScopes: 'Todas as áreas',
    job: 'Tarefa {{id}}',
    filteredJob: 'Só a tarefa: {{name}}',
    clearJob: 'Mostrar todas as tarefas',
    openFolder: 'Abrir pasta de logs',
    export: 'Exportar logs',
    exported: 'Logs exportados.',
    empty: 'Nenhuma linha de log corresponde aos filtros.',
    jobEmpty: 'Nenhuma linha de log desta tarefa. As linhas antigas são removidas com o tempo.',
    loading: 'Lendo o log…',
    loadFailed: 'Não foi possível ler o log.',
    search: 'Buscar',
    searchHint: 'Texto, nível ou área',
    toEnd: 'Voltar ao fim',
    details: 'Detalhes',
    count_one: '{{shown, number}} de {{count, number}} linha',
    count_other: '{{shown, number}} de {{count, number}} linhas'
  },
  auth: {
    username: 'Usuário',
    password: 'Senha',
    login: {
      title: 'Entrar no BakaSub',
      submit: 'Entrar',
      submitting: 'Entrando…',
      forgot: 'Esqueceu a senha? Apague o auth.json do volume /config e reinicie o servidor.'
    },
    setup: {
      title: 'Configurar o acesso',
      body: 'Escolha como os navegadores entram no BakaSub. Dá para mudar depois em Configurações → Chaves.',
      code: 'Código de configuração',
      codeHint: 'Aparece no log do servidor ao iniciar (docker logs bakasub).',
      submit: 'Salvar e continuar',
      submitting: 'Salvando…'
    },
    access: {
      method: 'Login',
      methodForms: 'Usuário e senha',
      methodNone: 'Sem login',
      noneWarning:
        'Qualquer pessoa que chegue a este endereço pode usar o BakaSub e gastar seus créditos do OpenRouter.',
      required: 'Pedir login',
      requiredAlways: 'Sempre',
      requiredExceptLocal: 'Exceto na rede local',
      localProxyHint:
        'Não é seguro atrás de um proxy reverso, a menos que ele esteja em BAKASUB_TRUST_PROXY.',
      newPassword: 'Nova senha',
      keepPassword: 'Deixe em branco para manter a senha atual.',
      passwordHint: 'Pelo menos {{min, number}} caracteres.',
      confirmPassword: 'Confirme a senha',
      mismatch: 'As senhas não são iguais.',
      currentPassword: 'Senha atual',
      wrongCurrentPassword: 'Senha incorreta. Digite a que você usa para entrar.'
    },
    logout: 'Sair'
  },
  library: {
    coverageNotWanted: 'Não desejada',
    coverageNotWantedHint: 'O Bazarr não tem idioma configurado para esta obra. Altere no Bazarr.',
    controls: {
      refresh: 'Atualizar',
      refreshing: 'Atualizando…',
      searchPlaceholder: 'Buscar por título…',
      searchLabel: 'Buscar por título',
      clearSearch: 'Limpar busca',
      targetLangLabel: 'Idioma de destino',
      targetLangDefault: 'Idioma de destino: Padrão',
      targetLangValue: 'Idioma de destino: {{lang}}',
      sortBy: 'Ordenar por',
      sortTitle: 'Título',
      sortAdded: 'Adicionado',
      sortYear: 'Ano',
      sortCoverage: 'Cobertura',
      sortAsc: 'Ordem crescente',
      sortDesc: 'Ordem decrescente',
      clearFilters: 'Limpar filtros',
      openSettings: 'Configurações → Integrações',
      computing: 'Calculando…',
      notComputed: 'Não calculado. Atualize para tentar de novo.',
      computingFooter: 'Calculando cobertura: {{done, number}}/{{total, number}}'
    },
    job: {
      running: 'Traduzindo',
      runningPct: 'Traduzindo · {{pct, number}}%',
      queued: 'Na fila',
      confirm: 'Confirmar',
      viewInQueue: 'Ver na fila'
    },
    series: {
      count_one: '{{count, number}} série',
      count_other: '{{count, number}} séries',
      filteredCount: '{{shown, number}} de {{total, number}}',
      incomplete: 'Incompletas',
      incompleteHint: 'Cobertura abaixo de 100%',
      footer: 'Selecione uma série para ver os episódios e gerar legendas.',
      cols: {
        title: 'Título',
        year: 'Ano',
        originalLang: 'Idioma original',
        targetLang: 'Idioma de destino',
        coverage: 'Cobertura'
      },
      status: {
        continuing: 'Em exibição',
        ended: 'Encerrada',
        upcoming: 'Em breve',
        deleted: 'Removida'
      },
      coverageError: 'Erro',
      disabledTitle: 'Sonarr desligado',
      disabledBody: 'Ative o Sonarr em Configurações → Integrações para ver suas séries.',
      errorTitle: 'Não foi possível conectar ao Sonarr',
      emptyTitle: 'Nenhuma série no Sonarr',
      emptyBody: 'As séries cadastradas no Sonarr aparecem aqui com a cobertura de legendas.',
      noMatchTitle: 'Nenhuma série encontrada',
      noMatchBody: 'Nenhuma série corresponde à busca ou ao filtro ativo.',
      loading: 'Carregando séries do Sonarr…'
    },
    movies: {
      count_one: '{{count, number}} filme',
      count_other: '{{count, number}} filmes',
      filteredCount: '{{shown, number}} de {{total, number}}',
      incomplete: 'Incompletos',
      incompleteHint: 'Sem legenda no idioma de destino',
      footer: 'Selecione um filme para ver as faixas e gerar legendas.',
      cols: {
        title: 'Título',
        year: 'Ano',
        targetLang: 'Idioma de destino',
        coverage: 'Cobertura',
        subtitles: 'Legendas'
      },
      coverageCovered: 'Com legenda',
      coverageMissing: 'Faltando',
      coverageFileMissing: 'Arquivo ausente',
      coverageNoFile: 'Sem arquivo',
      coverageError: 'Erro',
      unknownLang: '—',
      tagEmbedded: 'embutida',
      tagLoose: 'solta',
      tagForced: 'forçada',
      tagSdh: 'Para surdos',
      moreSubtitles_one: '+{{count, number}}',
      moreSubtitles_other: '+{{count, number}}',
      disabledTitle: 'Radarr desligado',
      disabledBody: 'Ative o Radarr em Configurações → Integrações para ver seus filmes.',
      errorTitle: 'Não foi possível conectar ao Radarr',
      emptyTitle: 'Nenhum filme no Radarr',
      emptyBody: 'Os filmes cadastrados no Radarr aparecem aqui com a cobertura de legendas.',
      noMatchTitle: 'Nenhum filme encontrado',
      noMatchBody: 'Nenhum filme corresponde à busca ou ao filtro ativo.',
      loading: 'Carregando filmes do Radarr…'
    },
    seriesDetail: {
      backToSeries: 'Voltar para Séries',
      loading: 'Carregando detalhes da série no Sonarr…',
      errorTitle: 'Não foi possível carregar a série no Sonarr',
      invalidIdTitle: 'Série não encontrada',
      invalidIdBody: 'O identificador desta série é inválido.',
      seasonsCount_one: '<data>1</data> temporada',
      seasonsCount_other: '<data>{{count, number}}</data> temporadas',
      episodesWithFile_one: '<data>1</data> episódio com arquivo',
      episodesWithFile_other: '<data>{{count, number}}</data> episódios com arquivo',
      coverageFor: 'Cobertura em {{lang}}:',
      coverageGeneric: 'Cobertura:',
      coverageValue:
        '<data>{{covered, number}}/{{total, number}}</data> episódios (<data>{{pct, number}}%</data>)',
      forcedExcludedNote: 'Legendas forçadas não contam na cobertura.',
      unreadableFoldersNote_one:
        '<data>1</data> pasta sem permissão de leitura; legendas soltas dela foram ignoradas.',
      unreadableFoldersNote_other:
        '<data>{{count, number}}</data> pastas sem permissão de leitura; legendas soltas delas foram ignoradas.',
      selectedNone: 'Nenhum episódio selecionado',
      selectedCount_one: '<data>1</data> episódio selecionado',
      selectedCount_other: '<data>{{count, number}}</data> episódios selecionados',
      clearSelection: 'Limpar',
      translateSelected: 'Traduzir selecionados',
      translateEpisode: 'Traduzir',
      noEpisodesTitle: 'Nenhum episódio com arquivo',
      noEpisodesBody: 'O Sonarr ainda não registrou nenhum arquivo de episódio para esta série.',
      seasonTitle: 'Temporada {{num, number}}',
      seasonSpecials: 'Especiais',
      seasonSelectLabel: 'Selecionar todos os episódios de {{season}}',
      seasonStatsWithLang:
        '<data>{{total, number}}</data> com arquivo · <data>{{covered, number}}/{{total, number}}</data> em <data>{{lang}}</data>',
      seasonStats: '<data>{{total, number}}</data> com arquivo',
      seasonComplete: 'Completa',
      seasonMissing_one: 'Falta {{count, number}}',
      seasonMissing_other: 'Faltam {{count, number}}',
      audioLabel: 'Áudio',
      unknownLang: '—',
      embedded: 'embutida',
      loose: 'solta',
      forced: 'forçada',
      sdh: 'Para surdos',
      probingTag: 'Lendo o vídeo…',
      tagTitleLoose: 'Traduzir a partir desta legenda solta',
      tagTitleEmbedded: 'Ler este vídeo e traduzir esta faixa',
      fileNotFoundTitle: 'Arquivo não encontrado neste computador',
      fileNotFoundDesc:
        'O caminho retornado pelo Sonarr não existe. Ajuste o mapeamento de pastas.',
      folderUnreadableWarning: 'Sem permissão para ler a pasta e verificar legendas soltas.',
      legendLabel: 'Etiquetas:',
      legendTarget: 'idioma de destino ({{lang}})',
      legendTargetGeneric: 'idioma de destino',
      legendEmbedded: 'embutida no vídeo',
      legendLoose: 'arquivo solto na pasta',
      legendForced: 'forçada (não conta na cobertura)'
    },
    movieDetail: {
      backToMovies: 'Voltar para Filmes',
      loading: 'Carregando detalhes do filme no Radarr…',
      errorTitle: 'Não foi possível carregar o filme no Radarr',
      invalidIdTitle: 'Filme não encontrado',
      invalidIdBody: 'O identificador deste filme é inválido.',
      coverageOkWithLang: 'Tem legenda em {{lang}}',
      coverageOkGeneric: 'Tem legenda no idioma de destino',
      coverageMissingWithLang: 'Sem legenda completa em {{lang}}',
      coverageMissingGeneric: 'Sem legenda completa no idioma de destino',
      coverageNoFile: 'Nenhum arquivo registrado no Radarr',
      forcedOnly: 'apenas forçada',
      fileHeading: 'Arquivo do filme',
      translate: 'Traduzir',
      noFileTitle: 'Nenhum arquivo de filme',
      noFileBody: 'O Radarr ainda não registrou um arquivo baixado para este filme.',
      noSubtitles: 'Nenhuma legenda encontrada',
      fileNotFoundDesc: 'O caminho retornado pelo Radarr não existe. Ajuste o mapeamento de pastas.'
    }
  }
}
