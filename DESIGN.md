---
name: Lumina AI
description: A general-purpose AI chat app played straight at the category standard; graphite shell, text-only hierarchy, one blue-to-violet brand pair kept for a few moments.
colors:
  accent-blue: "#3b82f6"
  accent-violet: "#8b5cf6"
  moon-blue: "#5b8cff"
  graphite-app: "#171717"
  graphite-surface: "#212121"
  graphite-bubble: "#2f2f2f"
  my-bubble: "#2c4a7a"
  graphite-composer: "#303030"
  graphite-elevated: "rgba(255, 255, 255, 0.055)"
  graphite-hover: "rgba(255, 255, 255, 0.09)"
  graphite-border: "rgba(255, 255, 255, 0.09)"
  graphite-border-strong: "rgba(255, 255, 255, 0.17)"
  graphite-code: "#0d0d0d"
  text-primary: "#ececec"
  text-secondary: "#b4b4b4"
  text-muted: "#a3a3a3"
  paper-app: "#f9f9f9"
  paper-surface: "#ffffff"
  paper-bubble: "#f0f0f0"
  my-bubble-light: "#dce9fd"
  ink-primary: "#0d0d0d"
  ink-secondary: "#5d5d5d"
  ink-muted: "#696969"
  danger: "#f87171"
  ok: "#34d399"
  warn: "#fbbf24"
typography:
  hero:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI Variable Text\", \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif"
    fontSize: "clamp(40px, 5.2vw, 72px)"
    fontWeight: 600
    lineHeight: 1.04
    letterSpacing: "-0.035em"
  display:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI Variable Text\", \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI Variable Text\", \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif"
    fontSize: "clamp(30px, 3.8vw, 48px)"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.03em"
  title:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI Variable Text\", \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.3
  body-message:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI Variable Text\", \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.7
  body:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI Variable Text\", \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.5
  label:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI Variable Text\", \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1
  caption:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI Variable Text\", \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
  mono:
    fontFamily: "\"JetBrains Mono\", \"Fira Code\", \"Cascadia Code\", Consolas, \"Courier New\", monospace"
    fontSize: "0.86em"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  xs: "6px"
  sm: "8px"
  control: "10px"
  md: "14px"
  lg: "20px"
  bubble: "22px"
  card: "24px"
  composer: "28px"
  pill: "999px"
  full: "50%"
spacing:
  xxs: "4px"
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  xxl: "32px"
components:
  composer:
    backgroundColor: "{colors.graphite-composer}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.composer}"
    padding: "8px 10px"
  composer-input:
    typography: "{typography.body-message}"
    height: "44px"
    padding: "10px 10px 6px"
  send-button:
    textColor: "{colors.paper-surface}"
    rounded: "{rounded.full}"
    size: "36px"
  send-button-disabled:
    backgroundColor: "{colors.graphite-hover}"
    textColor: "{colors.text-muted}"
  send-button-stop:
    backgroundColor: "{colors.text-primary}"
    textColor: "{colors.graphite-surface}"
  tool-pill:
    textColor: "{colors.text-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: "36px"
    padding: "0 12px"
  tool-pill-icon:
    rounded: "{rounded.pill}"
    size: "36px"
  attachment-chip:
    backgroundColor: "{colors.graphite-surface}"
    rounded: "{rounded.md}"
    height: "56px"
    padding: "6px 30px 6px 6px"
  attachment-chip-image:
    rounded: "{rounded.md}"
    size: "56px"
    padding: "6px"
  button-primary:
    backgroundColor: "{colors.text-primary}"
    textColor: "{colors.graphite-surface}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "9px 18px"
  button-secondary:
    backgroundColor: "{colors.graphite-elevated}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.sm}"
    padding: "9px 18px"
  button-secondary-hover:
    backgroundColor: "{colors.graphite-hover}"
  button-ghost:
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.sm}"
    padding: "9px 18px"
  button-landing:
    rounded: "{rounded.pill}"
    height: "48px"
    padding: "0 22px"
  sidebar-item:
    textColor: "{colors.text-secondary}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    height: "38px"
    padding: "8px 10px"
  sidebar-item-active:
    backgroundColor: "{colors.graphite-elevated}"
    textColor: "{colors.text-primary}"
  icon-button:
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.control}"
    size: "40px"
  user-bubble:
    backgroundColor: "{colors.my-bubble}"
    textColor: "{colors.text-primary}"
    typography: "{typography.body-message}"
    rounded: "{rounded.bubble}"
    padding: "10px 18px"
  suggestion-chip:
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.pill}"
    height: "40px"
    padding: "0 14px"
  menu:
    backgroundColor: "{colors.graphite-surface}"
    rounded: "{rounded.md}"
    padding: "6px"
  text-field:
    backgroundColor: "{colors.graphite-elevated}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.sm}"
    padding: "10px 12px"
