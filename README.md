# Fuji English — Offline Beta

A static, mobile-first English-learning PWA for Japanese speakers. It is designed for GitHub Pages subpaths and for iPhone Safari's Add to Home Screen mode.

## Files

- `index.html` — UI, responsive local styling, views and settings modal.
- `data.js` — shared vocabulary, 30 sentence-builder prompts and shadowing examples.
- `app.js` — app state, local progress, flashcards, vocabulary, dictionary, scripted tutor, speech and camera demos.
- `manifest.json` — install metadata.
- `sw.js` — offline app-shell cache.
- `icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` — app artwork and install icons.

## Run it

1. Extract the ZIP.
2. Upload the **contents** of this folder to the root of a GitHub repository (or a folder if you prefer a subpath deployment).
3. Enable GitHub Pages in the repository settings.
4. Open the published HTTPS URL once while online. The service worker installs and caches the app shell.
5. On iPhone, open the URL in Safari, tap Share, then **Add to Home Screen**. Launch it from the new home-screen icon.

You can also test locally with a small local web server. A service worker does not install when opening `index.html` directly with `file://`.

## Beta boundaries

- The Daily Challenge, flashcards, vocabulary bank, offline dictionary starter set, local progress, theme and UI language setting work without an API key.
- The dictionary checks the bundled local dataset first. When online, it may query `dictionaryapi.dev` for an English word not found locally.
- AI Tutor is a **scripted local demo**. It does not call OpenRouter or any other model. The image attachment is preview-only.
- Voice uses the browser's native SpeechRecognition and speechSynthesis APIs where available. Speech recognition support differs by browser and may require an internet connection.
- Camera preview and frame capture run locally in the browser. The beta does not send frames to a vision model.
- Progress is kept in browser localStorage. Use **Settings → Export my learning data** to make a backup.

## Offline and hosting notes

The app uses local CSS instead of a Tailwind CDN. A CDN dependency would make the styling unavailable offline and weaken the offline-first requirement. All app and service-worker paths are relative (`./`) so the repository can be hosted at a GitHub Pages subpath.

The app shell, starter dataset, and learning modules are cached. Online dictionary fallback, speech recognition (depending on browser), and any future cloud AI connection are not guaranteed offline.

## Adding vocabulary or sentences

Edit `data.js`:

- Add a record to `FUJI_DATA.vocabulary` with a unique `id`, `word`, `phonetic`, `category`, `definition`, `ja`, `example`, and `exampleJa`.
- Add a record to `FUJI_DATA.challenges` with `ja`, `answer`, `distractors` (an array of short blocks), and `hint`.
- Add a record to `FUJI_DATA.shadowing` with `id`, `title`, `formal`, `casual`, `ja`, and `tip`.

After deploying a new version, increment `CACHE_NAME` in `sw.js` (for example, `fuji-english-beta-v2`) so existing installations fetch the updated files.

## Future real AI connection

For a private, single-device experiment, a user-provided OpenRouter key can be entered at a later stage. However, a key stored in browser localStorage is accessible to anyone with access to that browser and can be exposed by malicious scripts. For a public app used by multiple people, do **not** embed a shared API key in frontend code; use a small server-side proxy that protects the secret and applies usage limits.
