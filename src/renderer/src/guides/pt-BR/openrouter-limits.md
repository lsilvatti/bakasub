# Limites, esperas e novas tentativas

O OpenRouter limita a frequência de chamadas a alguns modelos. O BakaSub controla esses limites por você: espaça as requisições, espera quando o OpenRouter pede e tenta de novo quando uma requisição falha. Normalmente você não precisa mudar nada.

## Modelos grátis e pagos

**Modelos grátis** (os terminados em `:free`) têm limites para toda conta:

- **20 requisições por minuto**;
- **50 requisições por dia** se você comprou menos de US$ 10 em créditos do OpenRouter no total;
- **1000 requisições por dia** a partir de US$ 10 comprados (conta o que você já comprou em qualquer momento, não o saldo atual).

A contagem diária zera às **00:00 UTC** (21:00 no horário de Brasília). O BakaSub lê o seu patamar no OpenRouter. Você não precisa informar se adicionou créditos.

**Modelos pagos** não têm limite do próprio OpenRouter. A empresa que roda o modelo ainda pode estar ocupada e pedir ao BakaSub que diminua o ritmo por um instante.

Quantas requisições um arquivo usa? Mais ou menos uma a cada 40 falas que não estão no cache de tradução, mais algumas para corrigir falas que o modelo errou. Um episódio de 24 minutos costuma usar de 8 a 12 requisições. Antes de traduzir, o BakaSub mostra de quantas requisições a tarefa precisa e quantas restam hoje. Ele pede confirmação quando não forem suficientes.

## O que pode aparecer na fila

- **Aguardando o limite de requisições**: o BakaSub está espaçando as requisições para não passar do limite por minuto. A tarefa continua sozinha.
- **Pausado após limite de requisições**: o OpenRouter pediu ao BakaSub que diminuísse o ritmo. Todas as tarefas que usam o mesmo tipo de modelo (grátis ou pago) esperam juntas e depois continuam.
- **Tentando de novo**: uma requisição falhou (rede, provedor ocupado). O BakaSub espera um pouco mais a cada vez e tenta outra vez. Se uma parte do arquivo continuar falhando, ele espera um minuto, depois dois, e tenta essa parte de novo antes de desistir.

## Tradução em paralelo

Para ir mais rápido, o BakaSub divide o arquivo em partes e traduz várias ao mesmo tempo. Cada parte segue em ordem, com o contexto das falas anteriores. Os cortes ficam nas pausas entre falas, onde o contexto pesa menos. O custo é o mesmo, porque as falas e o número de requisições não mudam.

O BakaSub reduz o paralelismo sozinho se o provedor pedir para diminuir o ritmo. Faz o mesmo se o saldo reservado do OpenRouter não der para tantas requisições. Depois, volta a acelerar.

Falas já traduzidas nunca se perdem. Elas são salvas durante a tarefa. Tentar de novo uma tarefa que falhou continua de onde parou e não paga por elas outra vez.

## Quando uma tarefa para

- **O limite diário dos modelos grátis acabou**: espere até 00:00 UTC e tente a tarefa de novo. Você também pode usar um modelo pago ou adicionar créditos. A partir de US$ 10, os modelos grátis permitem 1000 requisições por dia.
- **O modelo está indisponível no momento**: o provedor continuou falhando depois de todas as tentativas. Tente mais tarde ou escolha outro modelo.
- **Seus créditos do OpenRouter acabaram**: adicione créditos e tente a tarefa de novo.

## Configurações avançadas

Em **Configurações → Avançado** você pode mudar como o BakaSub espaça e repete as requisições. Os valores padrão seguem os limites do OpenRouter. Mude só se tiver um motivo.

Primeiro vêm as configurações que valem para todo modelo. Depois, modelos pagos e modelos grátis, cada um no seu grupo.

| Grupo                | Configuração                                        | Padrão     | Quando mudar                                                              |
| -------------------- | --------------------------------------------------- | ---------- | ------------------------------------------------------------------------- |
| Tarefas              | Requisições em paralelo por arquivo                 | 4          | 1 traduz em sequência; acima de 4, mais cortes no arquivo                 |
| Tentativas e esperas | Tentativas quando pedem para diminuir o ritmo       | 5          | aumente para modelos grátis muito concorridos                             |
| Tentativas e esperas | Tentativas após erros                               | 3          | aumente se a conexão for instável                                         |
| Tentativas e esperas | Primeira espera / maior espera entre tentativas     | 1 s / 30 s | aumente se a conexão for instável                                         |
| Tentativas e esperas | Rodadas extras para uma parte do arquivo que falhou | 2          | use 0 para falhar na hora em vez de esperar minutos                       |
| Modelos pagos        | Requisições simultâneas                             | 8          | diminua se o provedor vive pedindo calma ou se o seu saldo é baixo        |
| Modelos pagos        | Requisições por minuto                              | sem limite | defina um valor se um provedor vive pedindo para diminuir o ritmo         |
| Modelos grátis       | Patamar dos modelos grátis                          | automático | defina à mão só se a detecção automática estiver errada                   |
| Modelos grátis       | Requisições simultâneas                             | 3          | acima de 3 só gera esperas pelo limite de 20 por minuto                   |
| Modelos grátis       | Requisições por minuto                              | 20         | diminua se usar a mesma conta do OpenRouter em outros apps ao mesmo tempo |

As três configurações de requisições em paralelo e simultâneas mostram a faixa recomendada e avisam quando o valor sai dela.

**Restaurar padrões** volta todos os valores.
