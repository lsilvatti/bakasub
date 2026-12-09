<h1 align="center">
  <img src="./docs/bakasub-logo-pt.svg" alt="BakaSub" width="560" />
</h1>

🇬🇧 [English](./README.md) · 🇧🇷 **Português**

**Extraia, traduza com IA e faça o mux das legendas dos seus vídeos `.mkv` e `.mp4`**, num app desktop ou em contêiner Docker, no seu próprio hardware.

Windows x64, Linux x64 e Docker (`linux/amd64`) · [GPL-3.0](./LICENSE) · [Site](https://bakasub.silvatti.com.br/pt/)

<p align="center">
  <a href="https://buymeacoffee.com/leosilvatto"><img src="https://img.shields.io/badge/Me%20pague%20um%20caf%C3%A9-ffdd00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black" alt="Me pague um café" /></a>
</p>

## O que faz

- **Traduz** `.srt`, `.ass`, `.ssa` e `.vtt` com qualquer modelo do [OpenRouter](https://openrouter.ai). Só o texto vai ao modelo: timestamps, estilos e tags voltam exatamente onde estavam.
- **Cuida de todo o fluxo do vídeo**: extrai uma faixa de legenda, traduz e faz o mux no vídeo (ou só salva o arquivo de legenda). Use cada etapa separada ou rode tudo de uma vez. MP4 vale como origem; o vídeo gravado é sempre MKV, e [parte da formatação das legendas se perde](./docs/user-guide.md#mp4-videos).
- **Limpa SRT e WebVTT antes de traduzir** (opcional): remove trechos para surdos, tags de estilo e emojis, que ficam fora do resultado.
- **Mostra o custo antes de você pagar**: contagem de tokens e estimativa de preço com os preços atuais do OpenRouter, mais a lista do que _não_ será traduzido.
- **Lembra o que já traduziu**: um cache local deixa o reprocessamento de um arquivo quase de graça.
- **Funciona quando o vídeo não tem legenda**: use um arquivo de legenda seu ou busque no [OpenSubtitles](https://www.opensubtitles.com/) pelo app, e traduza como qualquer outra.
- **Sabe o que você está assistindo**: lê o nome do arquivo e pode buscar sinopse e dados do episódio no TMDB para melhorar a tradução.
- **Mantém seus termos consistentes** com presets (Filme, Série, Anime, Documentário ou os seus) e um glossário para nomes, honoríficos e jargões.
- **Trabalha em lote**: traduza, extraia ou faça o mux de uma pasta ou temporada inteira de uma vez.
- **Atualiza o Jellyfin e o Bazarr** (modo Docker / servidor, opcional): avisa o Jellyfin para reescanear legendas e MKVs gravados e pede ao Bazarr um escaneamento em disco da série ou do filme afetado após cada tarefa (sem nunca buscar nem baixar legendas), com mapeamento de caminhos para Docker ou bibliotecas remotas.
- **Integra com suas bibliotecas do Sonarr e do Radarr** (modo Docker / servidor, opcional): adiciona **Séries** e **Filmes** em **Biblioteca** com cobertura de legendas no idioma-alvo, filtro para o que está sem legenda, abertura direta do tradutor por episódio, filme ou legenda existente e reescaneamento automático após cada tarefa.
- Interface em inglês e português do Brasil. Sem conta, sem telemetria; sua chave e seus vídeos ficam no seu computador.

## Instalação

Baixe a última versão na [página de downloads](https://github.com/lsilvatti/bakasub/releases):

| Sistema | Arquivo / Imagem                                                                           | Observações                                                                                                                                                                                                                                     |
| ------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows | `bakasub-<v>-setup.exe`                                                                    | O Windows pode mostrar um aviso do SmartScreen porque o instalador não é assinado. Escolha "Mais informações" → "Executar assim mesmo".                                                                                                         |
| Linux   | `bakasub-<v>.AppImage`                                                                     | `chmod +x bakasub-<v>.AppImage` e execute. A atualização automática só funciona com o AppImage.                                                                                                                                                 |
| Docker  | [`ghcr.io/lsilvatti/bakasub`](https://github.com/lsilvatti/bakasub/pkgs/container/bakasub) | Servidor headless `linux/amd64` com interface web e API somente leitura para painéis. Veja o [guia do Docker](https://bakasub.silvatti.com.br/pt/docker/), [`docs/docker.md`](./docs/docker.md) e [`docker-compose.yml`](./docker-compose.yml). |

Você pode conferir o download com o `SHA256SUMS.txt` da mesma versão.

### Docker e modo servidor

O BakaSub também roda em modo servidor sem Electron via [`src/server/`](./src/server/) (Fastify HTTP + SSE servindo a mesma interface web) e é publicado como imagem `linux/amd64` com `ffmpeg` e `mkvtoolnix` já instalados (ele nunca os baixa):

- **Volumes:** monte `/data` em **disco local** (nunca NFS/SMB, pois o modo WAL do SQLite exige travamento POSIX), `/config` como volume separado e suas pastas de mídia (por exemplo `/media`), com permissão de escrita, já que as saídas ficam ao lado de cada vídeo: toda pasta montada aparece na interface web com o mesmo caminho.
- **Nenhuma variável obrigatória:** na primeira inicialização o servidor gera a chave mestra do cofre em `/config/master_key` (faça backup). No primeiro acesso a interface web pede o código de configuração de uso único impresso no log do contêiner (`docker logs bakasub`) e pergunta como entrar: usuário e senha (opcionalmente sem pedir na rede local) ou sem login. A escolha fica em `/config/auth.json` e pode ser mudada em **Configurações → Chaves**.
- **Protegido por padrão:** o compose de exemplo publica a porta só em `127.0.0.1` (para acesso remoto, use um proxy reverso com HTTPS e defina `BAKASUB_TRUST_PROXY`) e roda somente leitura, sem capabilities e com `no-new-privileges`.
- **Autenticação e API:** a interface web usa um cookie de sessão `HttpOnly` (`bakasub_session`), enquanto `/api/v1/{health,stats,jobs}` aceita uma chave de leitura `bsk_…` gerada em **Configurações → Chaves** (para painéis como o `customapi` do [Homepage](https://gethomepage.dev)). Detalhes em [`docs/docker.md`](./docs/docker.md), [`docs/server.md`](./docs/server.md) e [`docs/api.md`](./docs/api.md).
- **A partir do código-fonte:** `npm run build:web && npm run build:server`, depois `npm run start:server -- --root ./local` (`./local/{data,config,media,output}`).

## Primeiros passos

Você precisa de uma **chave de API do OpenRouter**: crie uma em [openrouter.ai/keys](https://openrouter.ai/keys). Alguns modelos são grátis (com limite diário); os outros são cobrados por uso.

1. Abra o BakaSub. A configuração inicial pede sua chave do OpenRouter e confirma o modelo e o idioma padrão que o app escolheu para você.
2. O BakaSub usa o **mkvtoolnix** do seu sistema (103.0 ou mais novo). Sem ele, deixe o app baixar quando pedir. É o mkvtoolnix que lê os vídeos e grava `.mkv`. Para extrair legendas de MP4 é preciso também o **ffmpeg**, oferecido do mesmo jeito. Arquivos de legenda sozinhos não precisam de nenhum dos dois.
3. Opcionalmente, adicione uma chave grátis do [TMDB](https://www.themoviedb.org/settings/api) para a IA receber a sinopse como contexto.
4. Vá em **Traduzir**, solte um vídeo ou uma legenda, escolha um preset, revise o custo e confirme.

Progresso, custo e resultados ficam na **Fila**. O passo a passo completo está no [guia do usuário](./docs/user-guide.md) (em inglês).

## Modelos recomendados

Qualquer modelo do OpenRouter funciona. O app recomenda três, testados no próprio BakaSub de inglês para português do Brasil com o mesmo episódio de anime de 24 minutos (466 falas enviadas à IA, preços de dezembro de 2026):

| Modelo                | Custo      | Tempo | Concordância de gênero |
| --------------------- | ---------- | ----- | ---------------------- |
| DeepSeek V4.1 Flash   | US$ 0,0031 | 26 s  | 20/20                  |
| GPT-5.6 Luna          | US$ 0,0126 | 18 s  | 20/20                  |
| Gemini 3.1 Flash Lite | US$ 0,0188 | 14 s  | 19/20                  |

Nenhum deixou fala em inglês nem pôs fala fora do lugar. Outros nove modelos ficaram de fora; o [guia do usuário](./docs/user-guide.md#recommended-models) (em inglês) explica o teste e os motivos.

## Bom saber

- **Custo e privacidade.** Você paga o OpenRouter diretamente pelo que traduz. O texto das legendas, suas notas e o glossário são enviados ao OpenRouter. Se você adicionar uma chave do TMDB, ele recebe o título tirado do nome do arquivo, ou o que você digitar, e, em séries, a temporada e o episódio. Se você adicionar a chave do OpenSubtitles e buscar por lá, ele recebe o título, a temporada, o episódio, um hash parcial do arquivo de vídeo (o tamanho e os primeiros e últimos 64 KiB) e, se você entrou na conta, suas credenciais. O vídeo nunca é enviado. Se você ativar Jellyfin, Bazarr, Sonarr ou Radarr, o BakaSub só se comunica com os servidores que você configurou a partir do backend (suas chaves ficam criptografadas e nunca vão ao navegador; capas e fundos do Sonarr/Radarr passam por proxy e cache locais), enviando apenas consultas de biblioteca, avisos de caminhos gravados ou pedidos de escaneamento/reescaneamento do item afetado (sem nunca disparar busca ou download de legendas no Bazarr). O BakaSub também consulta o GitHub para verificar atualizações do app e ler a lista de downloads do mkvtoolnix e do ffmpeg, que só são baixados dos sites dos autores se você confirmar. Fora isso, nada é enviado sem uma ação sua, e nada vai para o autor. Detalhes no [guia do usuário](./docs/user-guide.md#privacy-what-leaves-your-computer).
- **Seus dados** ficam na pasta de dados do usuário. Atualizar ou desinstalar o app não os apaga. Versões de desenvolvimento (`npm run dev`) usam uma pasta separada e nunca tocam nos dados do app instalado:

  |         | Instalado           | Desenvolvimento         |
  | ------- | ------------------- | ----------------------- |
  | Linux   | `~/.config/bakasub` | `~/.config/bakasub-dev` |
  | Windows | `%APPDATA%\bakasub` | `%APPDATA%\bakasub-dev` |

  Banco, logs, ferramentas baixadas e cache ficam todos dentro dela. `BAKASUB_USER_DATA=<dir>` troca a pasta (testes, scripts). Detalhes em [Development](./docs/development.md#dev-data-folder) (em inglês).

- **Não suportado**: legendas em imagem (PGS, VobSub, DVB) e macOS.
- **Limitações conhecidas**: não há tela geral do lote depois de sair da página que o criou (as tarefas aparecem uma a uma na Fila); não há ajuste manual de codificação, então um arquivo mal detectado deve ser salvo de novo como UTF-8.

## Documentação

A documentação detalhada está em inglês.

- **Usando o app**: [Guia do usuário](./docs/user-guide.md) · [Reportar um problema](./docs/reporting-issues.md)
- **Contribuindo**: [CONTRIBUTING.md](./CONTRIBUTING.md) · [Desenvolvimento](./docs/development.md) · [Arquitetura](./docs/architecture.md)
- **Internos**: [IPC](./docs/ipc.md) · [Docker](./docs/docker.md) · [Servidor headless](./docs/server.md) · [API read-only](./docs/api.md) · [Sidecars](./docs/sidecars.md) · [Banco de dados](./docs/database.md) · [Parsing de legendas](./docs/parsing.md) · [Cache de tradução](./docs/job-memory.md) · [Tradução LLM](./docs/llm.md) · [Jobs](./docs/jobs.md) · [Preflight](./docs/preflight.md) · [Limites e retries](./docs/rate-limits.md) · [Presets](./docs/presets.md) · [Contexto de mídia](./docs/media-context.md) · [Legendas externas](./docs/subtitle-sources.md) · [Integrações](./docs/integrations.md) · [Logging](./docs/logging.md) · [Renderer](./docs/renderer.md) · [Tokens de marca](./docs/brand-tokens.md) · [Diretrizes de interface e redação](./docs/ui-guidelines.md) · [Site](./docs/site.md) · [Build e release](./docs/release.md)

## Suporte e contribuição

Achou um bug ou tem uma ideia? [Abra uma issue](https://github.com/lsilvatti/bakasub/issues/new/choose); o [guia](./docs/reporting-issues.md) diz o que incluir. Pull requests são bem-vindos depois de uma conversa numa issue: veja o [CONTRIBUTING.md](./CONTRIBUTING.md).

## Licença

O BakaSub é software livre sob a [GNU GPL v3](./LICENSE). ffmpeg e mkvtoolnix são programas separados, instalados ou baixados por você e executados como processos externos; mantêm suas próprias licenças. Os dados de filmes e séries vêm do TMDB (atribuição exibida no app); este produto usa a API do TMDB, mas não é endossado nem certificado por ele.
