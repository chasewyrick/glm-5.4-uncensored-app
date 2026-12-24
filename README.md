# GLM-5.4 Uncensored — Windows + iOS apps

A bring-your-own-key chat client for **GLM-5.4 Uncensored** (754B MoE loop transformer, MXFP8, 131K API context) served by the [OpenUncensored API](https://openuncensored.com). One shared, dependency-free web UI powers both a native Windows desktop app and a native iOS app.

The 754B model (~780 GB of weights) runs on OpenUncensored's GPUs, so no local GPU, model download or server is needed. You can either use the built-in **Free mode** or bring your own OpenUncensored API key from [openuncensored.com/credits](https://openuncensored.com/credits). Keys are stored only on your device; OpenUncensored requests go directly to `api.openuncensored.com`.

### Free mode (built-in, no key needed)

The release builds include a free mode that uses open-source models through OpenRouter with a key baked in at build time (via the `OPENROUTER_API_KEY` CI secret, never committed): primary `nvidia/nemotron-3.5-super-vl:free`, automatic fallback `scaledown/toolcall:free`. It is on by default when the built-in key is present; switch to **OpenUncensored (BYOK)** in Settings to chat with GLM-5.4 Uncensored instead. Free models are rate-limited and are not GLM-5.4 Uncensored. The public repo's `web/config.js` ships with an empty key so local builds are BYOK-only unless you fill it in yourself.

> Free mode sends chat requests to `openrouter.ai`. Because the key is embedded in the app, anyone with the app can extract it — use a low-quota key dedicated to this app.

<p align="center">
  <img src="docs/desktop_welcome.png" alt="Desktop welcome screen" width="780">
</p>

<p align="center">
  <img src="docs/mobile_chat.png" alt="iPhone chat screen" width="260">
  &nbsp;&nbsp;
  <img src="docs/mobile_settings.png" alt="iPhone settings drawer" width="260">
</p>

## What's included

```
web/                     Shared app UI (HTML/CSS/JS, bundled marked + DOMPurify, no build step)
windows/                 Windows desktop host (Python + pywebview/WebView2 + PyInstaller)
ios/                     iOS app (UIKit + WKWebView, XcodeGen project)
.github/workflows/
  build-ios-ipa.yml      Builds GLM54Chat-unsigned.ipa on a macOS runner
  ios-testflight.yml     Signs, uploads to App Store Connect / TestFlight, waits for processing
scripts/make_icon.py     Generates the app icon for all targets
qa/                      Headless Edge/Playwright UI tests against a local SSE mock
```

## Features

- Live streaming chat with `glm-5.4-uncensored` over the OpenAI-compatible OpenUncensored API (`stream: true`, SSE).
- Collapsible **reasoning** panel with per-request **reasoning effort** (`low` / `high` / `max`) via `chat_template_kwargs`.
- Markdown rendering (code blocks, tables, lists, links) with DOMPurify sanitisation.
- Optional system prompt, temperature, top-p and max new tokens.
- Per-message stats: provider, input/output tokens, latency, tokens/sec and actual request cost (from `usage.cost`).
- Multi-turn history (reasoning is never sent back), copy, regenerate, stop generation, and a new-chat button.
- API key, settings and chat history are stored locally (localStorage in the app's private container / `%APPDATA%\GLM54Chat\webview`) and persist across launches.
- Six example prompts on the welcome screen; external links open in the system browser.
- Native iOS keyboard handling, dark launch screen, home-screen icon and light status bar.
- Windows app is a single self-contained `.exe` with a dark title bar, window-size persistence and WebView2 storage.

## Get the builds

### Windows

Download [`GLM-5.4-Uncensored.exe`](https://github.com/chasewyrick/glm-5.4-uncensored-app/releases/download/v1.0.0/GLM-5.4-Uncensored.exe) from the [v1.0.0 release](../../releases/tag/v1.0.0), or build it yourself:

```powershell
pip install -r windows\requirements.txt
powershell -ExecutionPolicy Bypass -File windows\build.ps1
# -> windows\dist\GLM-5.4-Uncensored.exe
```

It requires the Microsoft Edge WebView2 Runtime, which is preinstalled on Windows 11 and current Windows 10. If it is missing, the app shows a link to install it.

### iOS — sideload the unsigned IPA

The **Build unsigned iOS IPA** workflow produces `GLM54Chat-unsigned.ipa` (arm64, iOS 15+, unsigned). The current build is attached to the [v1.0.0 release](https://github.com/chasewyrick/glm-5.4-uncensored-app/releases/download/v1.0.0/GLM54Chat-unsigned.ipa) (the same build is attached to the [v1.0.0 release](https://github.com/chasewyrick/glm-5.4-uncensored-app/releases/download/v1.0.0/GLM54Chat-unsigned.ipa)). Install with any sideloading tool:

- **Sideloadly** (Windows/macOS): drag the IPA in, enter your Apple ID, Start. Free Apple IDs sign for 7 days; a paid Apple Developer account signs for 1 year.
- **AltStore / SideStore**, **TrollStore** (on supported iOS versions), **ESign**, **Scarlet**, etc.

On first launch, paste your OpenUncensored API key on the welcome screen and tap **Save key**.

### iOS — TestFlight

The **Upload GLM-5.4 Chat to TestFlight** workflow builds a signed App Store IPA, uploads it with `xcrun altool`, waits for Apple to process the build and assigns it to any internal testing groups.

One-time setup:

1. In [App Store Connect](https://appstoreconnect.apple.com) → **Apps** → **+** → **New App**, create an iOS app with bundle ID **`com.chasewyrick.glm54chat`** (e.g. name `GLM-5.4 Uncensored Chat`, any unique SKU). Apple does not allow creating app records through the API, so this step is manual; the workflow registers the bundle ID automatically if needed.
2. Add repository secrets under **Settings → Secrets and variables → Actions**:
   - `APPLE_TEAM_ID` — 10-character Team ID
   - `APPLE_KEY_ID` — App Store Connect API key ID (Team key, Admin role)
   - `APPLE_ISSUER_ID` — Issuer ID
   - `APPLE_API_KEY_P8` — full contents of `AuthKey_<KEY_ID>.p8`
   (`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_PRIVATE_KEY` names are also accepted.)
3. Run **Actions → Upload GLM-5.4 Chat to TestFlight → Run workflow** (or push a tag `ios-tf-*`).

Build numbers default to the current UTC epoch, so every upload is unique. After processing (`PROCESSING → VALID`, usually 5–30 min) the build appears in **App Store Connect → your app → TestFlight**. Add yourself to **Internal Testing**, then install from the TestFlight app. `ITSAppUsesNonExemptEncryption` is set to `NO`, so export compliance is answered automatically.

To run the same workflow from a repo that already has the Apple secrets configured, put the workflow on a branch and have it check out this repository, or copy the four secrets into this repo.

## How it works

- **API**: `POST https://api.openuncensored.com/v1/chat/completions` with `Authorization: Bearer <key>` and body `{ model: "glm-5.4-uncensored", messages, stream: true, temperature: 1.0, top_p: 0.95, max_tokens: 8192, routing: { allow_fallbacks: false }, chat_template_kwargs: { reasoning_effort: "low" } }`.
- **Streaming**: SSE `chat.completion.chunk` events are parsed in `web/app.js`; `reasoning_content` / `reasoning` deltas fill the reasoning panel and `content` deltas fill the answer. Usage and cost come from the final chunk.
- **History**: the last 24 non-error messages are sent, trimmed to ~90K characters, with consecutive same-role messages merged. Reasoning text and failed requests are never sent back.
- **Errors**: 401 (bad key), 402 (out of credit), 429 (rate limit), 5xx and network failures are shown inline with guidance; user aborts are not treated as errors.
- **Windows host** (`windows/app.py`): pywebview WebView2 window loading the bundled `web/` folder; `NativeApi.open_external` sends links to the default browser; storage lives in `%APPDATA%\GLM54Chat\webview`.
- **iOS host** (`ios/Sources/AppDelegate.swift`): `WKWebView` loading `www/index.html` from the app bundle; keyboard height is tracked to resize the web view; external links open in Safari; content is stored in the default `WKWebsiteDataStore`.

> The apps put your key in the WebView's local storage on your device. They do not ship with an embedded key, do not proxy traffic through any server of ours, and add no filtering of their own — use is subject to the [OpenUncensored terms and content policy](https://openuncensored.com/terms).

## Build the iOS app locally

Requires macOS with Xcode 15+ and [XcodeGen](https://github.com/yonaskolb/XcodeGen):

```bash
brew install xcodegen
cd ios
xcodegen generate
open GLM54Chat.xcodeproj
```

The target's **Bundle web UI** build phase copies `../web` into `GLM54Chat.app/www` on every build, so changes to the shared UI are picked up without extra steps. For device builds set your development team and a matching bundle ID (or override `PRODUCT_BUNDLE_IDENTIFIER`).

## Tests

```powershell
pip install playwright
python qa\test_ui.py
```

Uses the locally installed Microsoft Edge in headless mode plus a local SSE mock server (`qa/mock_api.py`). It covers desktop and iPhone-sized viewports: welcome/key gate, request payload, streaming and reasoning collapse, markdown + XSS sanitisation, multi-turn context, regenerate, settings persistence, reload persistence, 401 handling, new chat, copy, stop/abort, and horizontal-overflow checks.

## Model

[OpenUncensored/GLM-5.4-Uncensored](https://huggingface.co/OpenUncensored/GLM-5.4-Uncensored) — zai-org/GLM-5.4 with refusals removed by directional ablation: 29 tensors edited in 22 of 282 weight files, otherwise byte-identical to the original MXFP8 release. Reported results: 77/96 full answers on held-out harmful prompts at low effort vs 1/96 for stock GLM-5.4, with 0.07 KL divergence on ordinary prompts and MMLU 91.7%.
