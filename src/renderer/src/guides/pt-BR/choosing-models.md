# Como escolher um modelo

O BakaSub traduz pelo OpenRouter, que oferece centenas de modelos de vários provedores. O modelo define a qualidade, a velocidade e o preço de uma tradução. **Modelos** abre em **Recomendados para legendas**, uma lista curta escolhida para legendas. **Ver todos os modelos** abre o catálogo inteiro. Adicione aos favoritos os que gostar e escolha um a cada tradução.

## O que a lista mostra

| Item                             | O que significa                                                                                                                                            |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **≈ US$ por episódio de 40 min** | O custo estimado de traduzir um episódio típico (cerca de 800 falas) com esse modelo. Passe o mouse para ver o preço por 1M tokens que o OpenRouter cobra. |
| **Grátis**                       | Não custa nada, mas tem limites por minuto e por dia. Veja [Limites, esperas e novas tentativas](./openrouter-limits.md).                                  |
| **Preço variável**               | Um roteador que escolhe um modelo por você, então o BakaSub não consegue estimar o custo antes.                                                            |
| **Moderado**                     | O provedor filtra conteúdo. Falas com violência, sexo ou palavrões podem ser recusadas e ficar no idioma original.                                         |

## Como os recomendados foram escolhidos

Cada candidato traduziu no BakaSub o mesmo episódio de anime de 24 minutos, de inglês para português do Brasil (466 falas enviadas à IA, preços de dezembro de 2026). A concordância de gênero conta 20 falas cujo português depende de quem fala, como "Obrigada!" dito por uma mulher.

| Modelo                | Custo      | Tempo | Concordância de gênero |
| --------------------- | ---------- | ----- | ---------------------- |
| DeepSeek V4.1 Flash   | US$ 0,0031 | 26 s  | 20/20                  |
| GPT-5.6 Luna          | US$ 0,0126 | 18 s  | 20/20                  |
| Gemini 3.1 Flash Lite | US$ 0,0188 | 14 s  | 19/20                  |

Nenhum dos três deixou fala em inglês nem pôs fala fora do lugar. Vários modelos mais baratos deram a uma fala a tradução da fala vizinha: o texto soa bem e está errado.

## Quanto custa uma tradução

O custo por episódio da lista usa um episódio de referência de 40 minutos e 800 falas, contado como o BakaSub realmente envia (contexto, glossário, falante e regras) e com os preços atuais do OpenRouter. O seu arquivo pode custar mais ou menos. O BakaSub sempre mostra a estimativa antes de traduzir. Falas já traduzidas vêm de graça do cache de tradução.

## Como escolher

- **Comece com um modelo recomendado.** Para a maioria dos filmes e séries o resultado já é bom.
- **Traduza um episódio e leia.** Se nomes, tom ou piadas saírem errados, tente um modelo maior do mesmo provedor antes de trocar de provedor.
- **Evite modelos moderados para conteúdo adulto ou violento.** O resultado lista as falas bloqueadas, então você vê o que ficou de fora.
- **Modelos grátis servem para experimentar o BakaSub**, mas são mais lentos, podem estar ocupados, e o limite diário interrompe arquivos longos ou lotes.
- **Use também o preset e as notas.** Um glossário de nomes e uma nota curta sobre os personagens costumam melhorar mais o resultado do que um modelo mais caro.

## Filtros e ordenação

Em **Ver todos os modelos**, **Filtros** permite ordenar por preço ou contexto e mostrar só um provedor. Também dá para manter só os modelos grátis, com JSON confiável ou sem moderação. Os favoritos ficam sempre no topo.