---

# Design System: Lumina AI

## Overview

**Creative North Star: "The Quiet Standard"**

Lumina is the category-standard chat app played straight, at the craft level of the tool people already know. The owner chose ChatGPT's layout and conventions on purpose (2026-12-01) and declined a themed alternative; the system's job is to be instantly legible as "a chat app" and then get out of the way. A neutral graphite shell (white in the light theme) carries all hierarchy through text weight and tone. There are no coloured panels, no decorative illustration, and no gradient type.

The brand lives in one pair: a blue (`accent-blue`) to violet (`accent-violet`) diagonal. It is spent on a handful of moments that mean something: the crescent-moon mark, the send button, and live or active state (the streaming dot, the thinking-level fill, focus rings, toggled tools). Everything else is graphite. Density is comfortable rather than tight; the composer is the centre of gravity and is built to work one-handed on a phone with the keyboard open.

Theme choice is a user setting, not an identity: Lumina Dark (default), Midnight, Aurora, Deep Space and Light reskin the same neutral roles, and five accent palettes swap the pair. Every rule below is written against roles so it survives any of those settings.

**Key Characteristics:**
- ChatGPT-standard layout: sidebar left, model picker in the top bar, centred conversation column, composer below.
- Graphite/white neutrals; hierarchy from text weight and tone, never from colour fields.
- One blue-to-violet pair, solid on the moon mark and send button, accent tint for active and focus state.
- System UI type stack; no web display font.
- Pills and circles for controls; soft 8-28px radii for surfaces.
- Mobile-first composer: 16px input, safe-area insets, tools collapse to 36px icons under 560px.

## One look

Lumina is one product on four screens: the website, the desktop app, the main iPhone app and Lumina Bot. They share one set of colours, one kind of bubble, one tab bar and one vocabulary. When a screen needs something new, change it here first, then everywhere (Dec 2026).

- **Colours:** the five themes have the same values on every platform. `css/themes.css` holds them for the web and desktop, `Theme.swift` for both iPhone apps (one file, copied into each app). `test/one-look.test.js` fails when they drift apart.
- **Bubbles:** your own message is the accent mixed into the page: 42% in dark themes, 18% in light. That is `--bubble` on the web and `Theme.bubble` on iPhone. A companion's bubble is neutral grey (`Theme.surface`). Only group chats add a faint wash of each companion's own colour, so you can tell who is speaking. Lumina's own answers have no bubble.
- **Quiet text:** placeholders, times and captions use the muted role and are at least 4.5:1 on the page, on cards and in the message box, in every theme. On iPhone, set a text box's hint with `Theme.placeholder`; the system's default is about 2:1 here.
- **Tab bar (phones):** a floating capsule, 58 high, 76 per tab, centred, icons only, with a soft pill behind the current one. It is a solid raised colour, never see-through, so a photo behind it can't tint it. The page fades out underneath it and lists end above it. Icons are near-black in light and white in dark, never the accent. Screen readers still get each name.
- **Header (phones):** the page's flat colour, a round 44px button on each side, the title between them.
- **Page titles in Lumina Bot:** Tasks and You both use the large left title.
- **Words:** the place where Lumina runs commands is "Lumina's computer". People never see VM, runner, sandbox, agentic or a server's address.
- **One job, one place:** an action appears once on a screen. A companion is large only on an empty chat; once you're talking it sits small in the header.

