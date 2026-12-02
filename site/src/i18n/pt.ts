import type { Dictionary } from './en'

/**
 * Brazilian Portuguese strings, served under `/pt/`. Wording follows `README-pt.md`.
 * `satisfies Dictionary` makes a missing key, or a key `en.ts` does not have, a type error.
 */
export const pt = {
  'meta.title': 'BakaSub: tradutor de legendas por IA para MKV e MP4',
  'meta.description':
    'Extraia, traduza com IA e faça o mux das legendas dos seus vídeos .mkv e .mp4, num app desktop, na sua própria máquina.',
  'nav.home': 'Início do BakaSub',
  'nav.docs': 'Docs',
  'nav.docsLabel': 'Docs (em inglês)',
  'nav.github': 'GitHub',
  'nav.githubLabel': 'BakaSub no GitHub',
  'nav.primary': 'Principal',
  'nav.language': 'Idioma',
  'hero.titleStrong': 'Extraia, traduza com IA e faça o mux',
  'hero.titleRest': 'das legendas dos seus vídeos .mkv e .mp4.',
  'hero.lead':
    'Um app que roda no seu computador, com a sua chave do OpenRouter. O vídeo nunca é enviado, mas o texto da legenda vai para o OpenRouter.',
  'download.windows': 'Baixar para Windows (.exe)',
  'download.linux': 'Baixar para Linux (.AppImage)',
  'download.others': 'Outras versões',
  'download.mobile':
    'O BakaSub é um app desktop para Windows e Linux. Abra esta página no computador para baixá-lo.',
  'download.version': 'Versão {version}',
  'hero.source': 'Ver código-fonte',
  'hero.platforms': 'Windows x64 · Linux x64 · Software livre e de código aberto',
  'screenshots.title': 'Por dentro do app',
  'screenshots.lead': 'Do primeiro arquivo ao mux final, cada etapa fica à sua frente.',
  'carousel.label': 'Capturas de tela do BakaSub',
  'carousel.controls': 'Escolha uma captura de tela',
  'carousel.prev': 'Captura anterior',
  'carousel.next': 'Próxima captura',
  'carousel.slide': '{index} de {total}',
  'carousel.goTo': 'Mostrar captura {index}',
  'carousel.zoomHint': 'Clique em uma captura para ver no tamanho real.',
  'carousel.zoomLabel': 'Captura de tela no tamanho real',
  'carousel.close': 'Fechar',
  'carousel.placeholder': 'Captura de tela em breve.',
  'screenshots.wizard.caption': 'Assistente de tradução',
  'screenshots.wizard.alt':
    'O assistente de tradução escolhendo uma faixa de legenda de um arquivo .mkv.',
  'screenshots.cost.caption': 'Estimativa de custo',
  'screenshots.cost.alt': 'Revisão de custo com a contagem de falas e tokens e o custo estimado.',
  'screenshots.queue.caption': 'Fila de tarefas',
  'screenshots.queue.alt': 'A fila de tarefas com traduções em andamento, aguardando e concluídas.',
  'screenshots.tmdb.caption': 'Contexto do TMDB',
  'screenshots.tmdb.alt':
    'Contexto de mídia buscado no TMDB, com a imagem de fundo e a sinopse do episódio.',
  'screenshots.presets.caption': 'Presets e glossário',
  'screenshots.presets.alt': 'Um preset de tradução com as regras do glossário.',
  'footer.license': 'Software livre e de código aberto, sob a licença',
  'footer.docs': 'Documentação (em inglês)',
  'footer.releases': 'Todas as versões',
  'footer.coffee': 'Me pague um café',
  'footer.source': 'Código-fonte',
  'features.title': 'Feito em torno do arquivo de legenda, não só do texto',
  'features.lead':
    'Traduz .srt, .ass, .ssa e .vtt com qualquer modelo do OpenRouter e cuida do vídeo em volta deles.',
  'features.cost.sample': 'US$ 0,042 · 18.240 tokens',
  'features.cost.title': 'Mostra o custo antes de você pagar',
  'features.cost.body':
    'Contagem de tokens e estimativa de preço com os preços atuais do OpenRouter, mais a lista do que não será traduzido.',
  'features.memory.sample': '312 de 412 falas no cache',
  'features.memory.title': 'Lembra o que já traduziu',
  'features.memory.body':
    'As falas traduzidas ficam num cache local. Reprocessar um arquivo, ou outro com as mesmas falas, sai quase de graça.',
  'features.opensubtitles.sample': 'Starlight.Courier.S01E07.srt',
  'features.opensubtitles.title': 'Funciona quando o vídeo não tem legenda',
  'features.opensubtitles.body':
    'Use um arquivo de legenda seu ou busque no OpenSubtitles pelo app, e traduza como qualquer outra.',
  'features.tmdb.sample': 'S01E07 · Starlight Courier',
  'features.tmdb.title': 'Sabe o que você está assistindo',
  'features.tmdb.body':
    'Lê o nome do arquivo e pode buscar no TMDB a sinopse e os dados do episódio para melhorar a tradução.',
  'features.presets.sample': 'senpai → senpai',
  'features.presets.title': 'Mantém seus termos consistentes',
  'features.presets.body':
    'Presets para Filme, Série, Anime, Documentário ou os seus, e um glossário para nomes, honoríficos e jargões.',
  'features.batch.sample': 'Temporada 1 · 12 arquivos',
  'features.batch.title': 'Trabalha em lote',
  'features.batch.body':
    'Traduza, extraia ou faça o mux de uma pasta ou temporada inteira de uma vez.',
  'features.tags.sample': '{\\an8}Me espera!',
  'features.tags.title': 'Não mexe na formatação',
  'features.tags.body':
    'Só o texto vai ao modelo: timestamps, estilos e tags voltam exatamente onde estavam.',
  'features.clean.sample': '[PORTA BATE] Corre! → Corre!',
  'features.clean.title': 'Limpa SRT e WebVTT antes de traduzir',
  'features.clean.body':
    'Opcional: remove trechos para surdos, tags de estilo e emojis, que ficam fora do resultado.',
  'pipeline.title': 'Três etapas, uma tarefa',
  'pipeline.lead':
    'Use cada etapa separada ou rode tudo de uma vez. Um arquivo de legenda sozinho vai direto para a tradução.',
  'pipeline.extract.title': 'Extrair',
  'pipeline.extract.body':
    'Escolha uma faixa de legenda em texto de um vídeo .mkv ou .mp4 e salve. Legendas de MP4 perdem parte da formatação.',
  'pipeline.translate.title': 'Traduzir',
  'pipeline.translate.body':
    'As falas vão para o modelo do OpenRouter que você escolheu, com as falas vizinhas como contexto. As que já estão no cache não são enviadas de novo.',
  'pipeline.remux.title': 'Mux',
  'pipeline.remux.body':
    'Embuta a faixa traduzida num novo MKV, mantendo as outras faixas e as fontes anexadas. Ou salve só o arquivo de legenda.',
  'pipeline.stepLabel': 'Etapa',
  'privacy.title': 'Sua máquina, sua chave, seus arquivos',
  'privacy.lead':
    'O BakaSub é um app desktop, não um serviço. Não há cadastro, e nada é enviado ao autor.',
  'privacy.account.title': 'Sem conta',
  'privacy.account.body':
    'Instale e use sua própria chave do OpenRouter. Você paga o OpenRouter diretamente pelo que traduz.',
  'privacy.telemetry.title': 'Sem telemetria',
  'privacy.telemetry.body':
    'Os logs ficam na sua máquina. O arquivo de log exportado esconde sua chave de API e troca sua pasta pessoal por ~.',
  'privacy.local.title': 'Chave e dados ficam locais',
  'privacy.local.body':
    'Sua chave é guardada criptografada no chaveiro do sistema, quando houver um. Configurações, cache e logs ficam na sua pasta de dados do usuário.',
  'privacy.sentTitle': 'O que sai do seu computador',
  'privacy.sent.openrouter':
    'O OpenRouter recebe o texto a traduzir, com as falas vizinhas como contexto. Recebe também suas notas, as instruções e o glossário do preset e, se você incluir, a sinopse do TMDB. Timestamps e tags não são enviados.',
  'privacy.sent.tmdb':
    'O TMDB só recebe dados se você adicionar a chave dele. Recebe o título tirado do nome do arquivo, ou o que você digitar, e, em séries, a temporada e o episódio.',
  'privacy.sent.opensubtitles':
    'O OpenSubtitles só entra se você adicionar a chave dele e abrir a busca. Ele recebe o título, a temporada e o episódio tirados do nome do arquivo, além de uma impressão digital do vídeo (o tamanho e um checksum dos primeiros e últimos 64 KiB). Se você entrou na conta, recebe também suas credenciais.',
  'privacy.sent.github':
    'O GitHub é consultado para verificar atualizações do app e ler a lista de downloads do mkvtoolnix e do ffmpeg. As ferramentas vêm dos sites dos próprios autores e são conferidas pelo SHA-256 dessa lista.',
  'privacy.guideLink': 'Leia as notas completas de privacidade no guia do usuário (em inglês)'
} as const satisfies Dictionary
