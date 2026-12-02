# Lumina for iOS

A native SwiftUI app (iPhone and iPad, iOS 17+), designed to look like the
mobile website: the glass top bar with the chat's name and today's usage,
the blue/purple ambient background, the typed greeting and suggestion
chips, the glass message box, the Chat · Code · Bot · Schedule tab bar and
the sidebar that slides in from the left. The design values live in
`Lumina/Views/Theme.swift`.

It talks to the same backend as the website: `/api/chat`, `/api/usage`,
`/api/account/delete` on https://lumina-ai-sooty-nine.vercel.app, and the
same Supabase project for sign-in. Change the addresses in
`Lumina/Core/Config.swift`.

## Install on your own iPhone (free Apple ID)

1. Install Xcode 16 or newer from the Mac App Store.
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

## What's in it

- Email + password sign-in, sign-up, password reset (Supabase Auth)
- Streaming chat with Comet, Aurora, Eclipse and Flash, thinking effort,
  the Eclipse thought process, and web search
- Photo attachments (sent to the vision model)
- Chat history on the device in the sidebar: grouped by day, search,
  rename and delete (long-press a chat)
- Markdown replies with copyable code blocks, copy, share and regenerate
- Settings (tap your name at the bottom of the sidebar): plan and
  today's usage, language, sign out, delete account
- 17 languages, following the iPhone's language (Settings › Lumina ›
  Language picks another one just for Lumina)

Not in the app yet (website only): Lumina Code, Lumina Bot and Scheduled
(their tabs link to the website), PDFs, plan upgrades, themes. The
sign-in screen still has the older look.

## Server requirement

Account deletion needs `SUPABASE_SERVICE_ROLE_KEY` set in Vercel's
environment variables. Without it, Delete account shows an error.
