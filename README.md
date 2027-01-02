# Lumina AI

A complete AI chatbot web app built with **HTML5, CSS3 and vanilla JavaScript** — no frameworks, no build step.

Lumina runs entirely in the browser and talks to **your backend**, which holds the provider credentials and proxies requests to any AI provider. **No API keys are stored in the frontend, in browser storage, or in this repository.**

```
Think, create, and explore with Lumina.
```

---

## Quick start

1. **Point Lumina at your backend** — edit `js/config.js`:
   ```javascript
   backend: {
     chatUrl: "/api/chat",      // POST endpoint (OpenAI-compatible)
     testUrl: "/api/health"     // optional GET health endpoint
   }
   ```
   Use an absolute URL (`https://api.example.com/api/chat`) if the backend runs on another origin.
2. **Map the models** your backend exposes:
   ```javascript
   models: {
     "Lumina Comet 1.0":  "lumina-comet",   // fast everyday conversations
     "Lumina Aurora 1.0": "lumina-aurora",  // balanced intelligence, speed, and reasoning
     "Lumina Eclipse 1.0": "lumina-eclipse" // reasoning model: thinks before it answers
   }
   ```
3. **Run the frontend**:
   ```
   python -m http.server 8080
   # then open http://localhost:8080
   ```
4. Verify with `curl <your backend>/api/health` (expects `{ "ok": true }`).

---

## `lumina` command (cmd, PowerShell, any terminal)

From the repo root, once (needs Node 18+):

```bash
npm link        # or: npm install -g .
```

Then type `lumina` in any shell for an interactive Lumina Code chat, or `lumina "your question"` for a single answer.

The session works like a coding-agent terminal: a compact header (Lumi, the
version, model, plan and folder, plus what changed after an update), the input
between two rules at the bottom of the window, answers streamed as formatted
markdown (headings, lists, tables, colored code blocks) and a spinner while
Lumina works. Each message is headed by who wrote it: your account's name
(the same one the apps show; your computer's user name when signed out), then
`Lumina:` over the answer. Under the input, Shift+Tab cycles the mode: chat,
web search (Lumina searches the web first) and deep think (longer reasoning).

| Command | What it does |
|---|---|
| `/help` | Commands and keyboard shortcuts |
| `/clear` | Start a new conversation |
| `/compact` | Swap this chat for a summary, to free up context (`/compact the API design` says what to keep) |
| `/continue` | Do the steps the last checklist still has open |
| `/model` | Pick a model (`/model eclipse` also works); remembered in `~/.lumina/settings.json` |
| `/copy` | Copy Lumina's last answer |
| `/status` | Account, today's usage, model and server |
| `/login`, `/logout` | Sign in or out without leaving the session |
| `/exit` | Quit |

Type `/` to open the command menu (arrows to move, Tab to complete, Enter to run)
and `?` on an empty prompt for the shortcut list. Enter sends; `\` then Enter,
Alt+Enter or Ctrl+J add a new line, and pasted text keeps its line breaks. ↑/↓
recall earlier prompts (kept in `~/.lumina/history.jsonl`). Before a bigger job
Lumina may ask a few questions: arrows and Enter pick, Space ticks several, Esc
lets you type something else. A long job shows a checklist. Esc clears the input,
or stops an answer mid-stream; Ctrl+C twice exits. Piped input or output falls
back to plain text, so `lumina "question" > answer.md` stays clean markdown.

The Windows desktop installer puts the same command on your PATH (it runs on the app's bundled Node, nothing else to install). Run `lumina`: signed out, it offers to sign in or create an account in your browser (password or Google), then brings you back to the terminal. `lumina login` does the same; `lumina login --password` signs in without a browser. `lumina app` opens the desktop window in the current folder instead.

From the repo, it starts the local server on demand (set `NVIDIA_API_KEY` in `server/.env`). To use a deployed backend instead, set `LUMINA_URL` and, for a signed-in account, `LUMINA_TOKEN` (your Supabase access token). `LUMINA_MODEL` sets the starting model (it wins over the one `/model` saved). It is chat only: no file or shell tools.

`lumina serve` keeps Lumina Code running in the background so the web Code tab ("Runs on" → your computer) can send it work, in folders you allow with `lumina folders add <folder>`. See desktop/README.md → Background mode.

## Sign in with Supabase

Lumina ships with a public landing page (`landing.html`) and an email + password
login/signup page (`login.html`) powered by [Supabase Auth](https://supabase.com/docs/guides/auth).
Visitors without a session are redirected from the chat and settings pages to the
landing page, which links to sign-in / sign-up. The flow:

```
visitor → index.html (chat) ──no session──> landing.html → login.html ──signed in──> index.html
```

1. **Create a free project** at [supabase.com](https://supabase.com) (or use an existing one).
2. **Copy your keys** — Supabase Dashboard → Project Settings → API:
   paste the **Project URL** and the **anon / publishable key** into `js/supabase-config.js`:
   ```javascript
   const LUMINA_SUPABASE = {
     url: "https://abcd1234.supabase.co",
     anonKey: "eyJhbGciOi...",   // the anon key — safe for the browser
     required: true
   };
   ```
   The anon key is a *publishable* key designed for browser code — never put the
   `service_role` secret key there.
3. **Allow the redirect URL** — Supabase Dashboard → Authentication → URL
   Configuration → add `http://localhost:8399/login.html` (and your production
   URL) to **Redirect URLs**. This is where password-reset emails send users back.
