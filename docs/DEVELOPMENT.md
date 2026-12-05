# Developing Tape

Building, running and packaging Tape. How the code works is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Requirements

- **Node.js 22.18 or newer** (the build scripts are TypeScript files run directly by Node) and
  **pnpm 10** (`corepack enable`).
- **IB Gateway or TWS** logged in to a paper account, set up as in [the user guide](GUIDE.md#ib-gateway--tws-api-settings).

## Getting started

```bash
pnpm install
pnpm dev        # Vite dev server + Electron, restarts on main / preload changes
```

## Updates

Packaged macOS builds update themselves from this repository's [GitHub Releases](https://github.com/0xnoahzhu/tape/releases)
(`src/main/updater.ts`, with `electron-updater`). Tape checks 30 s after launch and every 4 hours. With
*Settings › About › Automatic updates* on (the default) a new version downloads in the background; with it
off Tape only checks, and a dot on the top bar's Settings button (and on *About*) says a new version is
available, which *About › Download* fetches. A downloaded version installs when Tape quits, or right away with
*Restart to Update*, which asks first (and warns, while connected, that the connection to TWS / IB Gateway
closes until Tape is back). Nothing installs while Tape runs on its own. *Tape › Check for Updates…* checks at
once. Development builds and builds without update info (`pnpm dist:dir`) never check (*About* says so).

Tape connects on launch (Settings › Connection › auto-connect). To try the interface without market data
permissions, run a development build with simulated quotes: `TAPE_DEMO=1 pnpm dev` (ignored by packaged
builds).

## Scripts

| Script | Description |
| --- | --- |
| `pnpm dev` | Development: renderer dev server, watch builds of main and preload, Electron restarts on change |
| `pnpm build` | Production bundles in `out/` (`TAPE_OUT=<dir>` for another folder) |
| `pnpm start` | Runs the built app from `out/` |
| `pnpm typecheck` | TypeScript checks for the main / preload and renderer projects |
| `pnpm test` | Vitest unit tests (`src/**/*.test.ts`) |
| `pnpm icons` | Renders the app icons from `resources/icons/*.svg` (see below) |
| `pnpm dist` | Build and package installers into `release/` |
| `pnpm dist:dir` | Build and package an unpacked app only (e.g. `release/mac-arm64/Tape.app`) |

## Development environment variables

| Variable | Effect |
| --- | --- |
| `TAPE_DEMO=1` | Development builds only: market data (quotes, bars, depth, option chains) comes from a built-in simulator (ignored when packaged) |
| `TAPE_NO_CONNECT=1` | Do not auto-connect on launch |
| `TAPE_CLIENT_ID=<n>` | Override the API client id |
| `TAPE_USER_DATA=<dir>` | Use a separate profile directory |
| `TAPE_NO_UPDATE=1` | Packaged builds: never check for updates |
| `TAPE_VAULT_DIR=<dir>` | Development builds only: the data folder of a profile that has none yet, instead of the first launch's choice (`scripts/capture.ts` sets it; ignored when packaged) |
| `TAPE_OUT=<dir>` | Build into `<dir>` instead of `out` (absolute, or relative to the repository; `main`, `preload` and `renderer` all go there) |
| `TAPE_CAPTURE_DIR`, `TAPE_CAPTURE_STEPS`, `TAPE_CAPTURE_QUIT` | Scripted screenshots, see `src/main/devCapture.ts` |
| `TAPE_FAKE_BIOMETRICS=[touchId:\|windowsHello:]ok\|fail\|cancel\|unavailable` | Development builds only: a fake Touch ID / Windows Hello that never shows a system prompt (ignored when packaged) |
| `TAPE_LIVE_IB=<host:port>` | Enables `src/main/ib/live.test.ts`, which connects to a logged-in **paper** TWS / IB Gateway (set `TAPE_CLIENT_ID` to an unused id); it reads the login's API news providers and AAPL's latest headlines, places a BUY 1 AAPL limit order at 1.00 and cancels it |

`scripts/capture.ts` wraps the capture variables for a built app:
`node scripts/capture.ts --out out --dir /tmp/shots --steps steps.json [--demo] [--connect --client-id <n>]`.

## Packaging

```bash
pnpm icons      # only after changing resources/icons/*.svg
pnpm dist       # macOS arm64 .dmg + Windows x64 NSIS setup .exe (pnpm dist:mac / dist:win for one platform)
```

Configuration is in [`electron-builder.yml`](../electron-builder.yml); output goes to `release/`, and
`scripts/clean-release.ts` leaves only the `.dmg` and the `-setup.exe` there. Local builds never publish. A Linux AppImage can be built
with `electron-builder --linux` after `pnpm build`.

- **Icons.** `resources/icons/icon-dark.svg` and `icon-light.svg` are the source artwork. `pnpm icons`
  renders the macOS dock icons (`icon-<theme>.png`, 1024 px on Apple's icon grid with a drop shadow), the
  dark Finder icon (`icon-dark.icns`, via `iconutil` on macOS), the full-bleed window icons
  (`icon-<theme>-256.png` / `-512.png`) and the bundle icons in `build/` (`icon.png`, `icon.icns` via
  `iconutil` on macOS, `icon.ico`). The PNGs and `icon-dark.icns` ship in the app's `resources/icons`; at
  runtime Tape switches the dock icon (macOS) or window icon (Windows, Linux) when the theme changes. The
  bundle icon shown by installers (and by Finder, unless the dark Finder icon below is set) is the light one.
- **Finder icon (macOS).** While Tape runs from `/Applications` or `~/Applications`, its icon in Finder (and
  its Dock tile while it is not running) follows the theme, like Arc's. For dark, Tape gives its bundle a
  Finder custom icon (`NSWorkspace setIcon:forFile:options:` via `osascript`): an empty `Tape.app/Icon\r`
  file whose resource fork holds `icon-dark.icns`, and the custom-icon flag in the bundle's
  `com.apple.FinderInfo`. Light removes both, so the light bundle icon shows again. Nothing in `Contents/`
  changes: `codesign --verify --deep` passes and Tape launches as before, but while the dark icon is set
  `codesign --verify --deep --strict` reports "resource fork, Finder information, or similar detritus not
  allowed" (Arc's bundle reports the same). Switch to Light first, or run
  `rm "/Applications/Tape.app/Icon"$'\r'; xattr -d com.apple.FinderInfo /Applications/Tape.app`, before a
  strict check. The icon only changes while Tape runs: if macOS switches appearance while Tape is closed,
  the last icon stays until the next launch, and an update (a new bundle) starts light. Tape treats any
  custom icon on its bundle as its own: while dark it sets its dark icon once per launch and at each
  switch to dark, which replaces one set with Get Info and repairs one stripped by `xattr -cr`, and Light
  removes it. It leaves the
  bundle alone when it runs translocated, from the DMG or outside the Applications folders, or cannot
  write it; a failure is logged once and changes nothing else.
- **Electron fuses.** The packaged binary has `runAsNode`, `NODE_OPTIONS` and `--inspect` turned off and only
  loads the `app.asar` it was built with (embedded asar integrity), so it cannot be used as a plain Node
  runtime or started with modified app code. Check with `npx @electron/fuses read --app release/mac-arm64/Tape.app`.
- **Signing.** electron-builder signs with the *Developer ID Application* identity from your keychain (or
  `CSC_LINK` / `CSC_KEY_PASSWORD`), with the hardened runtime; without one the app keeps the ad-hoc signature
  made right after the fuses are flipped (an unsigned build with flipped fuses is killed at launch on Apple
  Silicon). It is notarized only when `APPLE_API_KEY` (path of the `.p8`), `APPLE_API_KEY_ID` and
  `APPLE_API_ISSUER` are set; local builds usually skip it ("skipped macOS notarization"), so Gatekeeper
  rejects them on other Macs. The updater only installs a version signed by the same team.
  macOS only delivers system notifications from signed apps.

## Project structure

```
src/
  shared/      types, IPC contract (TapeApi / TapeEvent), formatting and contract helpers, defaults,
               indicators and live bars (shared by the chart and the alerts)
  main/        Electron main process
    index.ts         services, window, IPC handlers
    store.ts         JSON persistence (storeSchema.ts validates, jsonFile.ts writes atomically)
    db/              tape.db: SQLite (node:sqlite) in a worker thread, in-memory fallback
    ib/              connection, account, orders, API log
      tws/           dependency-free TWS API client: socket, encoder / decoder, send queue, pacing
    market/          contracts, quotes, history, depth, options, alerts engine, news for alerts, demo simulator
    notifications.ts in-app list + OS notifications
    appearance.ts    theme and theme-matched icons
    finderIcon.ts    macOS: the bundle's Finder icon follows the theme
    menu.ts          localized application menu (menuTemplate.ts)
    updater.ts       updates from GitHub Releases (updaterBackend.ts: electron-updater)
    lock/            lock screen: PIN hash and backoff, idle auto-lock, Touch ID / Windows Hello, Forgot-PIN reset
    ipcDispatch.ts   IPC envelope and the methods refused while locked
  preload/     contextBridge: exposes window.tape
  renderer/    React UI
    src/state/       zustand store, IPC bridge
    src/features/    portfolio, watchlist, chart, ticket, options, orders, notifications, alerts, search, settings, lock
    src/ui/          design primitives; src/styles: tokens and global CSS
resources/icons/   icon sources and generated runtime icons
build/             bundle icons for electron-builder
scripts/           dev, build, capture and icon scripts
design/            design files (source of truth for the UI)
```

