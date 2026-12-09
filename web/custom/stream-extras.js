// Moonlight Web — stream menu.
// A slim tab on the left edge (drag it up/down to move it). Tapping it opens a side drawer with
// input mode, display switcher, mouse lock, keyboard, fullscreen, stats, extra options and exit.
(function () {
  "use strict";

  // Displays shown in the menu's Display section. Set them in custom/config.js (window.MLX_CONFIG.monitors):
  // name, the F-key the host uses for that display (Ctrl+Alt+Shift+F<n>; F1 = first display in
  // Apollo/Sunshine's list), and optionally x (desk order, left to right) and w/h (shown as a label).
  const CFG = window.MLX_CONFIG || {};
  const DEFAULT_MONITORS = Array.isArray(CFG.monitors) && CFG.monitors.length ? CFG.monitors : [
    { name: "Display 1", key: "F1" },
    { name: "Display 2", key: "F2" },
  ];
  const load = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  const monitors = DEFAULT_MONITORS;
  const coarse = matchMedia("(pointer: coarse)").matches;
  const pointerLockSupported = "requestPointerLock" in Element.prototype && !coarse;
  const fullscreenSupported = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  let active = load("mlx-active-monitor", "F1");
  let autoCapture = load("mlx-autocapture-v2", false); // opt-in: clicking the stream locks the mouse
  let touchStyle = load("mlx-touch-style", "pointAndDrag");
  let tabY = load("mlx-tab-y", 0.5); // tab position along the left edge (0 = top, 1 = bottom)

  // ---------- helpers ----------
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  // The app's own sidebar buttons, in its fixed order (language independent).
  const APP = { keycode: 0, lock: 1, keyboard: 2, fullscreen: 3, stats: 4, exit: 5 };
  const appButton = (k) => document.querySelectorAll("#sidebar-parent .sidebar-stream-buttons > button")[APP[k]] || null;
  const clickApp = (k) => { const b = appButton(k); if (b) { b.click(); return true; } return false; };
  const isLocked = () => !!document.pointerLockElement;
  const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const streamUp = () => !!appButton("exit");
  const tp = () => window.mlxTouchPad;

  function fire(type, code, key, mods) {
    document.dispatchEvent(new KeyboardEvent(type, {
      code, key, bubbles: true, cancelable: true,
      ctrlKey: !!mods.ctrl, altKey: !!mods.alt, shiftKey: !!mods.shift,
    }));
  }
  // Sends Ctrl+Alt+Shift+<code> to the host.
  function sendCombo(code, key) {
    const m0 = {}, m1 = { ctrl: 1 }, m2 = { ctrl: 1, alt: 1 }, m3 = { ctrl: 1, alt: 1, shift: 1 };
    fire("keydown", "ControlLeft", "Control", m1);
    fire("keydown", "AltLeft", "Alt", m2);
    fire("keydown", "ShiftLeft", "Shift", m3);
    fire("keydown", code, key, m3);
    setTimeout(() => {
      fire("keyup", code, key, m3);
      fire("keyup", "ShiftLeft", "Shift", m2);
      fire("keyup", "AltLeft", "Alt", m1);
      fire("keyup", "ControlLeft", "Control", m0);
    }, 60);
  }
  // Apollo/Sunshine: Ctrl+Alt+Shift+F<n> switches the streamed display.
  const sendSwitch = (fkey) => sendCombo(fkey, fkey);

  // Windows display scaling, handled by the tray app on the host (MoonlightWebTray.exe).
  // Ctrl+Alt+Shift+SCALE_KEYS[n*5 + step]: display n (numbered left to right by x) at SCALES[step].
  // Needs x and h for every display in MLX_CONFIG.monitors.
  const SCALES = [100, 125, 150, 175, 200];
  const SCALE_KEYS = "1234567890QWERTYUIOPASDFG";
  const keyCode = (ch) => (/\d/.test(ch) ? "Digit" : "Key") + ch;
  function sendScale(monIndex, step) {
    const ch = SCALE_KEYS[monIndex * 5 + step];
    if (ch) sendCombo(keyCode(ch), ch);
  }
  function captureMouse() {
    if (!pointerLockSupported) return;
    if (!clickApp("lock")) $("#input")?.requestPointerLock?.();
  }

  // ---------- icons (24px, 1.5 stroke) ----------
  const I = {
    mouse: '<rect x="6.5" y="3" width="11" height="18" rx="5.5"/><path d="M12 7v3"/>',
    keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/>',
    full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    stats: '<path d="M5 19V11M12 19V5M19 19v-6"/>',
    sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    exit: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    chev: '<path d="M9 6l6 6-6 6"/>',
  };
  const svg = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;

  // ---------- build ----------
  const menu = document.createElement("div");
  menu.id = "mlx-menu";
  if (coarse) menu.classList.add("touch");
  menu.innerHTML = `
    <button class="mm-tab" type="button" aria-label="Stream menu" aria-expanded="false"><span class="mm-grip"></span><i class="mm-dot"></i></button>
    <aside class="mm-drawer" role="dialog" aria-label="Stream menu">
      <header class="mm-head">
        <div class="mm-title">Stream</div>
        <button class="mm-close" type="button" aria-label="Close">${svg("close")}</button>
      </header>

      <button class="mm-conn" type="button" aria-expanded="false">
        <i class="mm-dot"></i><span class="mm-conn-text">Connecting…</span>${svg("chev")}
      </button>
      <div class="mm-conn-detail" hidden></div>

      <section class="mm-sec mm-input">
        <div class="mm-label">Input</div>
        <div class="mm-seg mm-mode">
          <button type="button" data-mode="mouse">Mouse &amp; keyboard</button>
          <button type="button" data-mode="pad">Controller</button>
        </div>
        <div class="mm-row mm-touchstyle"><span>Touch</span>
          <div class="mm-seg mm-seg-sm"><button type="button" data-v="pointAndDrag">Tap to click</button><button type="button" data-v="mouseRelative">Trackpad</button></div>
        </div>
        <p class="mm-hint"></p>
      </section>

      <section class="mm-sec mm-scroll">
        <div class="mm-label">Scrolling</div>
        <div class="mm-row"><span>Speed</span>
          <div class="mm-seg mm-seg-sm mm-scroll-speed"><button type="button" data-v="0.5">Slow</button><button type="button" data-v="1">Normal</button><button type="button" data-v="2">Fast</button></div>
        </div>
        <div class="mm-row"><span>Style</span>
          <div class="mm-seg mm-seg-sm mm-scroll-style"><button type="button" data-v="smooth">Smooth</button><button type="button" data-v="steps">Steps</button></div>
        </div>
        <p class="mm-hint mm-scroll-hint">Use Steps if an app or game scrolls too far or ignores small swipes.</p>
        <label class="mm-row mm-scroll-rev"><span>Reverse direction</span><input type="checkbox"></label>
      </section>

      <section class="mm-sec mm-padlook">
        <div class="mm-label">Controller</div>
        <div class="mm-row"><span>Visibility</span><div class="mm-seg mm-seg-sm" data-opt="opacity"></div></div>
        <div class="mm-row"><span>Size</span><div class="mm-seg mm-seg-sm" data-opt="size"></div></div>
      </section>

      <section class="mm-sec mm-display">
        <div class="mm-label">Display</div>
        <div class="mm-map"></div>
        <div class="mm-row mm-scale-row"><span>Text size</span></div>
        <div class="mm-seg mm-seg-sm mm-scale mm-scale-row"></div>
        <div class="mm-seg mm-seg-sm mm-scale-all mm-scale-row"><button type="button">Match all displays</button></div>
        <p class="mm-hint mm-scale-hint">Pick a size for the display you're on, then Match sets the others so text looks the same size on every display.</p>
      </section>

      <section class="mm-sec mm-list">
        <button class="mm-item" data-act="lock" type="button">${svg("mouse")}<span>Lock mouse</span><em>Esc releases</em></button>
        <button class="mm-item" data-act="keyboard" type="button">${svg("keyboard")}<span>Keyboard</span><em>${coarse ? "or 3-finger tap" : ""}</em></button>
        <button class="mm-item" data-act="fullscreen" type="button">${svg("full")}<span>Fullscreen</span><em class="mm-state"></em></button>
        <button class="mm-item" data-act="stats" type="button">${svg("stats")}<span>Stats overlay</span><em></em></button>
        <button class="mm-item" data-act="debuglog" type="button">${svg("stats")}<span>Debug log</span><em></em></button>
        <button class="mm-item" data-act="more" type="button">${svg("sliders")}<span>Send keys &amp; input settings</span>${svg("chev")}</button>
        <label class="mm-item mm-switch">${svg("mouse")}<span>Lock mouse on click</span><input type="checkbox"></label>
      </section>

      <footer class="mm-foot">
        <button class="mm-exit" type="button">${svg("exit")}<span>Exit stream</span></button>
      </footer>
    </aside>`;

  const tab = $(".mm-tab", menu);
  const drawer = $(".mm-drawer", menu);
  const items = {};
  $$(".mm-item[data-act]", menu).forEach((b) => (items[b.dataset.act] = b));

  // Only offer what this device can do, so nothing in the menu leads to an error.
  if (!pointerLockSupported) { items.lock.remove(); delete items.lock; $(".mm-switch", menu).remove(); }
  if (!fullscreenSupported) { items.fullscreen.remove(); delete items.fullscreen; }
  if (!coarse) $(".mm-input", menu).remove();

  // ---- input mode (touch devices). Every stream starts in Mouse & keyboard mode. ----
  const HINTS = {
    pointAndDrag: "Tap to click. Hold and drag to drag. Two-finger tap to right-click, two-finger swipe to scroll, three-finger tap for the keyboard.",
    mouseRelative: "Slide a finger to move the pointer and tap to click. Two-finger tap to right-click, three-finger tap for the keyboard.",
    pad: "LS and RS press the sticks in. You can also tap a stick, or double-tap and hold it to keep it pressed while you move. Touches outside the buttons still work as the mouse.",
  };
  function setMode(m) { tp()?.setEnabled(m === "pad"); render(); }
  function applyTouchStyle() {
    if (!coarse) return;
    const sel = document.getElementById("touchMode");
    if (!sel) return;
    if (!sel._mlx) {
      sel._mlx = true; // a touch mode picked in the app's own settings is remembered too
      sel.addEventListener("change", (e) => { if (e.isTrusted) { touchStyle = sel.value; save("mlx-touch-style", touchStyle); render(); } });
    }
    if (sel.value !== touchStyle && [...sel.options].some((o) => o.value === touchStyle)) {
      sel.value = touchStyle;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  $$(".mm-mode button", menu).forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
  $$(".mm-touchstyle button", menu).forEach((b) => b.addEventListener("click", () => {
    touchStyle = b.dataset.v; save("mlx-touch-style", touchStyle); applyTouchStyle(); render();
  }));

  // ---- scrolling (settings live in fixes.js: window.mlxScroll) ----
  const sc = window.mlxScroll;
  if (sc) {
    $$(".mm-scroll-speed button", menu).forEach((b) => b.addEventListener("click", () => { sc.set("speed", +b.dataset.v); render(); }));
    $$(".mm-scroll-style button", menu).forEach((b) => b.addEventListener("click", () => { sc.set("style", b.dataset.v); render(); }));
    const rev = $(".mm-scroll-rev input", menu);
    rev.checked = !!sc.reverse;
    rev.addEventListener("change", () => sc.set("reverse", rev.checked));
  } else $(".mm-scroll", menu).remove();

  // ---- controller look ----
  const segs = [];
  function buildSeg(el, values, labels, get, set) {
    el.innerHTML = values.map((v, i) => `<button type="button" data-v="${v}">${labels[i]}</button>`).join("");
    el.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { set(+b.dataset.v); render(); } });
    el._sync = () => $$("button", el).forEach((b) => b.classList.toggle("on", +b.dataset.v === get()));
    segs.push(el);
  }
  function initPadOptions() {
    const p = tp(); if (!p) return;
    buildSeg($('[data-opt="opacity"]', menu), p.OPACITIES, p.OPACITIES.map((v) => Math.round(v * 100) + "%"), () => tp().opacity, (v) => tp().setOpacity(v));
    buildSeg($('[data-opt="size"]', menu), p.SIZES, ["S", "M", "L"], () => tp().size, (v) => tp().setSize(v));
  }

  // ---- display map ----
  // equal-size screens in a row, in their left-to-right desk order
  const map = $(".mm-map", menu);
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  if (!monitors.length) $(".mm-display", menu).remove();
  [...monitors].sort((a, b) => (a.x || 0) - (b.x || 0)).forEach((m) => {
    const b = document.createElement("button");
    const res = m.w && m.h ? `${m.w}×${m.h}` : m.key;
    b.type = "button";
    b.className = "mm-mon";
    b.dataset.key = m.key;
    b.title = `${m.name} — ${res}`;
    b.innerHTML = `<span>${esc(m.name)}</span><small>${esc(res)}</small>`;
    b.addEventListener("click", () => {
      active = m.key; save("mlx-active-monitor", active);
      sendSwitch(m.key);
      toast(`Switching to ${m.name} display`);
      render();
      setTimeout(close, 250);
    });
    map.appendChild(b);
  });

  // ---- display scale ----
  const byX = monitors.every((m) => m.h) ? [...monitors].sort((a, b) => (a.x || 0) - (b.x || 0)) : [];
  const scaleSeg = $(".mm-scale", menu);
  scaleSeg.innerHTML = SCALES.map((v, i) => `<button type="button" data-step="${i}">${v}%</button>`).join("");
  const activeMon = () => byX.find((m) => m.key === active) || byX[0];
  scaleSeg.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const m = activeMon(); if (!m) return;
    if (!streamUp()) return toast("The stream hasn't started yet");
    const step = +b.dataset.step;
    sendScale(byX.indexOf(m), step);
    toast(`${m.name} display: ${SCALES[step]}%`);
  });
  // "Match" keeps the display you're on at the picked percentage and gives every other display the
  // percentage whose effective height (pixels / scale) is closest, so text is the same size on all of them.
  let pickedStep = 1;
  const allBtn = $(".mm-scale-all button", menu);
  const markPicked = () => {
    $$("button", scaleSeg).forEach((x) => x.classList.toggle("on", +x.dataset.step === pickedStep));
    allBtn.textContent = `Match all displays to ${activeMon()?.name || "this"} at ${SCALES[pickedStep]}%`;
  };
  const matchStep = (m, target) => {
    let best = 0;
    SCALES.forEach((v, i) => {
      if (Math.abs(m.h * 100 / v - target) < Math.abs(m.h * 100 / SCALES[best] - target)) best = i;
    });
    return best;
  };
  scaleSeg.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (b) { pickedStep = +b.dataset.step; markPicked(); }
  });
  allBtn.addEventListener("click", () => {
    const ref = activeMon(); if (!ref) return;
    if (!streamUp()) return toast("The stream hasn't started yet");
    const target = ref.h * 100 / SCALES[pickedStep];
    const plan = byX.map((m) => (m === ref ? pickedStep : matchStep(m, target)));
    plan.forEach((step, i) => setTimeout(() => sendScale(i, step), i * 1500));
    toast(byX.map((m, i) => `${m.name} ${SCALES[plan[i]]}%`).join(" · "));
  });
  $$(".mm-map button", menu).forEach((x) => x.addEventListener("click", () => setTimeout(markPicked)));
  markPicked();
  if (!byX.length) $$(".mm-scale-row, .mm-scale-hint", menu).forEach((el) => el.remove());

  // ---- list actions ----
  const actions = {
    lock() { close(); captureMouse(); },
    keyboard() { close(); if (!clickApp("keyboard")) toast("The stream hasn't started yet"); },
    fullscreen() {
      close();
      if (isFullscreen()) { try { (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {}); } catch {} return; }
      if (!clickApp("fullscreen")) {
        const el = document.documentElement;
        try { (el.requestFullscreen || el.webkitRequestFullscreen).call(el)?.catch?.(() => toast("Fullscreen isn't available here")); }
        catch { toast("Fullscreen isn't available here"); }
      }
    },
    stats() { close(); if (!clickApp("stats")) toast("The stream hasn't started yet"); },
    debuglog() { close(); if (window.mlxShowDebugLog) window.mlxShowDebugLog(); else toast("Debug log isn't loaded"); },
    more() {
      close();
      const root = document.getElementById("sidebar-root");
      if (!root || !streamUp()) return toast("The stream hasn't started yet");
      if (!root.classList.contains("sidebar-show")) document.getElementById("sidebar-button")?.click();
    },
  };
  Object.entries(items).forEach(([k, b]) => b.addEventListener("click", () => actions[k]()));

  const autoBox = $(".mm-switch input", menu);
  if (autoBox) {
    autoBox.checked = autoCapture;
    autoBox.addEventListener("change", () => { autoCapture = autoBox.checked; save("mlx-autocapture-v2", autoCapture); });
  }

  // connection details fold out under the status line
  const connBtn = $(".mm-conn", menu), connDetail = $(".mm-conn-detail", menu);
  connBtn.addEventListener("click", () => {
    connDetail.hidden = !connDetail.hidden;
    connBtn.setAttribute("aria-expanded", String(!connDetail.hidden));
    syncNet();
  });

  // Exit needs a second tap so it can't happen by accident.
  let exitArmed = 0;
  const exitBtn = $(".mm-exit", menu), exitLabel = $("span", exitBtn);
  exitBtn.addEventListener("click", () => {
    if (Date.now() - exitArmed < 3000) { close(); if (!clickApp("exit")) location.href = "/"; return; }
    exitArmed = Date.now();
    exitBtn.classList.add("armed");
    exitLabel.textContent = coarse ? "Tap again to exit" : "Click again to exit";
    setTimeout(() => { exitBtn.classList.remove("armed"); exitLabel.textContent = "Exit stream"; }, 3000);
  });

  // ---- open / close ----
  const isOpen = () => menu.classList.contains("open");
  function open() { menu.classList.add("open"); tab.setAttribute("aria-expanded", "true"); render(); syncNet(); }
  function close() { menu.classList.remove("open"); tab.setAttribute("aria-expanded", "false"); }
  $(".mm-close", menu).addEventListener("click", close);
  document.addEventListener("pointerdown", (e) => { if (isOpen() && !menu.contains(e.target)) close(); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) close(); }, true);
  // keep menu input away from the stream's own mouse/touch/keyboard handlers
  for (const t of ["pointerdown", "pointerup", "pointermove", "mousedown", "mouseup", "click", "dblclick", "touchstart", "touchmove", "touchend", "wheel", "contextmenu", "keydown", "keyup"]) {
    menu.addEventListener(t, (e) => e.stopPropagation());
  }

  // ---- the tab: tap to open, drag to move it along the edge ----
  function placeTab() {
    const h = window.innerHeight, th = tab.offsetHeight || 64, m = 8;
    tab.style.top = Math.round(Math.min(h - th - m, Math.max(m, tabY * h - th / 2))) + "px";
  }
  let drag = null;
  tab.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, y0: e.clientY, top0: tab.offsetTop, moved: false };
    try { tab.setPointerCapture(e.pointerId); } catch {}
  });
  tab.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if (!drag.moved && Math.abs(dy) < 6) return;
    drag.moved = true;
    tab.classList.add("dragging");
    const th = tab.offsetHeight;
    tabY = (drag.top0 + dy + th / 2) / window.innerHeight;
    placeTab();
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const wasDrag = drag.moved;
    drag = null;
    tab.classList.remove("dragging");
    if (wasDrag) { tabY = Math.min(0.95, Math.max(0.05, tabY)); save("mlx-tab-y", tabY); }
    else if (e.type === "pointerup") (isOpen() ? close() : open());
  };
  tab.addEventListener("pointerup", endDrag);
  tab.addEventListener("pointercancel", endDrag);
  tab.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); isOpen() ? close() : open(); } });
  window.addEventListener("resize", placeTab);

  // ---- toast ----
  const hint = document.createElement("div");
  hint.id = "mlx-toast";
  function toast(text) {
    hint.textContent = text;
    hint.classList.add("show");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => hint.classList.remove("show"), 2400);
  }
  window.addEventListener("mlx-hint", (e) => toast(e.detail));

  // ---- state ----
  function render() {
    $$(".mm-mon", menu).forEach((b) => b.classList.toggle("on", b.dataset.key === active));
    items.lock?.classList.toggle("on", isLocked());
    if (items.fullscreen) {
      items.fullscreen.classList.toggle("on", isFullscreen());
      $(".mm-state", items.fullscreen).textContent = isFullscreen() ? "On" : "";
    }
    const p = tp();
    const m = p && p.enabled ? "pad" : "mouse";
    $(".mm-padlook", menu).hidden = m !== "pad";
    if (coarse) {
      $$(".mm-mode button", menu).forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
      $$(".mm-touchstyle button", menu).forEach((b) => b.classList.toggle("on", b.dataset.v === touchStyle));
      $(".mm-touchstyle", menu).hidden = m === "pad";
      $(".mm-input .mm-hint", menu).textContent = HINTS[m === "pad" ? "pad" : touchStyle] || "";
    }
    segs.forEach((s) => s._sync());
    if (sc) $$(".mm-scroll-speed button", menu).forEach((b) => b.classList.toggle("on", +b.dataset.v === sc.speed));
    if (sc) $$(".mm-scroll-style button", menu).forEach((b) => b.classList.toggle("on", b.dataset.v === sc.style));
    menu.classList.toggle("locked", isLocked());
  }
  window.addEventListener("mlx-touchpad-change", render);
  document.addEventListener("fullscreenchange", render);
  document.addEventListener("webkitfullscreenchange", render);
  document.addEventListener("pointerlockchange", () => {
    render();
    if (pointerLockSupported && isLocked()) { close(); toast("Mouse locked. Press Esc to release it"); }
  });

  // ---- connection status (read from net-quality.js's sampler) ----
  function syncNet() {
    const b = document.getElementById("mlx-net");
    if (!b) return;
    const q = ["good", "fair", "poor"].find((c) => b.classList.contains(c)) || "waiting";
    menu.dataset.q = q;
    $(".mm-conn-text", menu).textContent = $(".mlx-net-text", b)?.textContent || "Connecting…";
    if (isOpen() && !connDetail.hidden) connDetail.innerHTML = $(".mlx-net-detail", b)?.innerHTML || "";
  }

  // ---- desktop: the tab fades while you play and comes back when the mouse nears the left edge ----
  let fadeT;
  function wake(ms = 2500) {
    menu.classList.add("awake");
    clearTimeout(fadeT);
    fadeT = setTimeout(() => { if (!tab.matches(":hover") && !isOpen()) menu.classList.remove("awake"); else wake(ms); }, ms);
  }
  if (!coarse) document.addEventListener("mousemove", (e) => { if (!isLocked() && e.clientX < 60) wake(); }, { passive: true });

  // ---- optional click-to-lock ----
  document.addEventListener("pointerdown", (e) => {
    if (!autoCapture || !pointerLockSupported || isLocked() || e.button !== 0 || e.pointerType !== "mouse") return;
    if (e.target.closest?.("#mlx-menu, #sidebar-root, #modal-overlay, .stream-keyboard-native, .stream-keyboard-simulated, .notification-list")) return;
    if (!streamUp()) return;
    captureMouse();
  }, true);

  // ---- one stream per browser ----
  // A stream left open in another tab keeps a session on the PC, and that session keeps
  // controller slot 1, so this tab's controller would become "player 2" (ignored by most games).
  const tabId = Math.random().toString(36).slice(2);
  try {
    const bc = new BroadcastChannel("mlx-stream");
    bc.onmessage = (e) => {
      if (e.data && e.data.type === "claim" && e.data.id !== tabId && streamUp()) { toast("Stream moved to another tab"); clickApp("exit"); }
    };
    bc.postMessage({ type: "claim", id: tabId });
  } catch {}
  window.addEventListener("pagehide", (e) => { if (!e.persisted && streamUp()) clickApp("exit"); });

  function mount() {
    document.body.appendChild(menu);
    document.body.appendChild(hint);
    document.documentElement.classList.add("mlx-has-menu");
    initPadOptions();
    placeTab();
    render();
    syncNet();
    setInterval(() => { syncNet(); applyTouchStyle(); }, 1000);
    wake(6000);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
