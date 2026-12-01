# How to choose a model

BakaSub translates through OpenRouter, which offers hundreds of models from many providers. The model decides the quality, the speed and the price of a translation. **Models** opens on **Recommended for subtitles**, a short list picked for subtitles. **See all models** opens the whole catalog. Add the ones you like to your favorites and pick one per translation.

## What the list shows

| Item                       | What it means                                                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **≈ $ per 40-min episode** | The estimated cost of translating a typical episode (about 800 lines) with that model. Hover it for the price per 1M tokens that OpenRouter charges. |
| **Free**                   | Costs nothing, but has per-minute and daily limits. See [Limits, waits and retries](./openrouter-limits.md).                                         |
| **Variable price**         | A router that picks a model for you, so BakaSub cannot estimate the cost in advance.                                                                 |
| **Moderated**              | The provider filters content. Lines with violence, sex or strong language may be refused and stay in the original language.                          |

## What a translation costs

The cost per episode in the list uses a reference episode of 40 minutes and 800 lines, counted the way BakaSub really sends them (context, glossary, speaker and rules) and priced with OpenRouter's current prices. Your file may cost more or less. BakaSub always shows the estimate for the actual file before translating. Lines already translated come from the translation cache for free.

## How to choose

- **Start with a recommended model.** For most movies and series the result is already good.
- **Translate one episode and read it.** If names, tone or jokes come out wrong, try a larger model of the same provider before changing provider.
- **Avoid moderated models for adult or violent content.** The result lists the blocked lines, so you can see what was skipped.
- **Free models are fine to try BakaSub**, but they are slower, may be busy, and the daily limit stops long files or batches.
- **Use the preset and notes too.** A glossary of names and a short note about the characters often improves the result more than a more expensive model.

## Filters and sorting

In **See all models**, **Filters** lets you sort by price or context and show one provider. You can also keep only free models, models with reliable JSON or models without moderation. Favorites always stay at the top.
