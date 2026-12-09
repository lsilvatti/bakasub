<h1 align="center">
  <img src="./docs/bakasub-logo-pt.svg" alt="BakaSub" width="560" />
</h1>

🇬🇧 [English](./README.md) · 🇧🇷 **Português**

**Extraia, traduza com IA e faça o mux das legendas dos seus vídeos `.mkv` e `.mp4`**, num app desktop ou em contêiner Docker, no seu computador ou servidor.

Windows x64, Linux x64 e Docker (`linux/amd64`) · [GPL-3.0](./LICENSE) · [Site](https://bakasub.silvatti.com.br/pt/)

<p align="center">
  <a href="https://buymeacoffee.com/leosilvatto"><img src="https://img.shields.io/badge/Me%20pague%20um%20caf%C3%A9-ffdd00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black" alt="Me pague um café" /></a>
</p>

## O que faz

- **Traduz** `.srt`, `.ass`, `.ssa` e `.vtt` com qualquer modelo do [OpenRouter](https://openrouter.ai). Só o texto vai ao modelo: timestamps, estilos e tags voltam exatamente onde estavam.
- **Cuida de todo o fluxo do vídeo**: extrai uma faixa de legenda, traduz e faz o mux no vídeo (ou só salva o arquivo de legenda). Use cada etapa separada ou rode tudo de uma vez. Aceita MP4 como entrada; o vídeo gravado é sempre MKV, e [parte da formatação das legendas se perde](./docs/user-guide.md#mp4-videos).
- **Limpa SRT e WebVTT antes de traduzir** (opcional): remove trechos para surdos, tags de estilo e emojis, que ficam fora do resultado.
- **Mostra o custo antes de você pagar**: contagem de tokens e estimativa de preço com os preços atuais do OpenRouter, mais a lista do que _não_ será traduzido.
- **Lembra o que já traduziu**: um cache local deixa o reprocessamento de um arquivo quase de graça.
- **Funciona quando o vídeo não tem legenda**: use um arquivo de legenda seu ou busque no [OpenSubtitles](https://www.opensubtitles.com/) pelo app e traduza como qualquer legenda.
- **Sabe o que você está assistindo**: lê o nome do arquivo e pode buscar sinopse e dados do episódio no TMDB para melhorar a tradução.
- **Mantém seus termos consistentes** com presets (Filme, Série, Anime, Documentário ou os seus) e um glossário para nomes, honoríficos e jargões.
- **Trabalha em lote**: traduza, extraia ou faça o mux de uma pasta ou temporada inteira de uma vez.
- **Atualiza o Jellyfin e o Bazarr** (modo Docker / servidor, opcional): após cada tarefa, o Jellyfin reescaneia os arquivos novos e o Bazarr reescaneia o disco. Nenhum dos dois busca nem baixa legendas.
- **Navega pelas suas bibliotecas do Sonarr e do Radarr** (modo Docker / servidor, opcional): veja quais títulos estão sem legenda no seu idioma e traduza com um clique.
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

A imagem roda o mesmo app sem janela, com interface web. Monte `/data` e `/config` em volumes separados no disco local (não em NFS/SMB) e suas pastas de mídia, com permissão de escrita. Inicie, abra a interface web e informe o código de configuração de `docker logs bakasub`. Volumes, permissões, acesso remoto e a integração com o Homepage estão no [guia do Docker](./docs/docker.md). O funcionamento do servidor está em [`docs/server.md`](./docs/server.md) e a API dos painéis em [`docs/api.md`](./docs/api.md).

## Primeiros passos

Você precisa de uma **chave de API do OpenRouter**: crie uma em [openrouter.ai/keys](https://openrouter.ai/keys). Alguns modelos são grátis (com limite diário); os outros são cobrados por uso.

1. Abra o BakaSub. A configuração inicial pede sua chave do OpenRouter e confirma o modelo e o idioma padrão que o app escolheu para você.
2. O BakaSub usa o **mkvtoolnix** do seu sistema (103.0 ou mais novo). Sem ele, deixe o app baixar quando pedir. É o mkvtoolnix que lê os vídeos e grava `.mkv`. Para extrair legendas de MP4 é preciso também o **ffmpeg**, oferecido do mesmo jeito. Arquivos de legenda sozinhos não precisam de nenhum dos dois.
3. Opcionalmente, adicione uma chave grátis do [TMDB](https://www.themoviedb.org/settings/api) para a IA receber a sinopse como contexto.
4. Vá em **Traduzir**, solte um vídeo ou uma legenda, escolha um preset, revise o custo e confirme.

Progresso, custo e resultados ficam na **Fila**. O passo a passo completo está no [guia do usuário](./docs/user-guide.md).

## Modelos recomendados

Qualquer modelo do OpenRouter funciona. O app recomenda três, testados no próprio BakaSub de inglês para português do Brasil com o mesmo episódio de anime de 24 minutos (466 falas enviadas à IA, preços de dezembro de 2026):

| Modelo                | Custo      | Tempo | Concordância de gênero |
| --------------------- | ---------- | ----- | ---------------------- |
| DeepSeek V4.1 Flash   | US$ 0,0031 | 26 s  | 20/20                  |
| GPT-5.6 Luna          | US$ 0,0126 | 18 s  | 20/20                  |
| Gemini 3.1 Flash Lite | US$ 0,0188 | 14 s  | 19/20                  |

Nenhum deixou fala em inglês nem pôs fala fora do lugar. Outros nove modelos ficaram de fora; o [guia do usuário](./docs/user-guide.md#recommended-models) explica o teste e os motivos.

## Bom saber

- **Custo e privacidade.** Você paga o OpenRouter diretamente pelo que traduz. O texto das legendas, suas notas e o glossário são enviados ao OpenRouter. Se você adicionar uma chave do TMDB, ele recebe o título tirado do nome do arquivo, ou o que você digitar, e, em séries, a temporada e o episódio. Se você adicionar a chave do OpenSubtitles e buscar por lá, ele recebe o título, a temporada, o episódio, um hash parcial do arquivo de vídeo (o tamanho e os primeiros e últimos 64 KiB) e, se você entrou na conta, suas credenciais. O vídeo nunca é enviado. Se você ativar Jellyfin, Bazarr, Sonarr ou Radarr, o BakaSub só se comunica com os servidores que você configurou a partir do backend (suas chaves ficam criptografadas e nunca vão ao navegador; capas e fundos do Sonarr/Radarr passam por proxy e cache locais), enviando apenas consultas de biblioteca, avisos de caminhos gravados ou pedidos de escaneamento/reescaneamento do item afetado (sem nunca disparar busca ou download de legendas no Bazarr). O BakaSub também consulta o GitHub para verificar atualizações do app e ler a lista de downloads do mkvtoolnix e do ffmpeg, que só são baixados dos sites dos autores se você confirmar. Fora isso, nada é enviado sem uma ação sua, e nada vai para o autor. Detalhes no [guia do usuário](./docs/user-guide.md#privacy-what-leaves-your-computer).
- **Seus dados** ficam na pasta de dados do usuário. Atualizar ou desinstalar o app não os apaga. Versões de desenvolvimento (`npm run dev`) usam uma pasta separada e nunca tocam nos dados do app instalado:

  |         | Instalado           | Desenvolvimento         |
  | ------- | ------------------- | ----------------------- |
  | Linux   | `~/.config/bakasub` | `~/.config/bakasub-dev` |
  | Windows | `%APPDATA%\bakasub` | `%APPDATA%\bakasub-dev` |

  Banco, logs, ferramentas baixadas e cache ficam todos dentro dela. `BAKASUB_USER_DATA=<dir>` troca a pasta (testes, scripts). Detalhes em [Desenvolvimento](./docs/development.md#dev-data-folder).

- **Não suportado**: legendas em imagem (PGS, VobSub, DVB) e macOS.
- **Limitações conhecidas**: não há tela geral do lote depois de sair da página que o criou (as tarefas aparecem uma a uma na Fila); não há ajuste manual de codificação, então um arquivo mal detectado deve ser salvo de novo como UTF-8.

## Documentação

A documentação está em inglês.

- **Usando o app**: [Guia do usuário](./docs/user-guide.md) · [Docker](./docs/docker.md) · [API somente leitura](./docs/api.md) · [Reportar um problema](./docs/reporting-issues.md)
- **Contribuindo**: [CONTRIBUTING.md](./CONTRIBUTING.md) · [Desenvolvimento](./docs/development.md) · [Arquitetura](./docs/architecture.md)
- **Internos**: [IPC](./docs/ipc.md) · [Servidor headless](./docs/server.md) · [Sidecars (ffmpeg e mkvtoolnix)](./docs/sidecars.md) · [Banco de dados](./docs/database.md) · [Leitura de legendas](./docs/parsing.md) · [Cache de tradução](./docs/job-memory.md) · [Tradução com IA](./docs/llm.md) · [Tarefas](./docs/jobs.md) · [Estimativa de custo](./docs/preflight.md) · [Limites e novas tentativas](./docs/rate-limits.md) · [Presets](./docs/presets.md) · [Contexto da obra](./docs/media-context.md) · [Legendas externas](./docs/subtitle-sources.md) · [Integrações](./docs/integrations.md) · [Logs](./docs/logging.md) · [Notificações](./docs/notifications.md) · [Interface](./docs/renderer.md) · [Tokens de marca](./docs/brand-tokens.md) · [Diretrizes de interface e redação](./docs/ui-guidelines.md) · [Site](./docs/site.md) · [Build e release](./docs/release.md)

## Suporte e contribuição

Achou um bug ou tem uma ideia? [Abra uma issue](https://github.com/lsilvatti/bakasub/issues/new/choose); o [guia](./docs/reporting-issues.md) diz o que incluir. Pull requests são bem-vindos depois de uma conversa numa issue: veja o [CONTRIBUTING.md](./CONTRIBUTING.md).

## Licença

O BakaSub é software livre sob a [GNU GPL v3](./LICENSE). ffmpeg e mkvtoolnix são programas separados, instalados ou baixados por você e executados como processos externos; mantêm suas próprias licenças. Os dados de filmes e séries vêm do TMDB (atribuição exibida no app); este produto usa a API do TMDB, mas não é endossado nem certificado por ele.
