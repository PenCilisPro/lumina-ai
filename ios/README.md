# Lumina for iOS

A native SwiftUI app (iPhone and iPad, iOS 17+) that does what the
mobile website does, with the same look: the glass top bar with the
chat's name and today's usage, the accent glow, the typed greeting, the
glass message box, the Chat · Code · Creations · Schedule tab bar and the
sidebar that slides in from the left (with Library and Get Lumina Bot). Theme values live in
`Lumina/Views/Theme.swift`; the website's five themes and five accents
are all there.

It talks to the same backend as the website: `/api/chat`, `/api/usage`,
`/api/tasks`, `/api/account/delete` on https://lumina-ai-sooty-nine.vercel.app,
and the same Supabase project for sign-in and chat sync
(`lumina_conversations`). Change the addresses in `Lumina/Core/Config.swift`.

## How it maps to the website

| Website | App |
| --- | --- |
| js/config.js, js/plans.js | Core/Config.swift (models, Code models, skills, plans, costs) |
| js/storage.js settings | Core/AppSettings.swift |
| js/chat.js, js/ai.js | Core/ConversationStore.swift, Views/ChatView.swift |
| js/attach.js | Core/AttachmentStore.swift, Views/AttachmentViews.swift |
| js/sync.js | Core/SyncService.swift |
| js/code.js | Core/CodeStore.swift, Views/CodeView.swift, Views/CodeAttachMenu.swift (the + menu, the chat's own) |
| js/images.js | Core/ImagesStore.swift, Views/ImagesView.swift (inside Creations) |
| (app only) | Core/Creations.swift, Views/CreationsView.swift: pages, code and documents read from Lumina's replies, plus Images |
| js/skills*.js, js/connectors.js, js/market.js | Views/LibraryView.swift (Library in the sidebar), Views/CodeToolsViews.swift |
| js/tasks.js | Core/TasksService.swift, Views/TasksView.swift |
| js/account.js | Core/AccountState.swift, Views/AccountSheets.swift, the sidebar's account menu |
| settings.html | Views/SettingsView.swift |
| changelog.html | Views/ChangelogView.swift (loaded from the website; `Resources/changelog.html` offline) |
| login.html | Views/AuthView.swift |

Chats are stored in the website's format, so they sync both ways.
Lumina Code sessions stay on the device, as on the website. Images are
saved to the account (Library > Images) once
`supabase/migrations/20261212010000_lumina_images.sql` has run; until then
they stay on the device.
Lumina Bot is its own app now, in `ios-bot/`.

## Install from a Windows PC (no Mac, free Apple ID)

GitHub's Macs build the app into a file, `Lumina.ipa`, and
[Sideloadly](https://sideloadly.io) signs it with your Apple ID and puts it
on your iPhone. Sideloadly isn't made by Apple and asks for your Apple ID
password, so a spare Apple ID is the safer choice. The iPhone needs iOS 17
or newer.

**Get the file:** on GitHub, open Actions → **iPhone files** → **Run
workflow**. When the run is done, open it and download **Lumina** (and
**LuminaBot**) under Artifacts. You need to be signed in to GitHub. Unzip
the download to get the `.ipa`. Artifacts are kept for 30 days.

**Install it:**

1. Install iTunes and iCloud from Apple's website. If you have the
   Microsoft Store versions, remove those first. Then install Sideloadly
   from sideloadly.io.
2. Plug in the iPhone, unlock it and tap **Trust**.
3. Open Sideloadly, drag in the `.ipa`, enter the Apple ID and press
   **Start**.
4. On the iPhone, open Settings → General → VPN & Device Management and
   trust your Apple ID. If the app asks for Developer Mode, turn it on in
   Settings → Privacy & Security → Developer Mode; the iPhone restarts.

**After that:** a free Apple ID's install stops opening after 7 days. Leave
Sideloadly's automatic refresh on and it renews the app when the PC is on
and the iPhone is on the same Wi-Fi or plugged in. For a newer version,
install the new `.ipa` over the old one with the same Apple ID, and your
chats stay. Deleting the app first deletes what's only on the phone.

**Apple's limits for a free Apple ID:** 3 installed apps per iPhone and 10
App IDs in 7 days. Lumina uses one App ID; Lumina Bot uses two, because its
Dynamic Island and Control Center part counts separately. Push
notifications from the server aren't available, so a reply that finishes
long after you closed the app may only show up when you open it again.

## Install on your own iPhone with a Mac (free Apple ID)

1. Install Xcode 26 or newer from the Mac App Store (the tab bar uses
   iOS 26 Liquid Glass; the app still runs on iOS 17+, with frosted
   glass instead).
2. Open `ios/Lumina.xcodeproj`.
3. Xcode → Settings → Accounts → add your Apple ID.
4. Click the **Lumina** project → target **Lumina** → **Signing & Capabilities**:
   - Team: your Apple ID ("Personal Team")
   - Bundle Identifier: change `com.example.lumina` to something unique,
     e.g. `com.yourname.lumina`
5. Plug in your iPhone, pick it as the run destination, press **Run** (⌘R).
6. First time only, on the iPhone: Settings → General → VPN & Device
   Management → trust your developer certificate. Also turn on
   Settings → Privacy & Security → Developer Mode if asked.

With a free Apple ID the install stops opening after **7 days**. Plug in
and press Run again to renew it. Chats are kept.

## Not the same as the website (yet)

- Notifications while the app is fully closed: the website uses web
  push, which an iPhone app can't receive (that needs Apple push
  notifications set up on the server). The app shows a notification
  when it finds new task results while open or when it comes back.
- Strings that only exist in the app (about 120) are English in every
  language until they are added to the website's packs. Run
  `node tools/i18n/ios.js` after adding translations to fill the
  catalog.
- Keyboard: Enter inserts a new line; send with the button. ↑ history in
  Lumina Code is a button next to the prompt.
- After editing `changelog.html`, copy it to `ios/Lumina/Resources/`
  for the offline copy (the app reads the website's live copy first).

## Server requirement

Account deletion needs `SUPABASE_SERVICE_ROLE_KEY` set in Vercel's
environment variables. Without it, Delete account shows an error.