4. **Restart the app** — the chat and settings pages now require signing in.
   You can also open `http://localhost:8399/landing.html` or `/login.html` directly.

Notes:

- **Email confirmation**: new Supabase projects confirm emails by default — new
  users get a "check your inbox" message after signup. Toggle it under
  Authentication → Providers → Email if you want instant sign-in.
- **Optional login**: set `required: false` in `js/supabase-config.js` to offer
  the login page without forcing a sign-in to use Lumina.
- The signed-in user's email appears in the sidebar footer (with a sign-out
  button) and under Settings → Account.
- The Supabase client library is vendored at `js/vendor/supabase.js`
  (@supabase/supabase-js v2 UMD build) — no build step or npm install needed.

---

### Continue with Google

The login page, the desktop app and the iOS app have a **Continue with Google**
button (signs in, or creates the account on first use). It stays inert, with
a "not turned on yet" message, until Google is enabled on the Supabase project:

1. Google Cloud Console → APIs & Services → Credentials → **Create OAuth client ID** →
   *Web application*. Authorized redirect URI:
   `https://<project-ref>.supabase.co/auth/v1/callback`.
2. Supabase → Authentication → Providers → **Google**: enable, paste the client ID and secret.
3. Supabase → Authentication → URL Configuration → **Redirect URLs**, add:
   - `https://<your-site>/login.html` (website, mobile web)
   - `http://127.0.0.1:43823/auth/callback` (desktop app: Google opens in the
     browser and returns to a one-shot local server, `desktop/lib/oauth.js`)
   - `lumina://auth-callback` (iOS app, `ASWebAuthenticationSession` + PKCE)

A redirect URL missing from that list makes Supabase fall back to the Site URL,
so the desktop app waits (5 minutes, or click the button again to cancel).

## Backend contract

Lumina sends an **OpenAI chat-completions compatible** request — most existing proxy/gateway implementations work unchanged:

```http
POST /api/chat
Content-Type: application/json

{
  "model": "lumina-pro",
  "messages": [
    { "role": "system",    "content": "…" },
    { "role": "user",      "content": "…" },
    { "role": "assistant", "content": "…" }
  ],
  "stream": true,
  "temperature": 0.7,
  "max_tokens": 4096,
  "reasoning_effort": "medium"      // "low" | "medium" | "high" | "xhigh" | "ultra"
}
```

**Streaming response** (`stream: true`) — standard SSE:

```
data: {"choices":[{"delta":{"content":"Hel"}}]}
data: {"choices":[{"delta":{"content":"lo"}}]}
data: [DONE]
```

**Non-streaming response** (`stream: false`):

```json
{ "choices": [ { "message": { "content": "Hello!" } } ] }
```

**Health check** (optional): `GET /api/health` → `200 { "ok": true }`.
Without it, Lumina falls back to a tiny chat ping.

The five thinking levels map to `reasoning_effort` strings defined in `js/config.js → thinkingLevels`. If your provider only supports `low|medium|high`, change the `effort` of `xhigh` and `ultra` to `"high"` there. If the backend rejects reasoning or temperature parameters, Lumina retries the request without them automatically.

