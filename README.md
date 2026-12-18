# Knabbel

Web frontend for [Babbel](https://github.com/oszuidwest/zwfm-babbel), the radio news bulletin API. This is what newsroom staff interact with to write stories, configure stations, and check on generated bulletins.

<img width="1496" height="1177" alt="Scherm­afbeelding 2026-04-08 om 00 02 59" src="https://github.com/user-attachments/assets/385195d1-2a8e-42ef-90f1-742d186b19fb" />

## What it does

Stories are the main thing. You create them, set a date range and which weekdays they should air, and optionally flag them as breaking. There's a teleprompter-style read mode for newsreaders to use in the studio.

Newsreaders can record a story's audio in the browser, both on the story form and in the read mode, instead of recording elsewhere and uploading a file. Takes are recorded as uncompressed 16-bit mono WAV, with the browser's echo cancellation, noise suppression and automatic gain switched off, so the voice reaches Babbel as the microphone heard it. Recording needs HTTPS and microphone permission, and works in current Chrome, Edge, Firefox and Safari. Babbel's optional silence trimming (`BABBEL_AUDIO_TRIM_SILENCE_DB`) removes the silence at the start and end of a take.

For reading several stories in one go there is a recording session ("Inspreken" on the stories page). It reads with the voice linked to the newsreader's account; an admin without one picks a voice for that session. The newsreader checks the microphone once and then reads the stories that voice still has to record, breaking news first, with the text sized to fit the screen. Enter starts and stops a take, R records again, P plays it back, the right arrow (or a presenter clicker's next button) saves and moves on, the left arrow goes back and Escape ends the session. Saved takes upload in the background and stay in the browser (IndexedDB) until their upload worked, so a reload or a crash does not lose them; the next session offers to upload what was left. Where the browser will not store a take, it uploads from memory and leaving the page asks first.

Several newsreaders can record the same story; the story page lists each voice's recording. A station either mixes voices, each story in the voice that recorded it, or reads every bulletin in one voice, set per weekday in its voice roster. While a station reads in one voice, the recording session also offers the stories of other voices.

Each station gets its own voice and jingle setup. The mix point (when the newsreader voice starts over the jingle) is configurable per station.

Three user roles: admin, editor, viewer. Login goes through Microsoft Entra ID (OIDC).

## Requirements

- Node.js 26 LTS (pinned in `.nvmrc`, used by CI and Cloudflare Workers Builds)
- Access to a running [Babbel API](https://github.com/oszuidwest/zwfm-babbel) instance (or use local development defaults)

## Installation

```bash
git clone https://github.com/oszuidwest/zwfm-knabbel.git
cd zwfm-knabbel
npm install
cp .env.example .env
```

## Configuration

Environment variables are set in `.env`:

| Variable         | Description                             | Default                                  |
| ---------------- | --------------------------------------- | ---------------------------------------- |
| `PUBLIC_API_URL` | Babbel API base URL (without `/api/v1`) | Empty (uses relative URLs for local dev) |

For production, set `PUBLIC_API_URL` to the full API URL (e.g. `https://babbel-api.zuidwest.cloud`).

## Development

```bash
npm run dev       # Start dev server on port 3000
```

The app is a SPA, so no server-side rendering. Everything runs client-side.

### Available Commands

```bash
# Development
npm run dev              # Start development server
npm run build            # Build for Cloudflare Workers
npm run preview          # Preview production build
npm run deploy           # Build and deploy to Cloudflare Workers

# Code Quality
npm run check            # Svelte type checking
npm test                 # Regression tests
npm run lint             # ESLint
npm run format           # Prettier (write)
npm run format:check     # Prettier (check only)
npm run check-all        # Run all checks (types + tests + lint + format + API types)

# API client
npm run types:generate   # Regenerate client, SDK and types from Babbel OpenAPI spec
npm run types:check      # Verify generated API code matches the remote spec
```

## API Generation

The Fetch client, typed SDK functions, and TypeScript types are generated with Hey API from the [Babbel API OpenAPI specification](https://github.com/oszuidwest/zwfm-babbel/blob/main/openapi.yaml) into `src/lib/api/generated/`. These files should never be edited manually. Application-facing type aliases live in `src/lib/types/index.ts`, while `src/lib/api/client.ts` adds Knabbel-specific error handling and timeouts through client interceptors.

After a Babbel API update:

```bash
npm run types:generate
```

The `types:check` command verifies that all generated API code is in sync with the remote specification and can be used in CI pipelines.

## Deployment

```bash
npm run deploy
```

The Cloudflare adapter writes the worker and assets to `.svelte-kit/cloudflare/`. Wrangler deploys them using `wrangler.jsonc`. The worker serves the app page for every route. Set `PUBLIC_API_URL` before building; Vite embeds it in the client bundle.

## Tech Stack

| Technology                                    | Purpose                                                    |
| --------------------------------------------- | ---------------------------------------------------------- |
| [SvelteKit](https://svelte.dev/docs/kit)      | Application framework (SPA mode with `adapter-cloudflare`) |
| [Svelte 5](https://svelte.dev/)               | UI framework with runes (`$state`, `$derived`, `$effect`)  |
| [TypeScript](https://www.typescriptlang.org/) | Strict type checking                                       |
| [Tailwind CSS 4](https://tailwindcss.com/)    | Utility-first CSS                                          |
| [daisyUI 5](https://daisyui.com/)             | Component library (corporate + business themes)            |
| [Zod](https://zod.dev/)                       | Form validation schemas                                    |
| [Lucide](https://lucide.dev/)                 | Icon library                                               |
| [Hey API](https://heyapi.dev/)                | Fetch client, SDK and types from the OpenAPI specification |

## License

GNU Affero General Public License v3.0. See [LICENSE](LICENSE) for details.
