# Moonlight Web Client

Add-ons for [moonlight-web-stream](https://github.com/MrCreativ3001/moonlight-web-stream), which lets you stream games from an [Apollo](https://github.com/ClassicOldSong/Apollo) or [Sunshine](https://github.com/LizardByte/Sunshine) host in a web browser. The extras focus on playing from an iPad or phone and on running the server on a Windows PC without fuss.

This project isn't affiliated with moonlight-web-stream, Moonlight, Apollo or Sunshine. It doesn't include their files: the installer copies the extras into your own moonlight-web-stream folder and applies a few small fixes to it.

## What you get

**Stream page**
- **Side menu.** A slim tab on the left edge (drag it up or down) opens a drawer with:
  - input mode, scrolling options and controller options
  - a display switcher and a text size (Windows display scale) control
  - mouse lock, keyboard, fullscreen and the stats overlay
  - the app's own settings
  - Exit, which asks you to tap twice so you don't leave by accident

  The menu never covers the game's buttons.
- **On-screen controller** for touch screens, laid out like Xbox Cloud Gaming:
  - two sticks, which you can tap to press in (L3/R3), or double-tap and hold to keep pressed while you move
  - D-pad, A/B/X/Y, bumpers, triggers, View/Menu/Xbox and LS/RS buttons
  - adjustable visibility and size

  Every stream starts in mouse and keyboard mode, and you switch to Controller in the menu. Touches outside the controller still work as the mouse.
- **Touch input:** Tap to click or Trackpad mode, two-finger tap to right-click, two-finger swipe to scroll, three-finger tap for the keyboard.
- **Scrolling** that works on iPad trackpads and touchscreens:
  - scrolling is scaled to what you see on screen
  - each swipe locks to one direction
  - updates are sent once per frame
  - touch swipes keep gliding after you lift your fingers
  - Speed, Smooth/Steps and Reverse options
- **Web Socket video on iPad and Mac Safari.** With Data Transport set to Web Socket, Safari showed no video and a "null" error. It now decodes on the page and draws to a canvas (see `safari-websocket-video` below).
- **Text size.** Menu → Display → Text size sets Windows' display scale (100–200%) for the display you're streaming. **Match all displays** then sets every other display to the percentage that makes text look the same size, using each display's resolution, so the taskbar and windows don't change size when you switch displays. For example, 1440p screens at 200% match a 1080p screen at 150%. Needs the tray app on the host and `x` and `h` for every display in `config.js`.
- **Debug log.** Menu → Debug log shows the app's log, every error with where it came from, and which video features and codecs the browser supports, with a Copy button. Useful on devices without developer tools. You can also add `?debuglog` to the stream page's address to open it automatically.
- **Network status.** A connection line in the menu, and a dismissible alert when the network is causing lag.
- **Cleaner notifications.** Harmless browser errors (pointer lock or fullscreen refused, and similar) are hidden. Repeats are grouped, at most three show at once, and you tap one to dismiss it.
- **One stream per browser.** Opening the stream in a new tab ends it in the older tab. A leftover session can otherwise take controller slot 1, and games then ignore your controller.
- **Dark theme** for every page.

**Fixes to moonlight-web-stream** (`patches/stream-js.json`):

| Fix | What it solves |
| --- | --- |
| `controller-button-order` | A/B and X/Y arrived swapped on the host. |
| `rumble-null-guard` | Rumble could throw `Object.assign requires that input parameter not be null` errors. |
| `controller-state-resend` | Controller updates use a channel that drops lost packets, and were only sent on change. A lost "released" packet left a stick or button stuck. The latest state is now resent for 1.5 s after each change, then once a second. |
| `wheel-hook`, `touch-scroll-hook` | Mouse-wheel and touch scrolling go through the extras' scroll handling. |
| `wheel-skip-zero-axis` | Every scroll also sent a scroll of 0 on the other axis. |
| `fast-websocket-fallback` | With Data Transport on Auto, a blocked WebRTC connection took 15 s to give up before falling back to Web Socket. It now gives up after 4 s. WebRTC normally connects in a second or two where it works. |
| `safari-websocket-video` | With the Web Socket transport, Safari picked a pipeline that decodes in a worker and hands the video track back to the page, which Safari doesn't allow (`DataCloneError`). There was no video, only a "null" error. That pipeline is now skipped where the handoff isn't supported, so video is decoded on the page and drawn to a canvas. |

**Tray app** (Windows):
- Runs `web-server.exe` hidden, so there's no console window to close by mistake.
- Restarts the server if it stops.
- Starts when you sign in.
- Menu: open the site, copy links, start, stop or restart the server, show the log, and toggle Start with Windows.
- **Display scale.** A Display scale submenu shows each display's Windows scale and lets you change it. The tray app also receives the stream menu's Text size buttons as Ctrl+Alt+Shift shortcuts: 1–0, Q–P and A–G (five per display, displays numbered left to right) and M (Make all displays match). Other programs can't use those shortcuts while the tray app is running.

## Requirements

- A Windows 10 or 11 PC running Apollo or Sunshine.
- moonlight-web-stream for Windows (`moonlight-web-x86_64-pc-windows-gnu.zip`), set up and working: you can log in and stream. The fixes were tested with **v3.0.2**. With other versions, any fix whose code isn't found is skipped with a warning, and everything else still works.
- .NET Framework 4.x for the tray app. It's built into Windows; nothing to download.

## Install

1. Download this repository (Code → Download ZIP) and extract it, or clone it.
2. Open PowerShell in the repository folder and run the installer, pointing it at the folder that contains `web-server.exe`:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1 -MoonlightDir "C:\path\to\moonlight-web"
   ```

   Useful options:
   - `-PublicUrl "https://stream.example.com"` adds your public address to the tray menu.
   - `-NoStartup` builds the tray app but doesn't start it when you sign in.
   - `-NoTray` skips the tray app.
   - `-AddFirewallRule` lets devices on your local network and Tailscale reach the server. Run PowerShell as administrator for this one.
3. If moonlight-web-stream is running in a console window, close it. The tray app starts the server itself, and is already running after the installer finishes.
4. Reload the page on your devices.

The installer can be run again at any time. It always starts from the original files, which it backs up to `static\.extras-backup`.

## Configure

**Displays:** `static\custom\config.js`. List your host's displays so the menu can switch between them. It sends Ctrl+Alt+Shift+F*n*; in Apollo and Sunshine, F1 is the first display in their list.

```js
window.MLX_CONFIG = {
  monitors: [
    { name: "Left",  key: "F2", x: -1920, w: 1920, h: 1080 },
    { name: "Main",  key: "F1", x: 0,     w: 2560, h: 1440 },
  ],
};
```

- `x` is optional and sorts the buttons left to right.
- `w` and `h` are optional and show as a label.
- For Text size, list **every** display with its real `x` and `h`. The tray app numbers displays by their left edge, so the order here has to match Windows. Without them, the Text size control is hidden.
- Use `monitors: []` to hide the Display section.
- The installer never overwrites this file.

**Tray app:** `tray-config.json`, next to `web-server.exe`. See `tray/tray-config.example.json` for the full file.

| Key | Meaning |
| --- | --- |
| `serverExe` | Path to `web-server.exe`, relative to the tray app or absolute. |
| `serverArgs` | Extra arguments for the server, for example `-c ./server/other-config.json`. |
| `port` | The server's HTTPS port, used for the "Open" and "Copy" links. |
| `publicUrl` | Optional public address. When set, left-clicking the tray icon opens it. |
| `logDir`, `maxLogMB` | Where the server's output goes (`server.log`, plus `server.prev.log`), and when to start a new file. |

Restart the tray app after editing it.

**Per device:** scroll speed and style, controller visibility and size, touch style and the menu tab position are all set in the stream menu. They're saved in each browser.

## Remote access

- **[Tailscale](https://tailscale.com) (recommended).** Open `https://<your PC's Tailscale IP>:8443` on the other device. Video can go directly between the devices, which gives the lowest latency, and nothing is exposed to the internet.
- **Cloudflare Tunnel.** Point a public hostname at `https://<LAN or Tailscale IP>:8443`, and turn on **No TLS Verify** under the route's TLS settings, because moonlight-web-stream uses a self-signed certificate.
  - The direct video connection (WebRTC) often can't get through, for example on school or work networks that block UDP, or when the PC uses a VPN exit node. The app then falls back to Web Socket, which runs over the same HTTPS connection as the page, but only after WebRTC times out (about 4 s with the `fast-websocket-fallback` patch). To skip that wait, set **Data Transport** to **Web Socket** in the app's settings on that device. Web Socket uses TCP, so it adds some delay and stutters more on a bad network: lower the resolution and bitrate if needed.
  - Cloudflare's terms limit serving video through its network on non-Enterprise plans. Check that your use is allowed.
  - The page will be on the public internet. Use a strong, unique password, and consider putting a login gate such as Cloudflare Access in front of it.
  - If the PC sends its traffic through a VPN exit node, the tunnel may fail to connect: it needs outbound port 7844. In that case, run `cloudflared` on another machine that can reach the PC.

## Updating moonlight-web-stream

Replace its files as usual, then run `install.ps1` again. The installer notices the new versions, backs them up, and patches them again.

## Uninstall

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1 -MoonlightDir "C:\path\to\moonlight-web"
```

This restores the original web files, removes the extras and the tray app, and removes the tray app from startup. Add `-KeepConfig` to keep `config.js` and `tray-config.json`.

## Troubleshooting

- **The controller does nothing in games.** An older stream session is probably still open and holding controller slot 1. Close other tabs or devices that are streaming, or choose Restart server in the tray menu. The host's log mentions "Gamepad 1" when this happens.
- **"Pointer lock isn't supported" on iPad.** iPadOS doesn't support pointer lock. Use the touch modes, the on-screen controller, or a Bluetooth controller instead.
- **A stream connects but shows no video, or a "null" error appears.** Open Menu → Debug log, tap Copy, and include it in an issue.
- **The installer says a fix was skipped.** Your moonlight-web-stream version's code is different. The extras still work, but that particular fix isn't active.
- **The server keeps stopping.** Choose Show log in the tray menu. After five quick crashes in a row, the tray app stops retrying and tells you.

## License

GPL-3.0, the same as moonlight-web-stream.
