# GitHub Star Showdown Game

A web game where you guess which open source project is more popular based on their GitHub stars and README. Built with vanilla JavaScript, HTML, and CSS.

## How to Play

1. Click **Start Game**.
2. Two popular GitHub projects will be shown, with a snippet of their README.
3. Guess which project has more stars by clicking on its card.
4. After your guess, see the actual star counts and visit the project on GitHub if you wish.
5. Click **Next Round** to play again!

## Features

- Fetches top repositories from GitHub by star count.
- Shows README snippets for each project.
- Enforces API rate limiting and handles GitHub API errors gracefully.
- Responsive, modern UI.
- Stars and the "View on GitHub" link are shown at the top of each project card after a guess (previously they were rendered below the README).
- Rate-limit debugging: every API/raw request is logged to the console with these headers when present: `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` and a human-friendly "X from now" reset string.
- Raw README fetching: READMEs are fetched from `raw.githubusercontent.com` (raw URL) instead of the GitHub API `/readme` endpoint. The code will try common branches (`default_branch`, `main`, `master`, `HEAD`) to increase the chance of finding the README.
- Relative image handling: relative image URLs inside READMEs (markdown `![...](...)`, HTML `<img src=...>`, and reference-style links) are rewritten to point to `raw.githubusercontent.com` so images load correctly when running locally (localhost) or from another origin.
- Image extension probing: when an image URL lacks an extension the client will probe common extensions (`png`, `jpg`, `jpeg`, `gif`, `svg`, `webp`, `bmp`, `avif`) using HEAD requests (rate-limited) and pick the first successful candidate.
- No-repeat session: the game keeps an in-memory list of projects already shown in the current browser session and won't repeat them. (This is not persisted across page reloads.)
- Readable errors: errors no longer get shoved into the loading spinner. Instead a visible, dismissible error banner is shown at the top of the page. The banner is removed automatically when you start a new game or proceed to the next round.
- Code modernization: most API calls use `async/await`, optional chaining and nullish coalescing are used for safer access, and the `rateLimitedFetch` helper centralizes request pacing and header logging.

## Development

- All logic is in `script.js`.
- Styles are in `style.css`.
- No frameworks required.

## Quick start

1. Open `index.html` in your browser (or serve the folder with a static server) or use Go Live in VS Code.
2. Click **Start Game**.

If you prefer a local static server (recommended for consistent asset loading), run one of these from the project root in PowerShell:

Platform-specific quick commands

Windows (PowerShell)

```powershell
# open directly
Invoke-Item .\index.html

# serve with Python (Windows may use 'python')
python -m http.server 8000

# or use npx http-server (no global install)
npx http-server -p 8000

# open in browser
Start-Process http://localhost:8000
```

macOS (bash / zsh)

```bash
# open directly
open index.html

# serve with Python 3
python3 -m http.server 8000

# or with npx http-server
npx http-server -p 8000

# open in browser
open http://localhost:8000
```

Linux (bash)

```bash
# open directly (may vary by distro)
xdg-open index.html

# serve with Python 3
python3 -m http.server 8000

# or with npx http-server
npx http-server -p 8000

# open in browser
xdg-open http://localhost:8000
```

## Developer notes

- Configuration knobs are declared near the top of `script.js`:
  - `TOP_PROJECT_COUNT` — how many repos to fetch from the GitHub search API (default: 50).
  - `API_RATE_LIMIT_MS` — minimum delay between outgoing fetches enforced by the client (default: 2000 ms).
  - `MAX_README_RETRIES` and `RETRY_DELAY_MS` control retry behavior for README fetching.
- All outbound requests go through `rateLimitedFetch(...)` — it logs rate-limit headers, enforces the configured pacing, and keeps a small queue to prevent bursts.
- When testing locally you may hit the public GitHub rate limits quickly (unauthenticated requests are quite constrained). If you plan extended testing, consider adding a GitHub token and switching to authenticated requests to increase quota.

Limitations & caution

- Probing image extensions issues additional network requests (HEAD) and therefore counts toward rate limits. The probing honors the project's rate limiter but still consumes quota.
- Some READMEs use paths or dynamic content that cannot be reliably rewritten; those images may still fail to load.
- The no-repeat behavior is per browser session only (in-memory Set). If you want persistent progress across refreshes, add `localStorage` persistence.

## License

MIT