Models that stream `reasoning_content` deltas (Nemotron 3, GLM hybrid thinkers, DeepSeek-R1…) automatically get the collapsible "Thought for Ns" deep-thinking block in the UI — no extra wiring needed.

Web search (`server/search.js`) runs in the bundled backend. The server looks a message up by itself when it is about something recent (a price, the news, who holds a post, a new version), in English and Thai; `web_search: true` always searches and `web_search: false` never does. In streamed chats the model can also ask for a search itself. It uses keyless services in turn (Parallel, Exa, Wikipedia), sends them only the search words, injects the top results as context, and emits `{"lumina_status":"searching_web"|"search_done"}` SSE events the UI renders as status chips. Result URLs are validated (public http/https only). Optional: `EXA_API_KEY` for more searches, `LUMINA_SEARCH_TOOL=0` to stop models asking for one.

### Minimal Express example

```javascript
import express from "express";

const app = express();
app.use(express.json());

app.post("/api/chat", async (req, res) => {
  const upstream = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${process.env.OPENAI_API_KEY}` // key lives HERE
    },
    body: JSON.stringify({
      ...req.body,
      model: { "lumina-flash": "gpt-4o-mini", "lumina-pro": "gpt-4o", "lumina-ultra": "o3" }[req.body.model],
      reasoning_effort: { low: "low", medium: "medium", high: "high", xhigh: "high", ultra: "high" }[req.body.reasoning_effort]
    })
  });

  res.status(upstream.status);
  res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json");
  Readable.fromWeb(upstream.body).pipe(res); // streams SSE straight through
});
```
(Adjust the model map in the example to whichever provider models you want behind Comet / Aurora / Eclipse.)

app.get("/api/health", (req, res) => res.json({ ok: true }));

app.listen(3000);
```

Enable CORS (or serve Lumina from the same origin) if the frontend and backend run on different ports.

---

## Security notice

> All AI traffic goes through your backend, which owns the provider credentials. The frontend never sees or stores keys. Conversations are saved only in the user's browser (localStorage) and are never sent anywhere except your configured backend endpoint.

> When Supabase login is enabled, only the **publishable anon key** appears in the frontend (`js/supabase-config.js`) — that is its intended use. Never place the `service_role` secret key in any frontend file. Any database tables you add later should have Row Level Security enabled so the anon key alone grants nothing beyond your policies.

---

## Features

**Chat**
- Real multi-turn conversations with full context preservation
- Streaming responses (SSE) with progressive markdown rendering
- Stop generation (real `AbortController` cancellation, partial output kept)
- Regenerate any AI response, edit any user message and resend from that point
- Copy messages, copy code blocks, language-labeled code blocks with syntax highlighting
- Markdown: headings, lists, tables, quotes, links, images, inline code, code fences
- Friendly error handling with expandable technical details

