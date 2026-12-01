# Getting a TMDB key

BakaSub uses [The Movie Database (TMDB)](https://www.themoviedb.org/) to recognize what you are translating. The AI gets the title, genres and synopsis and, for series, the episode synopsis. It is **optional**. Without a key, translation works the same, just without this context.

The key is free for personal, non-commercial use and takes a couple of minutes.

## Steps

1. **Create an account** at [themoviedb.org/signup](https://www.themoviedb.org/signup) and confirm your email.
2. Open **Settings → API** at [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api).
3. Request an API key and choose the **Developer** (personal) option. Accept the terms of use.
4. Fill in the short application form. Something like this is enough:
   - Application name: `BakaSub`
   - Application URL: `https://github.com/lsilvatti/bakasub`
   - Summary: `Personal desktop app that translates subtitles; uses TMDB for titles and synopses.`
5. On the same API page, copy the **API Read Access Token** (a long text starting with `eyJ`). The shorter **API Key** (32 letters and numbers) also works.
6. In BakaSub, paste it into **Settings → Keys → TMDB**. BakaSub checks it with TMDB before saving.

TMDB may rename buttons or pages over time. The API page is always in your account settings.

## Privacy

- The key is stored encrypted on your computer (in your system's keychain when available) and never leaves it except in requests to TMDB.
- A search sends TMDB the **title** taken from the file name, or the one you type. For series, BakaSub also sends the **season and episode** to load the episode synopsis. Your subtitles are never sent to TMDB.
- Images are downloaded by BakaSub and kept in a local cache (at most 200 MB).

This product uses the TMDB API but is not endorsed or certified by TMDB.
