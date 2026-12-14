# YT Music for Windows

A native Windows desktop app for [YouTube Music](https://music.youtube.com) with a **Liquid Glass** theme,
synced lyrics, system tray controls, Windows media keys and more.

Created by [John Carvalho](https://github.com/johncarvalhonx).

> **Disclaimer:** this is an unofficial, community project. It is not affiliated with, endorsed by or
> sponsored by Google or YouTube. "YouTube" and "YouTube Music" are trademarks of Google LLC. The app only
> opens the official website in its own window and styles it; all playback, login and content come from
> music.youtube.com, and you are subject to YouTube's Terms of Service.

![Home](docs/screenshots/home.png)

<p>
  <img src="docs/screenshots/explore.png" alt="Explore" width="49%">
  <img src="docs/screenshots/player.png" alt="Now playing" width="49%">
</p>

## Features

- **Liquid Glass theme** - frosted-glass sidebar, top bar, hero and pill-shaped player, with ambient light taken
  from the album art, animated playlist highlight and a radio-style scrolling song title. It can be turned
  on and off at any time from the account menu ("Liquid Glass theme").
- **Real Glass (optional)** - a transparent, frameless window backed by Windows acrylic, with macOS-style window
  buttons. The background can be acrylic, dimmed or fully clear.
- **Synced lyrics** - lyrics from [LRCLIB](https://lrclib.net) in the player's *Lyrics* tab, with the current line
  highlighted, automatic scrolling and click-to-seek. It works even when YouTube has no lyrics for the track.
- **System tray** - left click shows/hides the window; the menu has now playing, play/pause, next, previous and
  the options below. Closing the window keeps the music playing (choose *Quit* in the tray menu to exit).
- **Windows media controls** - media keys, the volume flyout and the lock screen show title, artist, cover and
  position (through the Windows SMTC). It is not a global hotkey, so other players keep receiving the keys
  whenever they are the active session.
- **Track-change notifications** - a Windows toast with the cover, title and artist (only while the window is not
  in focus).
- **Taskbar progress** - playback progress on the taskbar icon.
- **Start with Windows** - opens hidden in the tray.
- **Single instance** and **remembered window size and position**.
- **Animated splash intro** when the app starts.

## Install

1. Download `YT-Music-for-Windows_0.1.0_x64-setup.exe` from the
   [latest release](https://github.com/johncarvalhonx/YT-Music-for-Windows/releases/latest).
2. Run it. It installs for the current user (no administrator rights needed), with shortcuts and
   an uninstaller.

The installer is not code-signed, so Windows SmartScreen may show a warning the first time
(*More info* -> *Run anyway*).

Requirements: Windows 10 or 11 (64-bit) with the
[WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/), which is already included in
Windows 11 and in up-to-date Windows 10.

## Sign in and data

You sign in to YouTube Music the normal way, inside the app. Nothing is sent anywhere else.

| What | Where |
|---|---|
| Browser profile (cookies / saved login) | `%LOCALAPPDATA%\app.ytmusic.desktop\EBWebView` |
| App settings (tray options) | `%APPDATA%\app.ytmusic.desktop\settings.json` |

The installed app and the portable `.exe` share the same profile, so the login works for both.

## Build from source

Requirements: [Node.js](https://nodejs.org), [Rust](https://rustup.rs) (MSVC target), Visual Studio Build Tools
with the C++ workload, and the WebView2 runtime.

```powershell
git clone https://github.com/johncarvalhonx/YT-Music-for-Windows.git C:\ytm-target
cd C:\ytm-target
powershell -File build.ps1          # builds and copies the .exe and the installer to .\out
Start-Process out\ytmusic-app.exe
```

Keep the project folder path short (the Windows linker has a 260-character path limit), which is why the
example clones into `C:\ytm-target`.

## How it works

The app is built with [Tauri 2](https://tauri.app). It opens `https://music.youtube.com` in a WebView2 window and
injects a CSS file and two scripts on every page load, so the website keeps doing all the work (login, player,
library) and the theme only changes the look and wires new buttons to the original controls.

| Path | What it does |
|---|---|
| `src-tauri/src/main.rs` | Creates the window, pins the profile folder (login), injects the theme, tray, media controls, toasts, splash |
| `src-tauri/inject/theme.css` | The whole look: glass, layout, animations |
| `src-tauri/inject/theme.js` | Builds the sidebar, top bar and hero, and connects them to YouTube's own controls |
| `src-tauri/inject/lyrics.js` | Synced lyrics (LRCLIB) in the *Lyrics* tab |
| `dist/` | Local splash screen (video) shown while the site loads |
| `src-tauri/capabilities/` | The only native commands the web page is allowed to call |
| `tools/` | Measurement and debugging scripts |
| `build.ps1`, `run-debug.ps1` | Build helper and debug launcher |

The page talks to the app through a small bridge at the top of `theme.js`: it reads `navigator.mediaSession`
and the `<video>` element and calls the `ytm_state` command (at most once per second, only when something
changes). The app answers through `window.__ytmCtl`, which uses the `#movie_player` API.

### Debugging

```powershell
powershell -File run-debug.ps1                      # opens the app with remote debugging on port 9222
node tools\cdp.mjs eval "location.href"             # run JavaScript in the page
node tools\cdp.mjs inject src-tauri\inject          # inject the current theme WITHOUT rebuilding
node tools\cdp.mjs shot screenshot.png              # screenshot of the page
node tools\cdp.mjs profile 6                        # 6-second CPU profile
node tools\cdp.mjs evalfile tools\scrollbench.js    # scroll frame-rate benchmark
node tools\cdp.mjs evalfile tools\navbench.js       # long frames while navigating
```

### Lessons learned

- **Trusted Types:** YouTube blocks `innerHTML`, so the whole theme DOM is built with `createElement`.
- **The script runs before the HTML exists:** the `<html>` class and the `<style>` can disappear during page
  load; `ensureBase()` re-applies them.
- **Never set `z-index`/`position` on `ytmusic-app`:** dialogs live inside it, while YouTube's dark backdrop is on
  `body`, so clicks landed on the backdrop and closed the dialog.
- **Continuous animation is expensive under `backdrop-filter`:** it makes WebView2 repaint every glass panel on
  every frame. So the title marquee runs at 30 fps with pauses, the hero does not loop, and `backdrop-filter`
  is used only on large fixed pieces.
- **Big blurs are cheap only when drawn small:** the hero background is drawn at 1/4 size and scaled up.
- **Play/pause through `<video>` fails right after a track change** (it looks paused while loading). Use
  `#movie_player.getPlayerState()` and `playVideo()/pauseVideo()/seekTo()` instead.
- **`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` replaces the arguments set in `main.rs`**, so `run-debug.ps1` repeats
  the `--disable-features` list.

## Notes

- Some interface strings (the tray menu and the theme's Portuguese labels) are in Portuguese; the theme also
  has English labels and follows the language of YouTube Music.
- Synced lyrics are fetched from [LRCLIB](https://lrclib.net) only while the *Lyrics* tab is open: the title,
  artist, album and duration of the current track are sent to that service.

## License

[MIT](LICENSE) (c) 2026 John Carvalho
