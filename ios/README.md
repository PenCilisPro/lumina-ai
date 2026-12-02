# Lumina for iOS

A native SwiftUI app (iPhone and iPad, iOS 17+). It talks to the same
backend as the website: `/api/chat`, `/api/usage`, `/api/account/delete`
on https://lumina-ai-sooty-nine.vercel.app, and the same Supabase project
for sign-in. Change the addresses in `Lumina/Core/Config.swift`.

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
- Chat history on the device: search, rename, delete
- Markdown replies with copyable code blocks, copy and share buttons
- Settings: plan and today's usage, sign out, delete account

- The top bar names the open chat and shows today's usage ("Trip to Japan · 23%")
- 17 languages (Bengali, Chinese (Simplified), English, French, German,
  Hindi, Indonesian, Italian, Japanese, Korean, Polish, Portuguese,
  Russian, Spanish, Thai, Turkish, Vietnamese). The app follows the
  iPhone's language; Settings › Lumina › Language picks another one just
  for Lumina. Strings live in `Lumina/Localizable.xcstrings`.

Not in the app (website only): Lumina Code (and its session history),
Lumina Bot, PDFs, plan upgrades, themes.

## Server requirement

Account deletion needs `SUPABASE_SERVICE_ROLE_KEY` set in Vercel's
environment variables. Without it, Delete account shows an error.
