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
  'nav.download': 'Baixar',
  'nav.docker': 'Docker',
  'nav.dockerLabel': 'Versão Docker',
  'nav.docs': 'Docs',
  'nav.docsLabel': 'Docs (em inglês)',
  'nav.github': 'GitHub',
  'nav.githubLabel': 'BakaSub no GitHub',
  'nav.primary': 'Principal',
  'nav.language': 'Idioma',
  'nav.menuOpen': 'Abrir menu',
  'nav.menuClose': 'Fechar menu',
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
  'downloadPage.meta.title': 'Baixar o BakaSub para Windows e Linux',
  'downloadPage.meta.description':
    'Instaladores, pacotes portáteis e versões anteriores do app desktop BakaSub para Windows e Linux.',
  'downloadPage.title': 'Baixar o BakaSub',
  'downloadPage.lead':
    'App desktop para Windows e Linux (x64). A atualização pelo app funciona com o instalador do Windows e com o AppImage.',
  'downloadPage.released': 'Versão {version}, lançada em {date}',
  'downloadPage.col.system': 'Sistema',
  'downloadPage.col.package': 'Pacote',
  'downloadPage.col.file': 'Arquivo e SHA-256',
  'downloadPage.col.size': 'Tamanho',
  'downloadPage.col.action': 'Baixar',
  'downloadPage.kind.windowsSetup': 'Instalador',
  'downloadPage.kind.linuxAppImage': 'AppImage',
  'downloadPage.kind.windowsZip': 'Portátil (.zip)',
  'downloadPage.kind.linuxTarGz': 'Portátil (.tar.gz)',
  'downloadPage.button': 'Baixar',
  'downloadPage.buttonLabel': 'Baixar {file}',
  'downloadPage.checksums': 'SHA-256 de todos os arquivos (SHA256SUMS.txt)',
  'downloadPage.earlierTitle': 'Versões anteriores',
  'downloadPage.col.version': 'Versão',
  'downloadPage.col.date': 'Data',
  'downloadPage.dockerQuestion': 'Vai rodar num servidor doméstico ou NAS?',
  'downloadPage.dockerLink': 'Use a versão Docker',
  'downloadPage.unavailable':
    'Não foi possível carregar a lista de downloads ao gerar esta página.',
  'downloadPage.unavailableLink': 'Ver os arquivos no GitHub',
  'downloadPage.note.smartscreen':
    'O Windows pode avisar do SmartScreen porque o instalador não é assinado. Confira o SHA-256 e escolha "Mais informações" → "Executar assim mesmo".',
  'downloadPage.note.appimage': 'No Linux, dê permissão de execução ao AppImage (chmod +x) e então execute-o.',
  'hero.source': 'Ver código-fonte',
  'hero.platforms': 'Windows x64 · Linux x64 · Software livre e de código aberto',
  'screenshots.title': 'Por dentro do app',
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
  'screenshots.cost.alt':
    'Revisão de custo com o custo estimado e quantas falas vão para a IA ou vêm do cache.',
  'screenshots.queue.caption': 'Fila de tarefas',
  'screenshots.queue.alt': 'A fila de tarefas com traduções em andamento, aguardando e concluídas.',
  'screenshots.tmdb.caption': 'Contexto do TMDB',
  'screenshots.tmdb.alt':
    'Contexto de mídia buscado no TMDB, com a imagem de fundo e a sinopse do episódio.',
  'screenshots.presets.caption': 'Presets e glossário',
  'screenshots.presets.alt': 'Um preset de tradução com as regras do glossário.',
  'footer.license': 'Software livre e de código aberto, sob a licença',
  'footer.docker': 'Docker',
  'footer.docs': 'Documentação (em inglês)',
  'footer.releases': 'Todas as versões',
  'footer.coffee': 'Me pague um café',
  'footer.source': 'Código-fonte',
  'features.title': 'Feito para arquivos de legenda',
  'features.lead':
    'Traduz .srt, .ass, .ssa e .vtt com qualquer modelo do OpenRouter e cuida também do vídeo.',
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
    'Embuta a faixa traduzida no próprio MKV, mantendo as outras faixas e as fontes anexadas. Ou salve só o arquivo de legenda.',
  'pipeline.stepLabel': 'Etapa',
  'privacy.title': 'Roda no seu computador',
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
  'privacy.guideLink': 'Leia as notas completas de privacidade no guia do usuário (em inglês)',
  'otherVersions.title': 'Outras versões e Docker',
  'otherVersions.lead':
    'Rode o BakaSub em um servidor doméstico ou NAS com Docker, ou escolha outro pacote desktop.',
  'otherVersions.dockerTitle': 'Servidor Docker (linux/amd64)',
  'otherVersions.dockerBody':
    'O mesmo app, aberto no navegador. As ferramentas de vídeo (ffmpeg e mkvtoolnix) já vêm na imagem, e uma API somente leitura alimenta painéis como o Homepage.',
  'otherVersions.dockerCta': 'Guia do Docker e Homepage',
  'otherVersions.ghcrCta': 'Ver imagem no GHCR',
  'otherVersions.releasesCta': 'Todas as versões desktop',
  'otherVersions.docsLink': 'Docs do Docker (em inglês)',
  'otherVersions.apiLink': 'Docs da API somente leitura (em inglês)',
  'code.copy': 'Copiar',
  'code.copied': 'Copiado',
  'code.copyLabel': 'Copiar {label}',
  'docker.meta.title': 'BakaSub no Docker: tradução de legendas no seu servidor',
  'docker.meta.description':
    'Rode o BakaSub em Docker (linux/amd64) com interface web, volumes locais e API somente leitura para o Homepage.',
  'docker.title': 'BakaSub no Docker',
  'docker.lead':
    'A interface, os presets e o cache de tradução do BakaSub, rodando no seu servidor e abertos pelo navegador.',
  'docker.ghcrCta': 'Ver imagem no GHCR',
  'docker.docsCta': 'Documentação do Docker (em inglês)',
  'docker.apiDocsCta': 'Documentação da API (em inglês)',
  'docker.audienceTitle': 'Para quem é',
  'docker.audienceBody':
    'Use o Docker quando seus vídeos já estiverem em um servidor ou NAS e você quiser abrir o BakaSub pelo navegador da rede. Uso individual: um usuário e uma senha protegem a interface web, e os arquivos vêm das pastas montadas (sem upload pelo navegador).',
  'docker.specsTitle': 'Requisitos',
  'docker.specs.arch.label': 'Arquitetura',
  'docker.specs.arch.value': 'Somente linux/amd64 (sem imagem arm64).',
  'docker.specs.tools.label': 'Ferramentas de vídeo',
  'docker.specs.tools.value': 'ffmpeg e mkvtoolnix já vêm instalados na imagem.',
  'docker.specs.port.label': 'Porta e TLS',
  'docker.specs.port.value':
    'Escuta em HTTP na porta 6565. Use Caddy, Nginx ou Traefik na frente para HTTPS.',
  'docker.specs.user.label': 'Usuário do container',
  'docker.specs.user.value': 'Executa sem root, como UID/GID 1000:1000.',
  'docker.volumesTitle': 'Volumes',
  'docker.volumesLead':
    'Mantenha /data em disco local. Só as pastas de mídia podem apontar para compartilhamentos de rede.',
  'docker.volumes.colPath': 'Pasta no container',
  'docker.volumes.colPurpose': 'Função',
  'docker.volumes.colNotes': 'Observações',
  'docker.volumes.data.purpose': 'Banco SQLite (bakasub.db), logs e cache de tradução',
  'docker.volumes.data.notes':
    'Somente disco local (ext4, xfs, btrfs). Nunca coloque /data em NFS ou SMB.',
  'docker.volumes.config.purpose':
    'Chave mestra do cofre (master_key) e configuração de login (auth.json), geradas na primeira inicialização',
  'docker.volumes.config.notes':
    'Use um volume nomeado ou uma pasta, separado do /data, e faça backup.',
  'docker.volumes.media.purpose': 'Vídeos e legendas de origem',
  'docker.volumes.media.notes':
    'Toda pasta montada aparece no navegador de arquivos com o mesmo caminho. Precisa de permissão de escrita para UID/GID 1000: as legendas são salvas ao lado de cada vídeo e o mux substitui o vídeo.',
  'docker.installTitle': 'Instalação e execução',
  'docker.installLead':
    'O Docker Compose é recomendado. Nenhuma variável de ambiente é obrigatória.',
  'docker.composeStep1':
    '1. Salve o docker-compose.yml apontando para sua pasta de mídia. As saídas são gravadas junto dos vídeos.',
  'docker.composeStep1Label': 'docker-compose.yml',
  'docker.composeStep2':
    '2. Suba o container, copie o código de configuração de docker logs bakasub, abra http://localhost:6565 e digite-o. Escolha um usuário e uma senha, ou "Sem login".',
  'docker.composeStep2Label': 'Subir o container',
  'docker.composeStep3':
    '3. Faça backup da chave mestra em /config. Sem ela, as chaves de API salvas se perdem.',
  'docker.composeStep3Label': 'Backup da chave mestra',
  'docker.runTitle': 'Ou execute com docker run',
  'docker.runLabel': 'docker run',
  'docker.proxyNote':
    'A porta só responde nesta máquina. Para outros aparelhos, use um proxy reverso com HTTPS: encaminhe Host e X-Forwarded-Proto: https, desative o buffering em /api/events e defina BAKASUB_TRUST_PROXY. Liste também seu domínio em BAKASUB_ALLOWED_HOSTS, ou toda requisição recebe 403 Host not allowed.',
  'docker.envTitle': 'Variáveis de ambiente opcionais',
  'docker.env.colName': 'Variável',
  'docker.env.colDefault': 'Padrão',
  'docker.env.colDesc': 'O que configura',
  'docker.env.trustProxy':
    'IPs ou redes do seu proxy reverso, separados por vírgula. Mantém por visitante o limite de tentativas de login e a verificação de rede local.',
  'docker.env.allowedHosts':
    'Nomes de domínio do seu proxy reverso, separados por vírgula, sem protocolo nem porta (bakasub.example.com). Obrigatório para um domínio público; IPs, localhost e nomes caseiros (.local, .lan) não precisam.',
  'docker.signInTitle': 'Esqueceu a senha',
  'docker.signInLead':
    'Apague o auth.json do /config e reinicie o container. O BakaSub pergunta de novo como entrar, e todos os navegadores são desconectados.',
  'docker.signInLabel': 'Redefinir o login',
  'docker.apiTitle': 'Widget do Homepage e API somente leitura',
  'docker.apiLead':
    'Integre painéis como o Homepage usando uma chave de API gerada em Configurações → Chaves. Essa chave nunca expõe caminhos, falas, prompts ou chaves salvas, nem cria ou cancela tarefas.',
  'docker.apiStepsTitle': 'Configurar no Homepage',
  'docker.apiStep1':
    '1. Entre no BakaSub, abra Configurações → Chaves e gere uma chave de leitura (bsk_…).',
  'docker.apiStep2': '2. Adicione o bloco customapi abaixo ao services.yaml do Homepage.',
  'docker.apiStep3':
    '3. O layout compacto do Homepage mostra até 4 campos. Escolha os 4 que preferir.',
  'docker.apiYamlLabel': 'Homepage services.yaml (customapi)',
  'docker.apiEndpointsTitle': 'Endpoints disponíveis',
  'docker.api.endpoints.health': 'Estado do servidor e do banco sem detalhes sensíveis.',
  'docker.api.endpoints.stats':
    'Totais da fila, taxa de acerto do cache, falas em cache e custo em dólar.',
  'docker.api.endpoints.jobs': 'Lista paginada das tarefas recentes com estado, progresso e custo.',
  'docker.apiMoreLink': 'Ver especificação completa da API e exemplos de resposta (em inglês)',
  'docker.moreDocsLink': 'Ver guia de backup, atualização e proxy reverso (em inglês)'
} as const satisfies Dictionary
