# TikBase iOS wrapper

A minimal Capacitor shell that opens the live site (`https://tikbase.io`) in a
WKWebView. It is isolated from the web app: own `package.json` and lockfile,
nothing here is imported by, or changes, the root build.

## How it works

- `capacitor.config.ts` sets `server.url` to `https://tikbase.io`, so the app
  loads the production site; web changes ship without an App Store release.
- `www/` is the bundled fallback. Capacitor requires a `webDir`, and
  `server.errorPath: 'offline.html'` makes the WebView show `www/offline.html`
  when the remote URL fails to load. Its Retry button navigates to
  `https://tikbase.io`. `www/index.html` is a plain loading page.
  Limitation: `errorPath` fires on a failed page load only, not when the
  network drops after the site has loaded (the user sees the site's own error
  states there). It also needs `server.url` set, which it is.
- Dark by default: background `#09090B` (the site's `.dark` `--background`),
  light status bar content, dark splash.
- Bundle ID `io.tikbase.app` must match the App Store Connect listing and
  `DEFAULT_BUNDLE_ID` in `api/_lib/apple-subscription.ts` (the Apple
  notification code validates against it).
- Capacitor 9 generates a Swift Package Manager project (no Podfile, no
  `pod install`). Xcode resolves packages from `node_modules` via
  `ios/App/CapApp-SPM`, so run `npm ci` before opening it.

## Local development

```
cd ios-app
npm ci
npx cap sync ios
npx cap open ios      # macOS with Xcode
```

Regenerate the icon and splash (needs Pillow):
`python3 scripts/gen-assets.py [icon.png]`. The icon is a single 1024px RGB
file (no alpha); the splash is 2732px, referenced for 1x/2x/3x.

`MARKETING_VERSION` (1.0) and `CURRENT_PROJECT_VERSION` (1) are set in the
Xcode project; `DEVELOPMENT_TEAM` is deliberately unset, the workflow passes it.

## TestFlight workflow

`.github/workflows/ios-testflight.yml`, manual only (Actions > iOS TestFlight >
Run workflow). Inputs: `build_number` (default: run number),
`marketing_version` (default 1.0), `upload` (default true; false stops after
archiving).

Secrets: `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (raw .p8 contents or
base64), `ASC_TEAM_ID` (or a repo variable of the same name). The API key
needs App Manager or Admin access. Signing is automatic through the API key
(`-allowProvisioningUpdates`); the app record must exist in App Store Connect
first. The key file is written to the runner temp dir and deleted at the end.

## App Review risks

- **4.2 minimum functionality.** A wrapper around a website is the classic
  rejection. Native features that make it more than a bookmark: push
  notifications, a native share sheet, haptics, native navigation or a
  tab bar, and offline behaviour beyond the error page.
- **4.8 Sign in with Apple.** Required if the app offers any other third-party
  or social login. Check which sign-in methods the site offers.
- **3.1.1 in-app purchase.** Digital subscriptions sold inside the app must use
  Apple IAP. TikBase sells Pro through Stripe web checkout, and the web
  checkout is reachable inside this wrapper. That is likely to be rejected as
  is. The repo already has Apple notification handling
  (`api/_lib/apple-subscription.ts`), which suggests IAP was planned. Options:
  add StoreKit purchases in the app, or hide the Stripe upgrade path when
  running inside the app (and avoid steering users to external payment unless
  a current Apple entitlement allows it). Decide this before submitting.
- Privacy: a privacy policy URL, App Privacy answers, and account deletion
  (5.1.1(v)) if accounts can be created in the app.
