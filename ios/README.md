# Lumina for iOS

The iPhone/iPad app (iOS 17+) shows the Lumina web app full screen, so
it looks and works exactly like the mobile website: Chat, Lumina Code,
Lumina Bot, all 17 languages, themes, settings. Every website update
reaches the app without rebuilding it.

The address it opens is `WebApp.start` in `Lumina/LuminaApp.swift`
(https://lumina-ai-sooty-nine.vercel.app). Sign-in, chats and settings
are kept between launches. Links to other sites open in Safari. To debug
the page, enable Web Inspector on the iPhone and use Safari › Develop on
the Mac.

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

## Server requirement

Account deletion needs `SUPABASE_SERVICE_ROLE_KEY` set in Vercel's
environment variables. Without it, Delete account shows an error.
