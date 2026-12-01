# Como conseguir uma chave do OpenRouter

O BakaSub traduz pelo [OpenRouter](https://openrouter.ai/), um serviço que dá acesso a vários modelos de IA com uma única conta, como Gemini, GPT, Claude e DeepSeek. Você paga ao OpenRouter pelo que usar. O BakaSub mostra o custo estimado antes de cada tradução.

## Passos

1. **Crie uma conta** em [openrouter.ai](https://openrouter.ai/) (e-mail, Google ou GitHub).
2. **Adicione créditos** em [openrouter.ai/settings/credits](https://openrouter.ai/settings/credits). Com os modelos mais baratos, poucos dólares traduzem muitas legendas. O BakaSub mostra quanto cada arquivo custa antes de traduzir.
3. **Crie uma chave** em [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys) com **Create Key**. Você pode dar um nome (`BakaSub`) e, se quiser mais segurança, um limite de créditos.
4. **Copie a chave na hora** (ela começa com `sk-or-`). O OpenRouter mostra a chave uma única vez. Se perder, apague e crie outra.
5. No BakaSub, cole a chave no primeiro passo da configuração inicial ou, depois, em **Configurações → Chaves → OpenRouter**.

O OpenRouter pode mudar nomes de botões e páginas com o tempo. Créditos e chaves ficam sempre nas configurações da sua conta.

## Escolhendo modelos

Depois da chave, o BakaSub pede que você adicione pelo menos um modelo aos favoritos e escolha um padrão. Modelos marcados como **Moderado** podem recusar algumas falas, que ficam no idioma original.

Modelos grátis (terminados em `:free`) não custam nada, mas têm limites por minuto e por dia. Veja [Limites, esperas e novas tentativas](./openrouter-limits.md).

## Privacidade

- A chave fica guardada criptografada no seu computador (no chaveiro do sistema, quando existe). Ela nunca é mostrada de novo, nem nas telas do BakaSub.
- O texto das legendas que você traduz é enviado ao OpenRouter e ao provedor do modelo escolhido. Confira as políticas deles se as suas legendas forem privadas.
