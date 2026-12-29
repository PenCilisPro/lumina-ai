# Lumina Bot for iPhone

A separate iPhone app (iOS 17+) built around one idea: a companion you
talk to that also keeps your day on track. It has an animated character
with moods, a to-do list it can add to and tick off from the chat,
reminders, and a daily check-in where the companion texts you first.

It uses the same backend and accounts as Lumina: `/api/chat` and
`/api/usage` on https://lumina-ai-sooty-nine.vercel.app, and the same
Supabase project for sign-in.

Usage is one daily limit per account, counted on the server, so messages
in Lumina and Lumina Bot come out of the same allowance. Lumina Bot reads
it again after every reply and whenever you come back to the app.

## What's in it

| Screen | What it does |
| --- | --- |
| Bot | The companion (large when the chat is new, smaller while you talk), today's card, the chat, quick chips (Plan my day, What's on my list?, Remind me to…, How was today?), and the + menu: Camera and Photos (a panel under the message box) and Files, then Connectors (your Lumina connectors, each with its logo; connect, disconnect and turn them on for the chat), Skills (Writing Assistant, Study Coach and the rest) and the model. The phone button calls the companion: you talk, it answers out loud (Apple speech recognition and the phone's voices, on the device), and every turn lands in the chat. Hold a message for reactions, Reply, Copy and Report. Tap empty space or scroll to hide the keyboard |
| Tasks | Overdue, Today, Upcoming, Anytime and Done. Swipe to finish or delete, tap to edit. A sparkle marks what the companion added |
| You | Pick or make a companion, the model, check-in times, iPhone access (Calendar, Reminders, Contacts, Alarms, and the alarms Lumina Bot set, with Cancel), theme (Midnight pure black, Dark, Light) and accent, account (sign out, delete account) |
| Companions | Lumi, Nova, Sage and Volt built in; make your own with a name, a vibe, a body shape, a face and a colour (gradient or flat), each sorted into groups. The outlines come from `tools/companion-shapes.js`, which the website uses too. Group chats: pick two to four companions who answer you and each other |


How the companion changes your list: its reply ends with markers like
`[[todo: Call the dentist | 2026-12-12 18:00]]` or `[[done: invoice]]`.
The app hides them, applies them, and shows "Added: …" or "Done: …" under
the message (`Core/ActionParser.swift`). The system prompt is in
`Core/ChatStore.swift`.

Files (`Core/FileBlocks.swift`, `Core/MadeFile.swift`, `Views/MadeFileCard.swift`):
ask for a file and the companion's reply carries it as a block:
`[[file: plan.docx]]`, the whole file, `[[/file]]`. The app takes the block
out, makes the file and shows a card under the message: tap to open, or
share or save it with the button beside its name. It works in a companion's
chat, a to-do's chat, a group (the first to answer makes it) and on a call,
in any language. Types: Word, Excel (with working formulas), PowerPoint, PDF,
CSV, text, Markdown, HTML, JSON and code files. Not pictures or zip files.
A PDF gets a look of its own (js/docs-style.js): ask for a font or a color, or
pick them with the palette button on its card.
Documents are written in Markdown and made by the writer the desktop app and
the website use (`js/docs*.js`, `js/bot-files.js`): `LuminaBot/Resources/` has
copies, run by `Core/DocsJS.swift`; after a change copy them again
(`test/docs.test.js` checks). `Core/DocPDF.swift` draws the PDFs.
Only the file's text is kept, in the message, so it's there after a restart
and goes when the chat is cleared. While it's being written the chat says
"Writing plan.docx", never the raw text. A file that was cut off, or that
can't be made, isn't shown, and the message says so, also when the model
claims a file it never wrote. The newest files (20,000 characters) go back
to the model with each message, so "add a day" works; a changed file is a
new one. A reply with a file may be 8,192 tokens instead of 4,096, and counts
as one message. What's in a file is never read as a marker, names lose
folders and hidden characters, unknown types get `.txt`, and an HTML page
opens shut in: it can't load or send anything. A PDF opens in iOS's own preview; the rest in
the app's reader, a spreadsheet as a table.

Files on your computer (`Core/ComputerWork.swift`, `Views/WorkCard.swift`):
ask for something with files there and the reply ends with
`[[work: the job in plain words]]`. The Lumina app on that computer does it, in
a folder you allowed (its Settings > Background & remote > "Take work from my
phone"). The card shows each step and asks before every change; a delete is
always asked, names the exact path, and goes to the Recycle Bin. A job that
follows a reply which read the web waits for Start.

Web pages: send a link, or ask something that needs one, and the reply reads
the page first (the server opens it: `server/page.js`). The row above the reply
names the page.

Calendar, Reminders and Clock (`Core/DeviceStore.swift`): once you allow
them, your next 7 days of events and your open reminders go to Lumina's
server with each message so the companion can plan around them. When it
wants to change something it writes `[[event: …]]`, `[[reminder: …]]`,
`[[alarm: …]]` or `[[timer: …]]`, and the app shows a card with Add and
Not now. Nothing is written until you tap Add. Alarms and timers use
AlarmKit on iOS 26, so they ring through silent mode like Clock alarms;
before iOS 26 they're a plain notification. iOS gives apps no access to
the Clock app's own alarms, so the companion only sees the ones it set,
and a timer has no live countdown on the Lock Screen (that needs a widget
extension).

Contacts, texts and Maps (`Core/PhoneBook.swift`, `Views/PhoneCards.swift`):
the companion writes `[[contact: Mai]]`, `[[text: Mai | Running late]]` or
`[[directions: Siam Paragon, Bangkok | transit]]`, and the app shows a card
with Find, Open in Messages or Open in Maps, and Not now. Contacts are read
on the phone after the tap and looked up again each time the card is shown:
what's found isn't saved in the chat and never goes to the server. The model
only gets a line that the search was run, the text sent or Maps opened. A text
goes to a name only when one contact fits it word for word with one number (or
one mobile); otherwise you choose on the card, or in Messages when nobody fits
or contacts aren't allowed. Messages is iOS's own sheet, so only you can press
Send. Maps is a map link: Maps fills in where you are, and the app never asks
for your location. SMS and iMessage only, and Apple Maps only.

Messages (`Views/MessageActions.swift`): hold a message for a reaction
(kept on the phone; the companion doesn't see it). The row shows your six
most recent reactions; "+" opens every emoji, searchable by its English
name (`Views/EmojiPicker.swift`). Then Reply (quotes the
message above the box and sends it to the model as context), Copy, and,
on the companion's replies, Report. A report goes to `POST /api/report`
(`server/reports.js`), which stores it in the `lumina_reports` table with
the reported reply, the reason, your note and the six messages before
it. Only the user's own session can add a report and nobody can read them
through the API: they're read in the Supabase dashboard (Table editor >
lumina_reports) or with the service key. The table comes from
`supabase/migrations/20261211020000_lumina_reports.sql`; until it has been
run the endpoint answers 503 and the app says reports aren't switched on.

Closed or offline (`Core/ReplyResume.swift`, `Shared/ServerReplies.swift`):
a typed message to one companion carries a reply id, and the server
finishes that reply even if the app is closed. It's in the chat at the
next start, and iOS shows a notification when it ends. Without a
connection your message waits in the chat ("Don't send" lets it go) and
goes out by itself, once. Calls, check-ins and group replies still need
the app open; a group message written offline waits too. It needs the
`lumina_replies` table (main README, "Replies that finish after the app
closes"); until that exists, replies work as they did before.

The same menu has Edit on what you last said and Try again on the reply
to it (`ChatStore.edit`, `ChatStore.redo`). Only the newest exchange can
change: a companion's chat is one long thread, so going back further would
throw away everything after it. A reply that's replaced takes back the
to-dos it added or ticked off; anything you added to Calendar, Reminders or
Clock with Add stays.

Search (⋯ > Search chats, `Views/ChatSearchView.swift`) looks through every
chat on the phone and opens the chat at the message.

Face ID lock (You > Face ID lock, `Shared/AppLock.swift`, the same file as
in the main app): asks when you open or come back to the app, with the
iPhone's passcode as the way back in. The app switcher shows only Lumi
asleep, the daily check-in's notification doesn't say what it says, a
call's captions stay off the Lock Screen, a call that's running goes quiet
until you unlock, and "talk to Lumi" from Siri waits for it.

Tasks that talk to each other (`Core/TaskTalk.swift`, `Views/TaskChatView.swift`):
a to-do can have its own chat (swipe it right > Talk, or open it > Talk to
Lumi about this). Plain to-dos stay plain. In a task's chat the companion
sees the titles of your other open tasks and can end a reply with
`[[tell: #2 | The trip is 14 to 18 January]]` or
`[[ask: #2 | Which dates are we going?]]`. A tell puts a note in the other
task's chat and costs nothing. An ask is answered from the other task's chat
by one more model call, and a second one writes the reply that uses it, so a
message that asks uses three of the daily limit instead of one. Neither the
answer nor that last reply can ask again, so tasks can't loop. Both chats show
every note as a row; Tasks > ⇄ lists them all and has the off switch, and
"Keep private" leaves one task out. What another task says is information:
proposals still wait for your tap, and a reply set off by an answer can't tick
to-dos off, use connected apps or save to memory. Everything is on the phone:
the chat is `ChatStore.threads["task:<to-do id>"]`, and a note is a
`BotMessage` with `between` (kind, from, to, text, answer, state), the same id
in both chats. For the desktop and web bot, to-dos need stable ids and
messages the same `between` field; sharing tasks across devices would also
need to-dos and task chats synced, which they aren't today.

Group chats (`ChatStore.sendGroup`): each message you send gets one
reply from every companion in the group, one after another, each in its
own personality and able to react to what the others just said. Then
they stop and wait for you, so they never talk in a loop. That's 2 to 4
model calls per message (one per companion), and each counts toward the
daily limit like a normal message. Group replies don't change your list
or your phone.

Calls and languages (`Core/VoiceCall.swift`, `Core/SpeechLanguages.swift`):
Apple's recognizer hears one language at a time, and two of them at once
break each other. So the language you were last heard in listens, and when
it isn't sure of what it heard, the same sound goes to the next one. In Thai
the companion is told to answer in spoken Thai
and the reply is read in one of Lumina's natural Thai voices, made on
Lumina's server (`Core/CloudVoice.swift`, as English is), or by the iPhone's
Thai voice without a connection, or if you downloaded a better one. Say
"hang up" or "วางสาย" and the call ends with nothing sent or said
(`Core/HangUp.swift`, a copy of the website's rule). The line of bars on the
talk bar is how loud the microphone hears you. Thai recognition uses
Apple's servers, so it needs a connection. The phone button in a group
chat starts a group call: everyone answers in turn, each read in its own
voice, then the
call listens to you again. Tap whoever is talking to cut the round short.

Avatar moods: idle (blinks, looks around), listening (you're typing),
thinking (ring spins), talking (mouth moves while the reply streams),
happy (after a reply), sleepy (late at night). All drawn in code, in
`Views/AvatarView.swift`.

Defaults: Midnight theme with the blue-to-violet accent, Lumina Comet
(fast, works on the free plan), low thinking effort (the slider in the + menu changes it; calls and the check-in stay low), daily check-in 09:00.

## Versions

Settings shows the version and build, like "1.2 (build 3)". Raise
`MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in the Xcode project with each change.

- **1.18 (build 21):** long chats are read as far as the model can hold instead of the last 30 messages, a ring in the message box shows what fills that, and /compact swaps the older messages for a summary.
- **1.17 (build 20):** the switch below is only for Apple's newest speech model; the strong accent setting measured worse than the usual recognizer.
- **1.16 (build 19):** a switch under Voice and sound tries Apple's newer speech recognition (iOS 26) for English, with a setting for strong accents or the newest model. Off, nothing changes.
- **1.15 (build 18):** the + menu is the main app's: big Camera, Photos and Files, Plugins, and the effort slider at the bottom, on calls too (`Shared/MenuKit.swift`, `Views/PlusMenu.swift`). The message box opens up when you tap it and shows the model's name, which opens the model list. Connectors and skills are one Plugins page (`Shared/PluginsPage.swift`). A new top effort level, Ultra Brain. The tab bar is the main app's, with a gear for Settings. Swiping right on the chat brings out the companions, so replying to a companion's message is now a swipe left, like your own. The rows of apps on the Plugins page follow your finger.
- **1.14 (build 17):** English with a strong accent isn't written down as garbled Thai any more, and when words weren't clear the companion is told so, on calls and for the message box's mic.
- **1.13 (build 16):** Photos and Camera open in a rounded panel under the message box, where the keyboard would be, with the chat still in view (`Shared/AttachPanel.swift`, the same file as in the main app). Photos you tick join the message at once and leave it when unticked; a button in the panel opens the whole library, or iPhone's full screen camera. On a call there's a message box too: type, or add photos and files, and it's answered out loud (`Shared/CallMessageRow.swift`). A photo with nothing typed goes with the next thing you say.
- **1.12 (build 15):** calls understand English with an accent better, and when the words weren't clear the companion is told what else they may have been. The message box's mic hears something short once more when it wasn't sure of it.
- **1.11 (build 14):** a pause to think doesn't end your turn (2.5 to 4.5 seconds, by how finished the sentence sounds; tap the face to send at once), listening in one language at a time with a second look when it's unsure, "hang up" in more words and in any language it was heard in, one sound when a call connects in place of the ringtones, new natural English voices, and the message box's mic says so when nothing comes of it.
- **1.10 (build 12):** finding a contact, a text filled in for you to send, and directions in Maps, each after a tap. These cards, and iOS's question about contacts, are in Thai too.
- **1.9 (build 11):** natural Thai voices, a line on the talk bar that shows how loud you are, and "hang up" or "วางสาย" ends the call.
- **1.8 (build 10):** Word, Excel and PowerPoint files, better looking PDFs with charts, changing a file you already have, reading web pages, and jobs with files on your computer that ask before each change.
- **1.7 (build 9):** companions make files: ask for a PDF, a spreadsheet (CSV), a text or web page, and open, save or share it from the chat.
- **1.6 (build 8):** replies start sooner (connectors only when a message mentions an app, since connector replies don't stream), a reply shows up whole once it's written (typing dots until then; calls still speak as words come), smoother no-bounce animations, saves in the background, changing the theme keeps you where you were, pick any installed voice for each companion, louder calls on the speaker, five original ringtones with a ringing animation, an animated call button, anything a call adds or proposes shows in the chat afterwards with what you said and an Add button, and send, typing and reply animations that follow Reduce Motion.
- **1.5 (build 6):** companions write like a friend texting (short, no stock openers or closers, no lists in chat, still say they're an AI if you sincerely ask), calls use the best voice installed on the phone with a different one per companion where there are several, double-tap a message to heart it, companions sometimes react to your messages (never two of your last four, never on calls), swipe a companion's message right to reply, a mic beside Send that types what you say into the box, and photos and files in group chats.
- **1.4 (build 5):** tapping anywhere outside the text box hides the keyboard on a real iPhone, bubbles for companions' messages, swipe a message left to reply, calls shown as one row with the transcript on its own page and a Call history, @ tags in group chats (only the tagged companion answers), Settings > Sound (voice speed and volume, call sounds, reply sound, haptics), and group calls that follow your language and write whole sentences.
- **1.3 (build 4):** "Hey Siri, talk to Lumi", Action Button and Control Center button, calls on the Dynamic Island and Lock Screen.
- **1.2 (build 3):** long-press menu (react, reply, copy, report), group chats and group calls, Thai on calls, more reaction emojis with a full picker, 21 companion colours (15 new) and 20 faces to pick from.
- **1.0 (build 1):** every build before 1.2, including calendar and reminders, said 1.0.

## Siri, Action Button and Dynamic Island

- **"Hey Siri, talk to Lumi in Lumina Bot"** (also "Call Lumi in Lumina Bot", and Thai phrases such as "คุยกับลูมิใน Lumina Bot") opens the app straight into a call with Lumi. iPhone doesn't let apps listen for their own wake word, so a bare "Hey Lumi" can't work; it has to go through Siri.
- **Action Button and Control Center:** "Talk to Lumi" shows up as a shortcut for the Action Button, and as a Control Center / Lock Screen control on iOS 18 and later.
- **Dynamic Island and Lock Screen:** a call shows the companion on the left and a sound wave on the right; held down it shows the status, call time, last line, Mute and End. The Lock Screen gets a banner with End. iOS limits how often an island updates, so the wave steps about once a second instead of moving smoothly.
- Code: `LumiWidgets/` is the widget extension (`LumiWidgets.swift`); its other files are shared with the app. `Core/LiveCall.swift` starts and updates the activity, `Core/LumiShortcuts.swift` holds the Siri phrases.

## Folder layout

- `LuminaBot/Shared/`: copies of files from the main app (`ios/Lumina`):
  sign-in, the API client, models and plans, theme. Each file says where
  it came from. Keep them in step by hand, or move them into a shared
  Swift package later.
- `LuminaBot/Core/`: companions, to-dos, notifications, chat, settings,
  screenshot mode.
- `LuminaBot/Views/`: the screens.

## App icon

The icon is the crescent-moon face. To change it, replace this one file with
a 1024×1024 PNG (square corners, no transparency) and keep the name:

`ios-bot/LuminaBot/Assets.xcassets/AppIcon.appiconset/AppIcon.png`

The other icons in You > Appearance > App icon are the `AppIcon-…` sets next
to it, each with a small `IconPreview-…` picture for the list
(`Views/AppIconPicker.swift`).

An optional prompt for ChatGPT, if you want one:

> Design an iOS app icon, 1024×1024 pixels, a full square with no rounded
> corners and no transparency (iOS rounds the corners itself). No text or
> letters anywhere.
> Subject: a friendly AI companion character for an app called Lumina Bot.
> It is a soft, glossy, round blob creature, a little squishy, floating in
> the middle and filling about 65% of the canvas. Two tall white
> pill-shaped eyes, a small white smile and a faint pink blush on the
> cheeks. Its body is a smooth gradient from electric blue #3B82F6 at the
> top left to violet #8B5CF6 at the bottom right, with a soft highlight on
> the upper left and a gentle inner glow.
> Background: pure black #000000 with a faint blue-violet glow behind the
> character.
> Style: clean, modern, slightly 3D with simple shading, high contrast,
> easy to read at small sizes on a home screen.
> Avoid: text, borders, robot heads, antennas, human or anime faces, photo
> realism and busy detail.

## Install from a Windows PC (no Mac, free Apple ID)

The same steps as Lumina, with `LuminaBot.ipa`: see
[ios/README.md](../ios/README.md), "Install from a Windows PC". In
Sideloadly, don't turn on the option that removes app extensions. Calls on
the Dynamic Island and the Control Center button live in one.

## Run it on your iPhone with a Mac (free Apple ID)

1. Open `ios-bot/LuminaBot.xcodeproj` in Xcode 26 or newer.
2. Target **LuminaBot** → **Signing & Capabilities**: pick your Personal
   Team and change the bundle id `com.example.luminabot` to something
   unique.
3. Pick your iPhone and press Run. With a free Apple ID the install stops
   opening after 7 days; press Run again to renew it.

Screenshots: `.github/workflows/ios-bot-screenshots.yml` builds the app
for the Simulator and runs `scripts/screenshots.sh`, which launches it
with `-LuminaDemo YES -BotScreen home|chat|tasks|companions|settings|signin`.
Its "only" box takes `phone-tools` for the contact, text and Maps cards,
and `phone-live` for what iOS shows behind them.

## Daily check-in

Once a day, at the time set in You > Check-in, the companion texts you
first (`LuminaBot/Core/DailyCheckIn.swift`). It replaced the fixed
morning brief and evening check-in notifications; "Plan my day" and
"How was today?" on Home still ask for a brief any time.

- Written by Lumina Flash through `/api/chat` with `memory: "read"`, so
  the server adds what Lumina remembers about you (none if you turned
  memory off on the website or desktop). It also sees your list, your
  calendar and the last few messages, in the companion's own voice.
- The companion answers SKIP when it has nothing specific to say, and
  that day sends nothing. It also skips a day you chatted in the three
  hours before, and stops after three check-ins in a row that you
  didn't open the app for, until you open it again.
- The notification carries the real message. When its time passes, the
  same words go into the chat as the companion's message.
- Each written check-in is one Flash message on your daily limit (at
  most two a day, when the first one gets old before it's sent).

## Not done yet

- The daily check-in is written on the phone ahead of time (when you
  open the app in the 12 hours before it, or when iOS wakes the app in
  the background shortly before), then sent as a local notification. If
  iOS never wakes the app and you don't open it, there's nothing written
  and nothing is sent that day. A check-in written on time every day
  needs Apple push (APNs) and a server job.
- Chats, companions and the to-do list stay on the phone. They don't
  sync with the website or the main app, and they're lost if the app is
  deleted. Syncing needs a Supabase table and a migration.
- Signing in here doesn't sign you in to the main Lumina app (separate
  Keychain). Sharing needs an App Group and a paid Apple developer team.
- English only, apart from the contact, text and Maps cards, which are in
  Thai too (`Localizable.xcstrings`).
- Only tested in the Simulator.
