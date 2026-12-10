import type { LocaleShape } from '../../locale-shape'
import type { errors as en } from '../en/errors'

export const errors: LocaleShape<typeof en> = {
  NETWORK: 'Não foi possível acessar o servidor. Verifique sua conexão e tente de novo.',
  INVALID_MANIFEST: 'A lista de download das ferramentas é inválida. Tente mais tarde.',
  CHECKSUM_MISMATCH:
    'O arquivo baixado não passou na verificação de integridade e foi descartado. Instale de novo.',
  EXTRACT_FAILED: 'Não foi possível descompactar a ferramenta baixada. Instale de novo.',
  PROBE_FAILED: 'A ferramenta instalada não iniciou. Reinstale em Configurações.',
  PROCESS_TIMEOUT: 'Uma ferramenta de vídeo demorou demais e foi interrompida. Tente de novo.',
  UNSUPPORTED_PLATFORM: 'Esta ferramenta não está disponível para o seu sistema.',
  SIDECAR_BUSY: 'As ferramentas de vídeo já estão sendo instaladas. Aguarde terminar.',
  SIDECAR_MISSING:
    'O mkvtoolnix não está instalado. Instale em Configurações → Avançado → Ferramentas de vídeo.',
  FFMPEG_MISSING:
    'O ffmpeg não foi encontrado. Ele é necessário para extrair legendas de MP4. Baixe em Configurações → Avançado → Ferramentas de vídeo ou instale no sistema.',
  UNKNOWN_TOOL:
    'Ferramenta desconhecida. Tente de novo. Se continuar, veja Configurações → Sobre → Abrir logs.',
  CANCELLED: 'Cancelado.',
  MEMORY_BUSY: 'O cache de tradução está ocupado. Tente quando as tarefas em andamento terminarem.',
  LLM_AUTH: 'O OpenRouter recusou a chave de API. Confira em Configurações.',
  LLM_CREDITS: 'Seus créditos do OpenRouter acabaram. Adicione créditos e tente a tarefa de novo.',
  LLM_BAD_REQUEST: 'O modelo recusou a requisição. Tente outro modelo.',
  LLM_UNAVAILABLE:
    'O modelo está indisponível no momento. Tente mais tarde ou escolha outro modelo.',
  LLM_DAILY_LIMIT:
    'O limite diário dos modelos grátis acabou. O que foi traduzido fica salvo, então tente de novo depois para continuar.',
  LLM_UNKNOWN_MODEL: 'Este modelo não está mais disponível no OpenRouter. Escolha outro.',
  LLM_TOO_MANY_FAILURES: 'Muitas falas não puderam ser traduzidas. Tente outro modelo ou preset.',
  LLM_NO_ENDPOINT:
    'Nenhum provedor aceitou este modelo com suas regras de privacidade no OpenRouter. Revise essas regras lá ou escolha outro modelo.',
  LLM_REASONING_BUDGET:
    'O modelo atingiu o limite interno antes de gerar a tradução. Escolha outro modelo.',
  INVALID_PATH: 'Este arquivo ou pasta não pode ser usado. Escolha de novo.',
  OUTPUT_NOT_WRITABLE:
    'O BakaSub não consegue gravar na pasta deste arquivo. Os resultados são salvos nessa pasta, então permita a escrita nela.',
  FILE_IN_USE:
    'Outro programa está usando o vídeo, então ele não pôde ser substituído. Feche-o (um player, por exemplo) e tente de novo.',
  DISK_FULL:
    'Não há espaço livre em disco onde está o arquivo de origem. Libere espaço e tente de novo.',
  PRESET_NOT_FOUND: 'Este preset não existe mais. Escolha outro.',
  PRESET_IN_USE:
    'Uma tarefa na fila ou em andamento usa este preset. Espere terminar ou cancele a tarefa.',
  PRESET_NAME_TAKEN: 'Já existe um preset com este nome. Use outro.',
  PRESET_READ_ONLY: 'Presets do BakaSub não podem ser alterados. Duplique para editar uma cópia.',
  MODEL_NOT_SET:
    'Escolha um modelo primeiro. Em Modelos, adicione um aos favoritos e defina como padrão.',
  INVALID_PRESET_FILE:
    'Este arquivo não é de presets do BakaSub. Escolha um .json exportado pelo app.',
  INVALID_INPUT: 'Algum dado enviado não é válido. Revise o que preencheu e tente de novo.',
  JOB_NOT_FOUND: 'Esta tarefa não existe mais. Veja a Fila.',
  JOB_INVALID_STATE: 'Essa ação não vale para a tarefa agora. Veja o status dela na Fila.',
  JOB_ARCHIVED:
    'Esta tarefa foi arquivada e não pode rodar de novo. Crie-a outra vez a partir do arquivo.',
  BATCH_NOT_FOUND: 'Este lote não existe mais. Veja a Fila.',
  MEDIA_TOOL_FAILED:
    'O mkvtoolnix não conseguiu processar este arquivo. Tente de novo ou confira se o arquivo abre. Se continuar falhando, veja Configurações → Sobre → Abrir logs.',
  INVALID_SUBTITLE: 'Não foi possível ler este arquivo de legenda. Escolha outro arquivo.',
  CLEANUP_REMOVED_ALL:
    'A limpeza removeria todas as falas desta legenda. Crie a tarefa de novo com menos opções de limpeza.',
  SETTINGS_CONFLICT:
    'O modelo e o idioma padrão precisam continuar nas suas listas. Escolha outro padrão antes de remover.',
  TARGET_LANG_NOT_SET:
    'Escolha um idioma de destino primeiro. Adicione um em Configurações → Tradução e defina como padrão.',
  TMDB_AUTH: 'O TMDB recusou a chave. Confira em Configurações.',
  TMDB_KEY_MISSING: 'Adicione uma chave do TMDB em Configurações para buscar obras. É opcional.',
  OPENSUBTITLES_AUTH:
    'O OpenSubtitles recusou a chave de API ou a conta. Confira em Configurações. A conta usa o nome de usuário, não o e-mail.',
  OPENSUBTITLES_KEY_MISSING:
    'Adicione uma chave de API do OpenSubtitles em Configurações para buscar legendas.',
  OPENSUBTITLES_QUOTA:
    'Os downloads de hoje no OpenSubtitles acabaram. Tente amanhã ou entre na sua conta em Configurações para ter um limite maior.',
  OPENSUBTITLES_UNAVAILABLE: 'O OpenSubtitles está fora do ar agora. Tente mais tarde.',
  JELLYFIN_DISABLED:
    'A integração com o Jellyfin está desligada. Ative em Configurações → Integrações.',
  JELLYFIN_UNCONFIGURED:
    'Adicione a URL do servidor e a chave de API do Jellyfin em Configurações → Integrações.',
  JELLYFIN_AUTH: 'O Jellyfin recusou a chave de API. Confira em Configurações → Integrações.',
  JELLYFIN_UNREACHABLE:
    'Não foi possível acessar o servidor Jellyfin. Confira a URL e se ele está no ar.',
  JELLYFIN_TIMEOUT: 'O Jellyfin demorou demais para responder. Confira o servidor e tente de novo.',
  JELLYFIN_HTTP:
    'O Jellyfin respondeu com um erro inesperado. Tente de novo. Se continuar, confira o Jellyfin e veja Configurações → Sobre → Abrir logs.',
  BAZARR_DISABLED:
    'A integração com o Bazarr está desligada. Ative em Configurações → Integrações.',
  BAZARR_UNCONFIGURED:
    'Adicione a URL do servidor e a chave de API do Bazarr em Configurações → Integrações.',
  BAZARR_AUTH: 'O Bazarr recusou a chave de API. Confira em Configurações → Integrações.',
  BAZARR_UNREACHABLE:
    'Não foi possível acessar o servidor Bazarr. Confira a URL e se ele está no ar.',
  BAZARR_TIMEOUT: 'O Bazarr demorou demais para responder. Confira o servidor e tente de novo.',
  BAZARR_HTTP:
    'O Bazarr respondeu com um erro inesperado. Tente de novo. Se continuar, confira o Bazarr e veja Configurações → Sobre → Abrir logs.',
  SONARR_DISABLED:
    'A integração com o Sonarr está desligada. Ative em Configurações → Integrações.',
  SONARR_UNCONFIGURED:
    'Adicione a URL do servidor e a chave de API do Sonarr em Configurações → Integrações.',
  SONARR_AUTH: 'O Sonarr recusou a chave de API. Confira em Configurações → Integrações.',
  SONARR_UNREACHABLE:
    'Não foi possível acessar o servidor Sonarr. Confira a URL e se ele está no ar.',
  SONARR_TIMEOUT: 'O Sonarr demorou demais para responder. Confira o servidor e tente de novo.',
  SONARR_UNSUPPORTED_VERSION:
    'O Sonarr precisa estar na versão 3 ou superior. Atualize o Sonarr e tente de novo.',
  SONARR_HTTP:
    'O Sonarr respondeu com um erro inesperado. Tente de novo. Se continuar, confira o Sonarr e veja Configurações → Sobre → Abrir logs.',
  RADARR_DISABLED:
    'A integração com o Radarr está desligada. Ative em Configurações → Integrações.',
  RADARR_UNCONFIGURED:
    'Adicione a URL do servidor e a chave de API do Radarr em Configurações → Integrações.',
  RADARR_AUTH: 'O Radarr recusou a chave de API. Confira em Configurações → Integrações.',
  RADARR_UNREACHABLE:
    'Não foi possível acessar o servidor Radarr. Confira a URL e se ele está no ar.',
  RADARR_TIMEOUT: 'O Radarr demorou demais para responder. Confira o servidor e tente de novo.',
  RADARR_UNSUPPORTED_VERSION:
    'O Radarr precisa estar na versão 3 ou superior. Atualize o Radarr e tente de novo.',
  RADARR_HTTP:
    'O Radarr respondeu com um erro inesperado. Tente de novo. Se continuar, confira o Radarr e veja Configurações → Sobre → Abrir logs.',
  INTEGRATIONS_DISABLED: 'As integrações estão desativadas nesta versão.',
  URL_NOT_ALLOWED: 'Este link não pode ser aberto pelo BakaSub.',
  UPDATE_UNSUPPORTED:
    'Atualizações só são instaladas no AppImage ou no instalador do Windows. Baixe a nova versão na página de download.',
  UPDATE_NOT_READY:
    'Nenhuma atualização está pronta para instalar. Verifique atualizações em Configurações → Sobre.',
  UPDATE_JOBS_ACTIVE:
    'Há tarefas em andamento. Confirme para interrompê-las e instalar a atualização.',
  NOT_AVAILABLE_ON_SERVER: 'Isso só está disponível no app para desktop.',
  UNAUTHORIZED: 'Sua sessão terminou. Entre de novo.',
  INVALID_CREDENTIALS: 'Usuário ou senha incorretos.',
  SETUP_DONE: 'O acesso já foi configurado. Recarregue a página para entrar.',
  INVALID_SETUP_CODE: 'Código de configuração incorreto. Copie de novo do log do servidor.',
  FORBIDDEN: 'A requisição foi bloqueada. Recarregue o BakaSub.',
  RATE_LIMITED: 'Muitas tentativas inválidas. Aguarde um instante e tente de novo.',
  INTERNAL:
    'Algo deu errado dentro do BakaSub. Tente de novo. Se continuar, veja Configurações → Sobre → Abrir logs.',
  SERVER_UNREACHABLE:
    'O servidor do BakaSub não respondeu. Confira se ele está rodando e tente de novo.',
  SIDECAR_MISSING_web:
    'O servidor não tem um mkvtoolnix compatível. Instale na imagem do contêiner ou no PATH do servidor e reinicie.',
  FFMPEG_MISSING_web:
    'O servidor não tem um ffmpeg compatível. Instale na imagem do contêiner ou no PATH do servidor e reinicie.',
  unexpected:
    'Algo deu errado. Tente de novo. Se continuar, veja Configurações → Sobre → Abrir logs.',
  unknown:
    'Algo deu errado ({{code}}). Tente de novo. Se continuar, veja Configurações → Sobre → Abrir logs.'
}