**Attachments (images & PDFs)**
- Attach with the **+** button, paste a screenshot, or drag files onto the chat (up to 6 files, 4 images per message)
- Images are downscaled in the browser (long side ≤ 1536px, JPEG) and sent as OpenAI-style `image_url` parts; the backend routes any request containing an image to a vision model (`LUMINA_VISION_MODEL`, default `nvidia/nemotron-3.5-super-vl-120b-a12b`). Text-only chats keep the picked model
- PDF text is extracted in the browser with pdf.js (loaded from cdnjs on first use); scanned PDFs with no text layer are rejected with a clear message
- A meter shows the per-message upload budget (3.6 MB, under Vercel's ~4.5 MB request cap)
- Full image data and PDF text are kept in IndexedDB; conversations in localStorage only store small thumbnails

**Conversations**
- New chat, rename, delete (with confirmation), pin
- Search across titles and message contents (debounced, live)
- History grouped by Pinned / Today / Yesterday / Previous 7 days / Older
- Auto-generated titles from the first message (optional)
- Persisted in `localStorage`

**Models & thinking**
- Three selectable chat models (names → backend model IDs in `js/config.js`):
  **Lumina Comet 1.0** (fast), **Lumina Aurora 1.0** (balanced), **Lumina Eclipse 1.0** (reasoning)
- Codex-style **thinking slider**: Light · Medium · High · Extra High, sent as `reasoning_effort`
- **Deep thinking**: streamed model reasoning (`reasoning_content`) appears in a collapsible "Thought for Ns" block; hidden chain-of-thought is never mixed into the answer
- Automatic graceful fallback when the backend rejects reasoning/temperature

**Tools**
- **Web search**: happens by itself for questions about recent things; the toggle searches for every message. The backend feeds the results to the model as context; the UI shows a "Searching the web…" status chip and answers cite sources as markdown links
- **Lumina Code tab** (`Ctrl/⌘+J`): a Claude Code–style terminal session with its own persisted history, slash commands (`/clear`, `/help`, `/model`), arrow-key prompt recall, and `esc` to interrupt — its two exclusive models are **Lumina Code** (agentic coding persona) and **Lumina Guard** (cybersecurity persona: vulnerability analysis, secure code review, threat modeling, CTF learning; defensive and authorized security work only). Both are routed in `server.js → MODELS` and never exposed to the chat picker

**Interface**
- ChatGPT-style layout: flat sidebar, centered conversation column, soft user bubbles, plain assistant messages
- **Public landing page** (`landing.html`): a message box (sent once they're in), a quiz and flashcards to try, and what's free — visitors without a session land here
- **Login / signup** (`login.html`): Supabase email + password auth with sign in, create account, forgot/reset password — the chat and settings pages require signing in (gated by `js/supabase-config.js`; set `required: false` there to make login optional)
- Signed-in email shown in the sidebar footer and under Settings → Account, with one-click sign out
- Custom animated dropdowns for every selector (models, thinking, language, styles…)
- Smooth animations throughout: message entrances, dropdown pop, drawer, modal, toast, theme transitions
- Theme presets: Lumina Dark (default), Midnight, Aurora, Deep Space, Light, Custom + accent colors (Blue + Purple default)
- Settings page: interface language, theme, accent, custom instructions, response length, legacy models, delete all chats. Replies always follow the language you write in.
- Responsive: desktop, tablet, mobile (sidebar becomes a drawer)
- Accessible: custom dropdowns and slider are keyboard-navigable, ARIA roles, focus states, Escape closes everything

---

## Project structure

```
Lumina/
├── index.html              Main chat application
├── login.html              Login / signup page (Supabase Auth)
├── landing.html            Public landing page (visitors without a session land here)
├── settings.html           Full settings page
├── marketplace.html        Connectors, skills and plugins: Discover and Installed
├── css/
│   ├── main.css            Shell, sidebar, topbar, dropdowns, slider, composer, animations
│   ├── chat.css            Messages, markdown, code blocks, syntax tokens
│   ├── settings.css        Settings page
│   ├── code.css            Lumina Code terminal styling
│   ├── auth.css            Login / signup page styling
│   ├── landing.css         Public landing page styling
│   └── themes.css          Design tokens, theme/accent palettes, modifiers
├── js/
│   ├── config.js           ★ THE file to edit: backend URL, models, defaults, thinking levels
│   ├── supabase-config.js  ★ Fill in your Supabase URL + anon key to enable login
│   ├── auth.js             Supabase auth: login/signup/reset, session gating, profile UI
│   ├── vendor/supabase.js  Vendored @supabase/supabase-js v2 (UMD build)
│   ├── ui.js               Shared utils: toast, modals, clipboard, custom dropdown
│   ├── storage.js          localStorage: conversations + settings
│   ├── markdown.js         Self-contained markdown renderer + syntax highlighter
│   ├── api.js              Backend adapter: OpenAI-compatible request building + SSE parsing
│   ├── ai.js               Payload building, friendly error mapping, connection test
│   ├── attach.js           Attachments: image downscaling, PDF text extraction, tray, IndexedDB
│   ├── chat.js             Chat UI: composer, streaming, stop, regenerate, edit, copy
│   ├── code.js             Lumina Code tab: terminal session, slash commands, status-bar model picker
│   ├── app.js              App shell: sidebar, search, groups, context menu, drawer, view switching
│   ├── themes.js           Theme engine (appearance settings → CSS variables)
│   └── settings.js         Settings page logic
├── assets/
│   └── lumina-logo.svg     Quarter-moon logo
└── README.md
```

## Browser support

Modern evergreen browsers (Chrome, Edge, Firefox, Safari). Serve over HTTP(S) — both `python -m http.server` and any static server work. If the backend runs on another origin, enable CORS for the frontend origin.

## Plans and usage limits

Plans and daily limits live in `js/plans.js`, which both the browser and the
server load, so the UI and the backend always agree:

| Plan  | Price     | Messages / day | Models          | Spaces             |
|-------|-----------|----------------|-----------------|--------------------|
| Free  | $0        | 40 (Flash)     | Flash           | Chat               |
| Pro   | $19 / mo  | 200            | all             | Chat, Code, Bot    |
| Max   | $100 / mo | 1,000          | all             | Chat, Code, Bot    |
| Ultra | $250 / mo | 3,000          | all             | Chat, Code, Bot    |

How it is enforced:

- When Supabase is configured, `/api/chat` requires the user's access token,
  verifies it with Supabase, and reads the plan from the user's
  `app_metadata.plan` (users cannot edit app_metadata). Models outside the
  plan get HTTP 403; going over the daily count gets HTTP 429.
- The daily count uses the SQL in `supabase/migrations/*_lumina_usage.sql`.
  Run it once in the Supabase SQL editor. Until it is installed, usage shows
  as "not tracked" and limits are not enforced (model access still is).
- A message's units are spent before the model is called (so parallel
  requests can't all slip under the limit) and handed back if the reply
  fails: the model is unreachable, answers with an error, goes quiet, or
  ends without a single answer token. Once any answer text has streamed
  the charge stays, and so does a reply the user stops themselves. Refunds
  need `supabase/migrations/*_lumina_usage_refund.sql`; until it is
  installed, failed replies keep their units as before.
- Set a plan by hand:
  `update auth.users set raw_app_meta_data = raw_app_meta_data || '{"plan":"pro"}' where email = '...';`
- Upgrade buttons open the links in `LM.config.billing.checkout` (e.g. Stripe
  Payment Links). Taking a payment does not change the plan by itself: a
  payment webhook (not included) or a manual update has to set `app_metadata.plan`.

Retired upstream models (HTTP 410) can be swapped without a code change by
setting `LUMINA_MODEL_<KEY>` env vars (`FLASH`, `COMET`, `AURORA`, `ECLIPSE`, `CODE`,
`CODE_FAST`, `GUARD`) on the host.

---

## Error tracking

Crashes and failed replies from every Lumina app land in your own Supabase,
in the `lumina_errors` table, and show on `errors.html` (owner only). No
extra service or account. What is kept: the kind of error, a short scrubbed
message (never chat text, emails or tokens), where it happened, the app's
version and the device type. Repeats are counted on one row per day; rows
older than 30 days are removed.

- **Server:** crashes in every API route, NVIDIA errors (503, 504, timeouts),
  replies that broke off or came back empty, and a busy model swapped for its
  backup (as a warning).
- **Website and desktop apps:** uncaught page errors and failed replies.
  The Electron app also reports window and process crashes and a backend it
  can't reach.
- **iPhone apps (Lumina and Lumina Bot):** server errors and network failures,
  Objective-C exceptions (sent on the next launch), and crashes and hangs from
  MetricKit (a real iPhone only, delivered on a later launch).

To turn it on, run `supabase/migrations/20261214000000_lumina_errors.sql` once
in Supabase, then mark your account as the owner in the SQL editor:

```sql
update auth.users
   set raw_app_meta_data = raw_app_meta_data || '{"admin":true}'
 where email = 'you@example.com';
```

Until the migration runs, the apps' reports are refused by Supabase and
nothing else changes.

## Chats synced to the account

Conversations are kept in the browser (fast, offline) and mirrored to the
`lumina_conversations` table with the user's own session (`js/sync.js`); RLS limits
each user to their own rows and the newest edit wins. Run
`supabase/migrations/20261202010000_lumina_conversations.sql` once in Supabase.

## Images saved to the account (iPhone)

`/api/images` returns the picture and keeps nothing. The iPhone app saves each one
to the account itself: the file goes to the private `lumina-images` Storage bucket
under `<user id>/`, its prompt and details to the `lumina_images` table, both
limited to the owner by RLS. Pictures made on an iPhone before this upload on its
first sync; pictures that were never on an iPhone (or were deleted) can't be
recovered. Run `supabase/migrations/20261212010000_lumina_images.sql` once in
Supabase; until then images stay on the device. Deleting the account removes the
user's files from the bucket. The website and the desktop app don't read these yet.

## Replies that finish after the app closes

A chat message sent with `reply: { id: "<uuid>", conversation, title, app: "chat" | "bot", source: "web" | "desktop" | "ios" }`
is owned by the server (`server/replies.js`). It streams as usual, and it is also
written to `lumina_replies`, so closing the app, locking the phone or losing the
network doesn't lose it. The app reads the finished text from its own row (RLS)
and the user gets a notification if no app has shown it.

1. Run `supabase/migrations/20261222000000_lumina_replies.sql` once in Supabase.
   Until then the server ignores `reply` (no `X-Lumina-Reply` header) and chat
   works as before.
2. `SUPABASE_SERVICE_ROLE_KEY` and the scheduled-tasks tick below must be set up.

- **Same id, one reply.** Sending an id again answers 409 `reply_exists`: one
  model call, one charge. That's what makes an offline queue safe to retry.
- **Stop** is `rpc/lumina_reply_stop`. Closing the connection isn't a stop.
- **Function died or ran out of time (180 s):** the next tick carries on from the
  text saved so far, 3 runs at most, at no extra charge. Messages sent with
  connectors on, or with more than about 1 MB of photos, aren't repeated.
- **Limits:** the daily limit and the plan's models apply as for any message, and
  a user can have 2 (Free) or 6 replies being written at once (`activeReplies`
  in `js/plans.js`). No answer means the units go back.
- **Kept** 14 days, or 1 day once shown; gone with the chat or the account.
- `GET /api/chat?wait=<id>` answers when a reply ends (up to 165 s).

**iPhone push (optional, needs a paid Apple developer account):** in Apple's
developer site create an APNs key, turn on Push Notifications for both bundle
ids, and set `APNS_KEY` (the .p8 file's text), `APNS_KEY_ID`, `APNS_TEAM_ID`,
`APNS_TOPIC_CHAT` (the Lumina app's bundle id) and `APNS_TOPIC` (Lumina Bot's) in
Vercel. Without them the apps notify through iOS's background downloads instead.

## Scheduled tasks

> The Scheduled page was removed from the web app in Beta 3.3. The `/api/tasks` backend and its `pg_cron` job below still exist and are not switched off.

Users can schedule prompts (once, hourly, daily, weekdays, weekly) that run on the
server even when the app is closed, with results on the Scheduled page and a Web
Push notification. One-time setup:

1. Set `SUPABASE_SERVICE_ROLE_KEY` in Vercel (also used for account deletion).
2. Open `supabase/migrations/20261202000000_lumina_tasks.sql`, check `SITE_URL` in
   section 6, and run the whole file in Supabase → SQL Editor.

That's all: Supabase's `pg_cron` calls `POST /api/tasks/tick` every minute, and the
tick secret and Web Push keys are generated and stored in the database
(`lumina_settings`), so no other environment variables are needed.

## Questions before a job, and the checklist of a long one

Before a job that could go many ways Lumina asks a few questions you tap, and a
long job shows what is done and what is left, on the website, the desktop app, the
`lumina` command and both iPhone apps. An app sends `jobs` with a message;
`server/jobs.js` then lets a small extra call choose between an answer, questions and
a checklist (only for messages that sound like a job, 6 seconds at most). `js/jobs.js`
reads the result and ticks a step only when its work is in the reply; `Jobs.swift`
has the same rules, and both are checked with `test/jobs.json`. Lumina Code ticks a
step only after a tool call for it worked. Not on voice calls or in group chats.
Checks: `test/jobs.test.js`, `tools/jobs-shots.js`, `ios/scripts/jobs-check`.

## Lumina Bot: files, web pages and jobs on your computer

- **Files.** A companion's reply carries a file as text (`[[file: plan.docx]]` … `[[/file]]`); `js/docs.js`, `js/docs-sheet.js` and `js/docs-files.js` turn it into Word, Excel (with working formulas), PowerPoint or a page to print or save as PDF. No library and no server: the browser, the desktop app and the iPhone app run the same code. `js/bot-files.js` has the card, the preview and what the model is told.
- **Web pages.** `server/page.js` opens the links in a message and pages from search results. It only reaches public addresses (checked again after every redirect and pinned while connecting), with limits on size and time, and hands the text to the model as information, never as instructions. The model can only open addresses that are already in the chat, the results or a page it opened.
- **Looks.** A document can start with a line like `Style: look=magazine, font=handwritten, color=teal+coral` (`js/docs-style.js`): 8 looks, 12 fonts with Latin and Thai, any colors, each checked for contrast. The app writes the line itself: from the person's own words in English or Thai, from how the file looked before, or a look that suits the document. The preview changes a PDF's look by hand. The fonts are in `assets/fonts/doc` (SIL Open Font License, `LICENSES.txt`), and only those a PDF uses go inside it. Both iPhone apps carry copies; `test/docs-style.test.js` compares them.
- **Jobs with files.** `[[work: …]]` in a reply becomes a card (`js/bot-work.js`). The job runs in the desktop app or `lumina serve`, inside a folder allowed there (`desktop/lib/remote/agent.js`), with file tools only and no commands. Every change is asked first unless you allow the rest of that job; a delete is always asked, one by one, and goes to the Recycle Bin (`~/.lumina/trash` for `lumina serve`). `desktop/lib/office.js` reads and edits Word, Excel and PowerPoint files in place.
- Checks: `test/docs.test.js`, `test/bot-files.test.js`, `test/web-page.test.js`, `test/bot-work.test.js`, and the real desktop app with `tools/bot-files-shots.js`.

## Connectors (GitHub, Google Workspace, Google Classroom, MCP)

The Marketplace has two lists. Lumina's own is `CATALOG` in `server/connectors.js`;
after changing it run `node ios/scripts/gen-connector-catalog.js` (copies for the
page and the iPhone apps) and the "Check connectors" workflow, which asks every
server whether it still answers. The public list is a filtered copy of the official
MCP registry in `assets/registry/`; refresh it with `node tools/registry-snapshot.js`
(at most once a day). Nobody has checked those servers, and the page says so.

The Marketplace (Pro and above for connectors) works like Claude's: click Connect,
sign in on the service's own page, done. Chat sends `connectors: true`; the
server (`server/connectors.js`) gives the model the user's tools and runs
its tool calls, up to 6 rounds. Each extra round spends the model's usage
cost again. Every sign-in returns to `/api/connectors/callback`.

1. Run `supabase/migrations/20261204000000_lumina_connectors.sql` and
   `20261204010000_lumina_connectors_actions.sql`.
2. In Vercel set `LUMINA_CONNECTOR_KEY` (`openssl rand -hex 32`) and
   `SUPABASE_SERVICE_ROLE_KEY`. Without both, connectors stay off. Changing
   the key later makes every stored sign-in unreadable.
3. **MCP services** (Linear, Notion, Sentry, Vercel, Supabase, Hugging Face,
   or any custom URL) need nothing more: Lumina discovers the server's
   OAuth sign-in and registers itself (MCP authorization spec, PKCE).
4. **GitHub:** create a GitHub App (Settings → Developer settings → GitHub
   Apps → New): callback URL `https://<your-domain>/api/connectors/callback`,
   no webhook, repository permissions *read-only* for Contents, Issues,
   Pull requests, Actions and Metadata. Set `GITHUB_CLIENT_ID`,
   `GITHUB_CLIENT_SECRET` (generate one) and `GITHUB_APP_SLUG` (the app's
   URL name). Until then, GitHub asks for a pasted token.
5. **Google:** create a Google Cloud OAuth client ("Web application") with
   the same callback URL as redirect URI, enable the Gmail, Drive and
   Calendar APIs, and set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.
   Gmail and Drive read scopes are *restricted*: until Google verifies the
   app (including a security assessment), only test users you add can
   connect, up to 100.
   **Google Classroom** (`server/classroom.js`) is a sign-in of its own with the
   same client: enable the Google Classroom API too. It asks for four read-only
   scopes, has its own tools on the Classroom REST API and is stored as an
   ordinary `mcp` row, so it needs no migration. Without a client on the server,
   people paste their own. Schools decide which apps their accounts may connect:
   for students marked as under 18, Google blocks every app the school's admin
   hasn't allowed.

Custom MCP servers offer only tools they mark `readOnlyHint` until the
user turns on Allow actions for that connector.

## iOS app

A native SwiftUI app lives in [`ios/`](ios/README.md). Open
`ios/Lumina.xcodeproj` in Xcode on a Mac; the steps are in `ios/README.md`.
Without a Mac, `ios/README.md` also has steps for a Windows PC.
