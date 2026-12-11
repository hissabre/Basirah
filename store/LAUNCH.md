# Basirah phone app — launch checklist

Everything below is ready to test now. Publishing is a separate decision; nothing here publishes the app.

## What is built (every push to GitHub rebuilds it)
| File | What it is | Where |
|---|---|---|
| `basirah-phone.apk` | Android test version (install by hand) | https://hissabre.github.io/Basirah/basirah-phone.apk |
| `basirah-quran.aab` | Android App Bundle — the file you upload to Google Play | https://hissabre.github.io/Basirah/basirah-quran.aab |
| iPhone app (simulator) | Built and launched in an iPhone simulator on every push | GitHub › Actions › ios › artifact « ios » |
| `privacy.html` | Privacy policy + credits (store link) | https://hissabre.github.io/Basirah/privacy.html |
| `store/` | Icons, feature graphic, screenshots, listing texts | this folder |

App ID (Android and iPhone): **app.basirah.quran** — permanent once published.
Android: targets API 36 (required by Google Play since 31 Aug 2026), 64-bit, 16 KB pages, Play download ≈ 173 MB
(the 132 MB Khutbah model ships in an install-time asset pack, so the base stays under 200 MB).

## Google Play — your steps
1. **Create the developer account** (play.google.com/console, one-time 25 USD, ID verification).
   - *Personal* account: before going public you must run a **closed test with at least 12 testers for 14 days in a row**.
   - *Organization* account (needs a D-U-N-S number for a registered business): no 12-tester rule.
2. **Add the upload key to GitHub** (2 minutes, once): open the file *Basirah upload key - GitHub secrets.txt* I sent you,
   then GitHub › hissabre/Basirah › Settings › Secrets and variables › Actions › New repository secret — create the two
   secrets exactly as written. From the next build, the `.aab` is signed with this key. Keep the `.jks` file and the
   text file in a safe place (password manager / private drive). If lost, Google Play can reset the upload key.
3. **Create the app** in Play Console: name and texts from `store/listing.md`, icon `store/play-icon-512.png`, feature
   graphic `store/play-feature-graphic-1024x500.png`, phone screenshots `store/screenshots/*.png`.
4. **App content** answers (Play Console › Policy › App content):
   - Privacy policy: `https://hissabre.github.io/Basirah/privacy.html`
   - Ads: **No**. App access: **all functions available without login**.
   - Target audience: **13+** (not designed for children). Content rating: questionnaire, reference app, no violence etc.
   - Data safety — see the section below.
5. **Closed test**: Testing › Closed testing › upload `basirah-quran.aab`, add 12+ testers by e-mail, share the opt-in link,
   keep them opted in 14 days, then *Apply for production*.

### Data safety answers (Google Play)
- Data collected: **Yes, only one type** — *App activity › Other user-generated content*: in Khutbah mode without the
  offline translator, the **recognised Arabic text** is sent to the MyMemory translation service to be translated.
  Not shared for advertising · processed ephemerally (not stored) · required only for that feature · encrypted in transit.
- Audio / microphone: **not collected** (processed on the device only).
- No location, contacts, identifiers, analytics, crash data sent automatically (reports are shared only by the user).
- Data can't be deleted on request because none is stored.

## Apple App Store — your steps
1. **Apple Developer Program** (developer.apple.com, 99 USD/year). Needed for TestFlight and the App Store.
2. In App Store Connect create the app with bundle ID **app.basirah.quran**.
3. Send me (or add as GitHub secrets) an **App Store Connect API key** (Issuer ID, Key ID, .p8 file): I then add signing
   and TestFlight upload to the `ios` workflow — no Mac needed on your side.
4. Privacy label: *Data used: User Content (other) — App Functionality, not linked to you, no tracking* (same Khutbah text
   as above). Microphone purpose text is already in the app.

## Before a commercial launch (not done — your decision)
- **Quran text licence**: the Hafs text comes from Tanzil, whose terms are non-commercial unless permitted; credits are
  shown in the app, but written permission (or another licensed source) is still needed. Same for the 6 translations.
  See `docs/05-LICENCES.md`.
- **English interface**: welcome screens, About and privacy are in English, but the main screens are French only.
- **Contact e-mail**: the policy currently points to the GitHub issues page; stores require an e-mail address.
- **Real-device testing**: Android phone (any recent), iPhone (via TestFlight once the Apple account exists).
