---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["landing.html","login.html","settings.html"]
---

# Lumina chat app (index.html) and sibling pages

Mode: Operate (chat, Code, Bot, settings); landing.html is Persuade inside the same system; login is Operate.
Audience/job: public sign-ups on any device asking questions and handing over photos and PDFs.
Constraints: static HTML/CSS/JS, no build step; Vercel body cap ~4.5 MB; existing theme/accent settings keep working.

## Direction contract

THESIS: The category standard, played straight at ChatGPT's craft level. Refuses the incumbent's blue-purple gradient sprayed on every heading, icon and button.
OWN-WORLD: Neutral graphite (dark default) / white (light) shell; text-only hierarchy; the blue→purple pair appears in exactly three places: the moon logo, the send button, and focus/active state. No gradient text, no glow halos.
STORY: A visitor understands it's a chat app instantly, types or attaches a photo/PDF, and gets an answer that says which reader handled it.
FIRST VIEWPORT: Sidebar left (new chat, search, Chat / Lumina Code / Lumina Bot nav, history, account). Top bar: model picker left, actions right. Centre: "What can I help with?" with the composer directly under it on desktop; on phones the composer docks to the bottom. Composer: attach (+), Search, Deep Think, Tools menu, send.
FORM: canon (standing exit chosen by owner over the roll), seed:03af3e5a677bd66e. Signature: attachment tray with live thumbnails, per-file status and a byte budget.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