## The front door

What someone sees before they're in: `landing.html` and `th.html`, `login.html`, the desktop app's sign-in, and the signed-out screen of both iPhone apps (Dec 2026). It is the one place with a picture, and the picture is always the app icon's glass moon at night.

- **The night panel** (`css/stage.css`): `assets/night-moon.webp`, cropped close so the crescent runs off the edge, on `#070916`, the picture's own edge colour. It is night in every theme; the pieces standing on it (your bubble, Lumina's answer) are the app's own surfaces in the visitor's theme. 28px radius. The same panel is on the front page and beside the sign-in form. This is the only fixed colour outside the Code tab, and the only place the moon is more than a mark: don't use it inside the app.
- **Front page:** the first screen is the same page as the app's own home (see Home): the glass moon, one big line, a sentence, one message box, three quick starts, all centred on the plain page colour, with the top edge of the night showing under it. No split layout, no picture beside the headline. The message box is the main button. What's typed there stays in the browser (`lumina.firstMessage`), is shown on the sign-in page and is sent once they're in. Then the night plays as the page is scrolled, then what's free and what isn't, and one way in. English and Thai change together. Examples are made up; claims are not.
- **Home** (`index.html`, `#welcome`): a new chat is a clean page. The moon (60px), "Hi" and their first name if the account has one, the time-of-day line at 42px, the composer a step larger than in a chat, four quick starts. The context pane and the usage number wait until there's a message to count, unless they're asked for.
- **The scrolling night** (`js/landing.js`, `#run`): the night is a rounded card at the foot of the first screen and opens to the whole window on its way up. It stays pinned while four beats pass: a photo solved, a quiz, flashcards, an answer with its sources. Each beat is held for a while and handed over like a chat moving up, and the moon travels to a new place for each. The quiz and the flashcards are the app's own (`js/study.js`), not pictures of them. Four small moons that fill show how far along it is, and jump. Scrolling is never taken over: no snapping, no captured wheel. With reduced motion, or in a very low window, the same beats are a plain list. This is the front page's one piece of scroll motion; don't add another.
- **Signing in:** no card and no tabs. One 376px column: title, Google, then email, then the password on a second step (the browser's Back returns to the email). 52px pill fields and buttons, the main one inverted. Errors sit under the field they're about. "Sign in" and "Create account" are two modes with a switch under the form, because Supabase doesn't say whether an email has an account.
- **Desktop app:** opens on sign-in, never on the front page.
- **iPhone:** the launch screen's moon opens into the same picture, full screen (Lumi in Lumina Bot), with Google and email under it; email opens a sheet with the website's steps. `SignIn.swift` is one file, copied into each app.

## Colors

A near-achromatic shell with one cool brand pair held in reserve.

### Primary
- **Signal Blue** (`accent-blue`): the leading stop of the brand gradient on the send button and streaming dot; on its own it marks focus rings (2px outline, 2px offset), the caret, the text selection tint, active toggle borders and fills (14% fill, 45% border), the selected-option check, the PDF chip tile (18% tint), links (mixed 72% into text colour), and the drag-and-drop dashed border.
- **Moon Blue** (`moon-blue`): the fixed first stop inside the crescent logo SVG only. It does not follow the accent setting.

### Secondary
- **Dusk Violet** (`accent-violet`): the trailing stop of the brand gradient (135deg) and the end of the thinking-slider fill. Solid, it fills the account avatar disc.

### Neutral
- **Graphite App** (`graphite-app`): sidebar and page base behind the main column.
- **Graphite Surface** (`graphite-surface`): the main chat column, menus, popovers, modals, attachment chips.
- **Graphite Bubble** (`graphite-bubble`): companions' bubbles, cards and grouped rows on iPhone.
- **My Bubble** (`my-bubble`): your own message, the accent at 42% over the page (18% in light, `my-bubble-light`). It follows the accent setting.
- **Graphite Composer** (`graphite-composer`): the composer body; deliberately one step lighter than the surface so the input reads as the object on screen.
- **Elevated / Hover** (`graphite-elevated`, `graphite-hover`): translucent white overlays for active nav rows, inline code, secondary buttons (elevated) and every hover state (hover).
- **Hairline / Strong Hairline** (`graphite-border`, `graphite-border-strong`): dividers, pill outlines, menu edges; the strong step for focused composer, open pills and form fields.
- **Code Black** (`graphite-code`): code block ground.
- **Text Primary / Secondary / Muted** (`text-primary`, `text-secondary`, `text-muted`): body and titles; nav and supporting copy; timestamps, placeholders, captions.
- **Paper** (`paper-app`, `paper-surface`, `paper-bubble`, `ink-primary`, `ink-secondary`, `ink-muted`): the light theme's equivalents of the roles above, with the composer becoming white with a 12% ink border and a soft drop shadow.

### Status
- **Danger** (`danger`), **OK** (`ok`), **Warn** (`warn`): used as tints (12-24% fills, 35-50% borders) for error chips, the destructive button, toast edges, the edit banner, and the attachment budget meter when it runs high. Never as large solid fields.

### Named Rules
**The Three Moments Rule.** The brand gradient appears only on the moon mark, the send button, and live state (the streaming dot and the thinking-level fill). Focus, toggled state and your own bubble use the plain accent at tint strength. Every other surface, icon, and heading stays graphite.

**The No Gradient Type Rule.** Text is always a flat colour. The `.grad-text` hook inherits colour on purpose; do not reintroduce `background-clip: text`.

**The Roles Not Hexes Rule.** Components reference the role variables (`--bg-primary`, `--text-secondary`, `--accent-primary`), never the hexes above, so all five themes and five accent palettes keep working.

## Typography

**Display Font:** Figtree, with Anuphan for Thai (`--font-display`, self-hosted in `assets/fonts`, both SIL OFL). Greetings, front page and sign-in headlines only, at weight 450 to 500: size carries the emphasis, not weight. Other scripts fall through to the system's own.  
**Interface Font:** system UI stack (ui-sans-serif, -apple-system, Segoe UI Variable Text, Roboto, Helvetica Neue, Arial)
**Body Font:** the same stack
**Label/Mono Font:** JetBrains Mono (with Fira Code, Cascadia Code, Consolas fallbacks) for code, inline code and the Lumina Code terminal

**Character:** One native family at every size, so the app feels like part of the device. Hierarchy comes from weight (400 / 500 / 600 / 700) and tone, with tight negative tracking only on the large landing and welcome headings.

### Hierarchy
- **Hero** (600, clamp(40px, 5.2vw, 72px), 1.04, -0.035em; Thai clamp(34px, 4.3vw, 58px), 1.32, no tracking): the front page headline only.
- **Display** (600, 28px, 1.2, -0.01em; 24px under 760px): the empty-chat "What can I help with?" heading.
- **Headline** (600, clamp(30px, 3.8vw, 48px), 1.1, -0.03em): front page section titles.
- **Title** (600, 17px): the top-bar model picker, page and modal titles, landing feature terms; 16px for the model picker on phones.
- **Body (message)** (400, 16px x font scale, 1.7): assistant answers; user bubbles at 1.55. Markdown headings inside answers scale by em (1.5 / 1.3 / 1.16) at 700.
- **Body (UI)** (500, 14px): sidebar rows, conversation titles, menus at 13.5px, buttons at 600.
- **Label** (600, 13px): tool pills and chip names.
- **Caption** (400, 12px; 11.5px for descriptions and the budget readout): metadata, group labels (600), disclaimer, attachment sizes. Numeric captions use tabular figures.

### Named Rules
**The Sixteen Floor Rule.** Any text field a phone user types into is at least 16px (`max(16px, 16px x scale)` on the composer, 16px on auth forms under 480px) so iOS never zooms on focus.

**The User Scale Rule.** Reading sizes multiply by `--font-scale` (0.92 / 1 / 1.09) from the settings; chrome sizes stay fixed.

## Layout

The app shell is a two-column flex row filling `100dvh`: a 260px sidebar and a flexible main column. The sidebar holds New chat, search, the Chat / Lumina Code / Lumina Bot nav, dated conversation history, and the account row pinned to the bottom. The main column has a 56px top bar (model picker left, actions right) and a centred conversation column: messages max 768px, composer area max 800px with 16px side padding.

On wide screens an empty chat centres heading, composer and suggestion chips as one group (shifted up by 8vh); once a conversation starts the composer docks to the bottom. Under 860px the sidebar becomes an off-canvas drawer (min(300px, 86vw)) over a 50% black scrim, the top bar drops to 52px, and composer padding tightens to 8px. Under 760px the welcome title drops to 24px and the disclaimer hides. Under 560px the composer's tools collapse to icon-only 36px circles, its menus open full-width above it, and its radius tightens to 24px.

Spacing runs on a 4px base with 6/8/10/12/16/24/32 as the working steps; sidebar rows breathe at 8-10px, message rows at 12px vertical with 14px gaps. Every edge that meets a device bezel adds `env(safe-area-inset-*)`: top bar top, sidebar footer bottom, composer area bottom, landing nav and footer.

The front page and the sign-in page are described under "The front door".

## Elevation & Depth

Flat by default, with depth carried by tonal steps (app → surface → composer → bubble) and translucent overlays. Shadows appear only on things that float above the page.

### Shadow Vocabulary
- **Pop** (`box-shadow: 0 12px 36px rgba(0,0,0,0.28), 0 2px 8px rgba(0,0,0,0.18)`): dropdown menus, the thinking popover, context menu, modal card, toast. Lighter in the light theme.
- **Soft** (`box-shadow: 0 10px 34px rgba(0,0,0,0.35)`): the off-canvas sidebar drawer on mobile.
- **Composer** (dark: `0 0 0 1px rgba(255,255,255,0.02)`; light: `0 4px 16px -6px rgba(0,0,0,0.12)`): the composer's own edge, from `--composer-shadow`.
- **Stage reply** (`box-shadow: 0 24px 60px -24px rgba(0,0,0,0.7)`): the answer card on the night panel only.
- **Focus ring** (`box-shadow: 0 0 0 3px` accent at 22%): auth form fields on focus.

### Named Rules
**The Float Only Rule.** A shadow means "this is above the page and will go away": menus, popovers, dialogs, toasts, drawers. Resting surfaces, chips, bubbles and cards stay flat with a hairline.

## Shapes

Two families. Controls are pills or circles: tool pills, suggestion chips, landing CTAs and the toast use the full pill (999px); send, avatars, remove badges and step counters are circles. Surfaces use soft rounded rectangles stepped by size: 6-8px for inline code, small buttons and table frames; 10px for sidebar rows, icon buttons and dropdown triggers; 14px for menus, popovers and attachment chips; 20-24px for modals, the auth card and the landing picture; 22px for message bubbles; 28px for the composer. Users can shift the base radius scale small / medium / large from settings (`--radius-sm`, `--radius`, `--radius-lg`), so surfaces that use those variables follow the preference. Borders are 1px hairlines in `graphite-border`; nothing uses heavy strokes except the 2px dashed drop target.

## Components

### Composer (signature)
The product's centre. A rounded slab one tone lighter than the page.
- **Shape:** 28px radius (24px under 560px), padding 8px 10px.
- **Colour:** `--composer-bg`, `--composer-border`, `--composer-shadow` per theme; border goes to the strong hairline on `:focus-within`.
- **Input:** auto-growing textarea, min 44px, max 40vh, 16px/1.5, transparent.
- **Bottom row:** attach (+) icon pill, Search toggle, Deep Think, Tools/skills menu, thinking level, then the send button pushed right.
- **Send:** 36px circle filled with the brand gradient, white icon; hover brightens 10%, press scales to 0.94; disabled drops to the hover overlay with muted icon; while streaming it becomes a stop button in text-primary on surface.

### Tool Pills
- **Style:** 36px tall, pill radius, 1px hairline, transparent, 13px/600 label with 16px icon.
- **Active (toggled):** accent 14% fill, accent 45% border, label mixed 70% accent into text.
- **Open (menu):** elevated fill with strong hairline; chevron rotates 180deg.
- **Phones (under 560px):** labels hide and every tool becomes a 36px icon circle so the composer stays two rows.
- **Menus** open upward from the composer, animated 160ms with a slight rise and scale.

### Attachment Tray (signature)
- **Chips:** 56px tall, 14px radius, hairline border on the surface colour, with a 42px thumbnail (9px radius), name (13px/600) and meta line (12px muted, tabular). Image chips shrink to a 56px square thumbnail only.
- **Documents:** the thumb becomes an accent-tinted tile with a document icon.
- **Status:** reading dims the thumb and shows a spinner; errors turn the border and tile to danger tint and wrap the reason to two lines.
- **Remove:** 22px inverted circle badge at the top-right corner, ringed in the composer colour, with a 10px invisible hit extension.
- **Budget meter:** a 72px by 4px track under the tray, fill in text-secondary, switching to warn when high, with an 11.5px tabular readout.
- **Drop target:** dashed 2px accent border, 20px radius, surface faintly tinted with accent.

### Buttons
- **Shape:** gently rounded (8px) in the app; full pill and 40-48px tall on the landing page.
- **Primary:** inverted: text-primary background with surface-coloured text, 9px 18px, 14px/600. Hover mixes 14% toward the surface. It is deliberately not the brand gradient.
- **Secondary:** elevated overlay with hairline; hover to the hover overlay.
- **Ghost:** transparent, secondary text; hover fills.
- **Danger:** danger at 16% fill, 40% border, danger text.

### Navigation (sidebar)
- **Rows:** 38px min height, 10px radius, 14px/500 with 18px icon. Nav rows sit in secondary text and lift to primary on hover; the active row gets the elevated overlay and primary text.
- **History:** 36px rows, 14px titles, 12px/600 muted group labels; the row's menu button appears on hover or focus.
- **Footer:** account row with a 32px violet avatar disc, pinned bottom with safe-area padding.
- **Mobile:** off-canvas drawer, close button visible, scrim behind.

### Model Picker
A borderless dropdown in the top bar left: 17px/600 model name with a chevron (16px on phones), opening a 280px menu of two-line options (14px/600 name, 12.5px muted description) with an accent check on the selected one.

### Messages
- **Assistant:** no avatar, no bubble; full-width 16px/1.7 text in a 768px column, action buttons (32px, 8px radius, muted) always visible underneath.
- **User:** right-aligned bubble in `my-bubble`, 22px radius, max min(76%, 560px). Attached images sit above it at 168px tall (120px when several), 16px radius, zoom cursor.
- **Streaming:** a 9px gradient dot pulsing beside a 14.5px secondary status line.

### Study cards and quizzes (`css/study.css`)
- **Frame:** one hairline card on the page colour, 20px radius, 12-16px padding; title and count on top, a 4px progress track filled in secondary text.
- **Flashcard:** two faces in one grid cell, so it is as tall as the longer side; it turns over in 420ms, or at once under reduced motion. "Show answer", then "Again" and "Got it".
- **Quiz:** 50px option rows with a round letter (ก ข ค ง for Thai questions). After a tap, green and red mark right and wrong with an icon as well as the colour, and the reason follows.
- **Formulas:** KaTeX at 1.1em; a formula wider than the screen scrolls by itself, never the page.

### Inputs / Fields
- **Style:** elevated overlay fill, strong hairline, 8-12px radius, 10-14px padding.
- **Focus:** border switches to the accent; auth fields add a 3px accent halo at 22%.
- **Global focus:** every focusable element gets a 2px accent outline at 2px offset.

### Lumina switcher, model picker, account menu (Dec 2026)

- **Lumina switcher** (top bar, `#space-btn`): the product name with a chevron opens a three-row menu (Lumina, Lumina Code, Lumina Bot), each an outlined 36px icon tile, a name and one line of description. Spaces the plan doesn't include carry an outlined plan badge ("Pro") instead of being hidden. This replaced the sidebar's Chat / Code / Bot rows.
- **Model + effort picker** (`js/picker.js`, `css/picker.css`): one control, two views. Main view: effort label in the accent colour, the model name as a link to the model list, a four-stop pill slider (white knob, stop dots, brand-gradient fill at 22% opacity: this is the "thinking-level fill" moment of the Three Moments Rule), the level description, and a reset button that appears only off the default. In chat it sits in the composer beside send and shows the short name ("Aurora 1.0 Medium"); in Lumina Code it is the status-bar label, reskinned by `.mp-term`.
- **Account menu** (sidebar footer): the footer row is a button (avatar, name, "· Plan", chevron) that opens an upward menu: email, Settings, Marketplace, Keyboard shortcuts, Usage, Upgrade plan, Install app, Log out. Only items that work are listed.
- **Sheets** (`css/account.css`): Usage, Plans and Keyboard shortcuts open in a native `<dialog>` (22px radius, Pop shadow; bottom sheet under 560px). Plans is a four-card grid; Pro is marked with an accent-tinted border, the current plan with an elevated fill.
- **Welcome line**: typed in once per empty chat, one line per time of day, characters already laid out so nothing reflows; zero-width accent caret that fades after typing. Reduced motion shows it whole.

### Marketplace and Settings (`css/market.css`, `css/settings.css`)

Both are one large panel on `--bg-app`: 24px radius, 1px `--border`, the title (17px, weight 600) top left and a round Close top right. On phones the panel fills the screen.
- **Marketplace** (`marketplace.html`, `js/market-page.js`): Discover and Installed in a pill switch, search on the right. Discover has three slow rows of shortcut pills (they stop on hover, on keyboard focus, with Pause, and don't move at all under reduced motion), filter pills, then groups of items in three columns (two under 1120px, one under 640px). An item is a 40px icon tile, a name, a line or two of quiet text and one outlined pill button, over a hairline.
- **Name groups for what they are.** Lumina has no usage numbers, so there is no "Most used". Counts are counted, never rounded up.
- **The public list** (servers nobody at Lumina has checked) stays under Lumina's own list, behind a rule, with the amber "Not checked by Lumina" flag. Its button says Review, never Connect, and opens who runs the server first. Strangers' words are shown as plain text and never translated.
- **Settings**: icon and label rows on the left, one section at a time on the right. Browsing and managing add-ons happens in the Marketplace, so Settings only links there. When an update is ready, the About row says so.

### Phones (`css/phone.css`)

`js/mobile.js` sets `<html data-ui="phone">` on phones and tablets. It is the desktop shell tuned for one thumb, and it looks like the iPhone apps. It replaced Liquid Glass (`css/glass.css`: colour orbs behind see-through panels), which made the phone website look like a different product.
- **Touch:** every row and action is at least 44px tall (40px for icon actions under an answer and the composer's tools).
- **Empty chat:** the greeting sits in the open space and the four suggestions form a 2x2 grid just above the composer.
- **Settings:** grouped lists on a raised card, 52px rows, 20px radius.

## Do's and Don'ts

### Do:
- **Do** keep the ChatGPT-standard layout: sidebar left, model picker top-left, centred column, composer under the welcome heading on desktop and docked bottom on phones.
- **Do** spend the blue-to-violet gradient only on the moon mark, the send button, and live state; use the plain accent at tint strength (14-22%) for active and focus.
- **Do** build every new screen from the role variables in `css/themes.css` so all themes and accent palettes keep working.
- **Do** make phone text fields at least 16px and pad every bezel-facing edge with `env(safe-area-inset-*)`.
- **Do** collapse composer tools to 36px icon circles under 560px rather than letting the composer grow a third row.
- **Do** keep shadows for floating layers (menus, popovers, dialogs, toasts, drawers, the phone tab bar).

### Don't:
- **Don't** put gradient fills on text, headings, icons or ordinary buttons; the primary button is inverted text colour, not the gradient.
- **Don't** add glow halos or blurred colour orbs behind content.
- **Don't** reintroduce a themed visual world in place of the standard layout without asking the owner.
- **Don't** hard-code hex values in component CSS; the Lumina Code terminal's fixed dark palette is the one deliberate exception.
- **Don't** give phones a second look: no colour orbs, shine or see-through panels.
- **Don't** load a web display font; the system UI stack is the identity.
