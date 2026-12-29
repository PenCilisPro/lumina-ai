# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Thai students revising for exams are the group the study tools and the Thai front page are for (Dec 2026).

Members of the public who sign up through the landing page and use Lumina as a general-purpose AI assistant, on whatever device they have: desktop browsers, tablets, and phones (including low-end Android on mobile data). They ask questions, write, study, code, and increasingly hand Lumina a photo, a screenshot, or a PDF and ask about it.

## Product Purpose

Lumina is a free-to-use AI chat web app: a conversation surface over NVIDIA-hosted open models, plus two specialist spaces (Lumina Code, a terminal-style coding/security session; Lumina Bot, persona chats you talk to like people). Success is a stranger signing up, getting a good answer on their first message, and coming back.

## Positioning

Unconfirmed. Today's differentiators in code are: no API keys on the client, keyless web search with cited sources, user-created persona bots, and a terminal-style coding tab. None has been stated by the owner as the product's position.

## Operating Context

- Sessions are short and frequent; phone use happens one-handed, often with the on-screen keyboard open over half the screen.
- Users attach material from the device: camera photos, screenshots, gallery images, downloaded PDFs.
- Conversations, bots, and settings are stored in the browser's localStorage only. They do not follow a user between devices even when signed in.

## Capabilities and Constraints

- Stack: static HTML/CSS/vanilla JS, no build step; Node backend (`server/server.js` locally, `api/*.js` as Vercel functions) proxying to NVIDIA NIM. Supabase email/password auth.
- Chat models: Lumina Comet 1.0, Lumina Aurora 1.0, Lumina Eclipse 1.0 (Eclipse is a reasoning model), plus Lumina Flash 1.5 (small, fast, with a plan-then-check system prompt; listed under "More models"). Code-tab models: Lumina Code 1.0, Lumina Code Fast 1.0, Lumina Guard 1.0.
- Plans: Free ($0, about 40 Flash messages/day, Flash only, Chat only), Pro ($19), Max ($100), Ultra ($250); Pro and up include every model and space. Defined in js/plans.js and enforced server-side.
- Attachments (confirmed): images, PDFs, Word (.docx), code and text. Messages with images are routed automatically to a vision-capable model; text-only messages keep the picked model. PDF and Word text is extracted in the browser. A scanned PDF goes as pictures of its pages, at most four pictures a message in all; the person picks which pages, and the reply says which were looked at. Pictures inside a Word file or a normal PDF are not read, and the file's chip says so.
- Study: ```cards and ```quiz blocks in a reply become flashcards to flip and a quiz to tap (js/study.js), on every plan. The iPhone apps show the same block as plain text. Formulas are drawn with KaTeX (js/math.js, js/vendor/katex).
- Front page: landing.html (English) and th.html (Thai, chosen for Thai browsers). Change both together. A message typed there is kept in the browser and sent after signing in; nothing is answered without an account. The desktop app skips the front page.
- Vercel serverless request bodies cap at about 4.5 MB, so images must be downscaled client-side before upload.
- Eclipse is described as "Thinks before it answers", not as the most capable model: it runs on GLM 5.3 Flash, with the 30B Nemotron reasoning model as its fallback.
- Tools: web search (server-side, by itself for recent things), Deep Think, skills (prompt presets), thinking-level selector.

## Brand Commitments

- Name: Lumina AI. Model family names: Comet, Aurora, Eclipse; Lumina Code, Lumina Guard, Lumina Bot.
- Logo: quarter/crescent-moon mark (`assets/lumina-logo.svg`).
- Tagline in use: "Think, create, and explore with Lumina."
- Visual direction (owner's choice, 2026-12-01): ChatGPT-style layout and conventions, keeping Lumina's blue + purple accent pair. A themed alternative was offered and declined; future redesigns should not reintroduce a themed world without asking.

## Evidence on Hand

No testimonials, user counts, benchmarks, or press. Future work must not invent any of them.

## Product Principles

1. The first message must work on any device: the composer is the product.
2. Honest about capability: never claim more than the model behind a name delivers; say plainly when an attachment cannot be read.
3. Material in, answer out: attaching a photo or PDF should be as fast as typing.
4. Private by default: keys stay server-side; chat history stays in the user's browser unless that changes deliberately.

## Accessibility & Inclusion

Must work on touch screens with the on-screen keyboard open, with keyboard-only navigation, and with screen readers (existing ARIA roles preserved). Respect reduced motion. No specific standard has been mandated beyond that.
