# Campus OS for iPhone, iPad and Mac

The app is a [Capacitor](https://capacitorjs.com) shell around the live site
(`server.url` in `../capacitor.config.json`), plus native features the site
uses when it runs inside the app:

| Feature | Native code | Website side |
| --- | --- | --- |
| Share a recording from Voice Memos or Files into Campus OS | `App/ShareExtension/ShareViewController.swift` (share extension), `App/App/SharedInbox.swift` (inbox both targets share through the App Group) | `src/components/lectures/NativeInbox.tsx` on /record, `src/components/NativeAppBridge.tsx` (banner, opens /record after a share) |
| Recording that keeps going with the screen locked, and is never lost (see below) | `App/App/NativeRecorderPlugin.swift` (AVAudioRecorder, `UIBackgroundModes: audio`) | `src/components/lectures/LectureRecorder.tsx` |
| Connect Gmail (Google blocks sign-in inside web views) | `App/App/AuthSessionPlugin.swift` (ASWebAuthenticationSession) | `src/components/email/ConnectGmailButton.tsx`, `src/lib/native-oauth.ts` |
| Due-date reminders | `@capacitor/local-notifications` | `src/components/dashboard/NativeReminders.tsx`, `src/lib/reminders.ts` |
| Apple's age range, and its question to a parent about a big change (iPhone and iPad, iOS 26.2 or later) | `App/App/AgeRangePlugin.swift` (DeclaredAgeRange, PermissionKit) | Not built yet: nothing on the website calls it |

The plugins in `App/App` are registered in `CampusBridgeViewController.swift`.
The website reaches them through `src/lib/native-app.ts` and does nothing
native when it runs in a browser. The app adds `CampusOSApp/1` to its user
agent, so server code can tell it apart (the dashboard uses that for
reminders).

## Recordings are never thrown away

A student once lost a whole lecture when another app's audio interrupted
it and iOS later closed Campus OS. Since 1.2 (build 4) the recorder:

- **Mixes with other audio** (`.playAndRecord` with `.mixWithOthers`), so an
  ad or a video in another app doesn't interrupt it. A call or Siri still
  does.
- **Records in two-minute pieces** in the App Group's `Recording/` folder,
  and saves which pieces belong to it (`session.json`) as it goes. Anything
  that interrupts it closes the current piece properly (a closed piece is
  always playable).
- **Comes back after Campus OS is closed mid-recording:** on launch the
  recording is restored paused with every playable piece (at most the last
  two minutes are lost on a crash), the Record page says so, and the
  student resumes or saves it. A bar on every page leads back.
- **Joins the pieces on Stop** into one file in the inbox. If that fails,
  nothing is deleted and Stop can be tried again. With no class chosen, it
  lands in "Waiting to be added".
- **Is only deleted by the student,** with a confirmation (Discard recording,
  or Delete in "Waiting to be added").
- With notifications allowed, an interruption in the background posts
  "Recording paused".

Test it in the Simulator with `pieceSeconds` turned down and the app
pointed at a local server (below): record, `xcrun simctl terminate` the app
mid-recording, launch it again, and the recording should come back paused.

## Build and run

Needs Xcode 26 or later with the iOS platform installed (Xcode → Settings →
Components), and `npm install` in the repo root. Swift packages resolve on
the first build; there's no CocoaPods.

```bash
npx cap sync ios
```

Run that after changing `capacitor.config.json` or adding a Capacitor
plugin. Then open `ios/App/App.xcodeproj`, pick a simulator, and Run. In the
Simulator, try the share extension from the Files app with an `.m4a` file
(Voice Memos isn't in the Simulator).

To test against a local server instead of the live site, temporarily set
`server.url` to `http://localhost:3000` in `capacitor.config.json`, add
`NSAppTransportSecurity` → `NSAllowsLocalNetworking = YES` to
`App/App/Info.plist`, and run `npx cap sync ios`. Undo both before releasing.

## Age range (not compiled or tried yet)

`AgeRangePlugin.swift` was written from Apple's documentation (read Dec 30,
2026) without a Mac, so before merging or releasing it:

1. Build it with an Xcode that has the iOS 26.4 SDK or later. Older ones
   don't know `requiredRegulatoryFeatures`. Build the Mac app too; the
   plugin answers `supported: false` there.
2. In Xcode, check the **App** target → Signing & Capabilities lists **Declared
   Age Range**. Automatic signing should add it to the app's ID.
3. Open the app on the oldest simulator you have (it supports iOS 15), which
   doesn't have these Apple frameworks, and check that it still starts.
4. On an iPhone with a Sandbox Apple Account, try each of Apple's
   [test cases](https://developer.apple.com/documentation/declaredagerange/testing-age-assurance-in-sandbox).
   From Safari's Web Inspector, `Capacitor.Plugins.AgeRange.requirements()`
   shows no sheet; `requestRange()` and `askParent({ description: "…" })` can.

## Signing and release (needs the Apple Developer Program)

1. Both targets (**App** and **ShareExtension**) are signed with Reece's
   team (`DEVELOPMENT_TEAM = 96XYBAQGPL`) using automatic signing, which
   registers these IDs on the first signed build (`com.campusos.app` was
   already taken by another developer):
   - App: `com.reecebroderick.campusos`
   - Share extension: `com.reecebroderick.campusos.share`
   - App Group (both): `group.com.reecebroderick.campusos` (the `CAMPUS_APP_GROUP`
     build setting; change it there and in nothing else)

   The bundle IDs can be changed until the app is first uploaded; after
   that they're permanent. Automatic signing also needs at least one
   registered device: connect an iPhone once and build with
   `-allowProvisioningDeviceRegistration` (or run it from Xcode).
2. Bump `MARKETING_VERSION` (1.0, 1.1…) and `CURRENT_PROJECT_VERSION` (1, 2…)
   on **both** targets; they must match.
3. Product → Archive, then Distribute App → App Store Connect. The build
   shows up in TestFlight after processing.

Website changes reach the app immediately without a new build. A new build is
only needed for native changes (anything under `ios/` or a new Capacitor
plugin).

## The Mac app (Mac Catalyst)

The same app also builds as a native Mac app with Mac Catalyst. It's the
same target, bundle ID and App Store record, so subscriptions are shared
(universal purchase). It runs on Apple silicon and Intel Macs with macOS 12
or later, and shows up with regular Mac apps in the Mac App Store, not under
"iPhone & iPad Apps".

- **Capacitor had to be rebuilt for it.** Capacitor ships its iOS frameworks
  as binaries (`capacitor-swift-pm`), with iPhone and Simulator slices only.
  `ios/vendor/capacitor-swift-pm` is the same package, with a Mac Catalyst
  slice added. `ios/scripts/build-capacitor-catalyst.py` builds that slice
  from the source in `node_modules/@capacitor/ios`, and downloads Capacitor's
  own release binaries for the rest, checking them against the release's
  checksums. The iPhone and Simulator slices are Capacitor's, byte for byte,
  so the iPhone app is built exactly as before.
- **It's signed with our certificate, not Ionic's.** Apple lists Capacitor
  and Cordova as commonly used SDKs, and the App Store refuses a build whose
  copy is unsigned ("ITMS-91065: Missing signature"), which is what happened
  to Mac build 1.2 (5). Adding the Mac slice drops Ionic's signature, so the
  script signs both xcframeworks with the Apple Development certificate in
  the keychain (`--sign-only` re-signs without rebuilding). The archive's
  `Signatures` folder shows whether Xcode saw them as signed.
- **How the app uses it.** The Xcode project references it as a local
  package, and Xcode then uses it in place of the GitHub one everywhere: in
  `CapApp-SPM` and in the Capacitor plugins. Xcode logs a "Conflicting
  identity for capacitor-swift-pm" warning about that. It's expected, but a
  future Xcode may make it an error. If it does, point `CapApp-SPM` and the
  plugins at the local package instead.
- **Upgrading `@capacitor/ios`.** Run
  `python3 ios/scripts/build-capacitor-catalyst.py` again after
  `npm install` and `npx cap sync ios`, so the vendored version matches.
- **Mac-only settings** (only for `sdk=macosx`, so iOS is untouched):
  - "Optimize Interface for Mac" (`TARGETED_DEVICE_FAMILY` includes 6), so
    the web view renders at full desktop size.
  - The product name "Campus OS" (on iPhone it's still `App`, with the
    display name "Campus OS").
  - Entitlements: `App/App-Mac.entitlements` and
    `ShareExtension/ShareExtension-Mac.entitlements`. That's the App Sandbox
    (required by the Mac App Store), the network, the microphone, files the
    student picks, and the same App Group as on iPhone.
  - A minimum window size, in `SceneDelegate.swift`.
- **Running it:** in Xcode, pick **My Mac (Mac Catalyst)** and Run, or
  `xcodebuild -project ios/App/App.xcodeproj -scheme App -destination
  'platform=macOS,variant=Mac Catalyst' -allowProvisioningUpdates build`.
- **Releasing it:**
  1. Product → Archive with **Any Mac (Mac Catalyst)** selected.
  2. Distribute App → App Store Connect. The build goes to the app's macOS
     platform.
  3. The first time, add the macOS platform to the app in App Store
     Connect, with Mac screenshots (2560×1600 or another 16:10 size) and the
     same description.

  Once a Mac version is live, it replaces the iPad app on Apple silicon
  Macs.
- **Checked on a Mac** (an M2, macOS 26):
  - It launches and loads the site, and the bridge and all six plugins
    answer.
  - App Store products load.
  - The App Group inbox works in the sandbox.
  - A signed-in student's pages render at desktop size.
  - An App Store export signs (Apple Distribution plus Mac Installer
    Distribution).
- **Not yet tried on a Mac:**
  - An actual recording (it needs the student to allow the microphone).
  - The Voice Memos share extension (macOS only registers it once the app
    is installed from the App Store).
  - The Gmail sign-in sheet.
  - A real purchase.

## Subscriptions (in-app purchase)

Apple requires its own in-app purchase for subscriptions bought inside the
app, so the app sells them through StoreKit (`NativeStorePlugin.swift`) and
the website sells the same plans through Stripe. One account works on both.

1. App Store Connect → Business: the Paid Apps agreement, with banking and
   tax info. Nothing can be sold (or tested in the sandbox) until it's active.
2. The app → Subscriptions: one subscription group with two auto-renewable
   subscriptions, product IDs `com.reecebroderick.campusos.monthly` (1 month)
   and `com.reecebroderick.campusos.yearly` (1 year), matching
   `APPLE_PRODUCT_IDS` in `src/lib/billing.ts`. The free trial is Campus OS's
   own (it starts at sign-up), so don't add an introductory offer.
3. The app → App Information → App Store Server Notifications: Version 2,
   with `https://<site>/api/apple/notifications` as both the Production and
   Sandbox URL. Renewals, refunds and cancellations arrive there.
4. Test from TestFlight: purchases there use Apple's sandbox and are free.

Every purchase carries the account's `appAccountToken`, and the server
only unlocks an account after checking Apple's signature on the
transaction (`src/lib/apple-iap.ts`). Free-access codes are redeemed on the
website only: Apple doesn't allow unlocking features with codes in the app.

**Offer codes** (App Store Connect → Subscriptions → a plan → Offer Codes)
are Apple's own codes, so the app may take them. From build 1.1 (3), the
Subscribe screen has **Redeem a code**, which opens Apple's sheet
(`NativeStore.redeemCode`); the button only shows in builds that have that
method (`hasNativeMethod`), so older builds don't get a broken button. A
code has no `appAccountToken`, so it belongs to whoever is signed in:
`redeemCode` returns the current subscriptions for the site to record, and
a code redeemed in the App Store itself arrives through `Transaction.updates`
(held until the page is listening) or Restore purchases.

## App Store review notes

- **Demo account.** Reviewers can't sync a school's LMS, so give them a
  working login with classes already in it in App Review Information. Put
  its email in `DEMO_ACCOUNT_EMAILS` in Vercel, sign up with it on the
  website, and click **Add sample classes** on the dashboard (Account →
  Reset sample classes brings the dates up to date and restarts the trial
  before a resubmission).
  Leave it on its free trial, so the reviewer can tap **See plans** and test
  the subscriptions in the sandbox.
- **AI permission (guideline 5.1.2(i)).** The app asks before sending
  anything to Anthropic or AssemblyAI (`src/lib/ai-consent.ts`), and it can
  be turned off under Account → AI features.
- **Account deletion (5.1.1(v)).** Account → Delete account.
- **Support URL.** `/support` on the live site. It shows `CONTACT_EMAIL`, so
  set that in Vercel first: Apple wants the Support URL to show a way to
  reach you. The app sells auto-renewing subscriptions, so the App Store
  description also links the terms (`/terms`) and the privacy policy
  (`/privacy`) (3.1.2).
- **More than a website (4.2).** Point reviewers to the Voice Memos share,
  background recording and reminders.
- **Mac.** The Mac app is its own version under the app's macOS platform
  (see "The Mac app" above). Until it's released, the iPad app is offered on
  Apple silicon Macs, labeled "Not verified for macOS".
