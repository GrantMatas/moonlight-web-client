// Moonlight Web — on-screen Xbox-style touch controller.
// Loaded BEFORE stream.js: it adds a virtual "standard" gamepad to navigator.getGamepads(),
// which the stream page forwards to the host like any real controller.
(function () {
  "use strict";

  // ---------- Virtual gamepad ----------
  const VIRTUAL_INDEX = 4; // outside the 0-3 range real controllers normally use
  const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15, GUIDE: 16 };

  const pad = {
    id: "Touch Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)",
    index: VIRTUAL_INDEX,
    connected: false,
    mapping: "standard",
    timestamp: performance.now(),
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    vibrationActuator: null,
    hapticActuators: [],
  };

  const origGetGamepads = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : () => [];
  try {
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: function () {
        let real = [];
        try { real = origGetGamepads() || []; } catch {}
        const out = [];
        const len = Math.max(real.length, VIRTUAL_INDEX + 1);
        for (let i = 0; i < len; i++) out[i] = real[i] || null;
        if (pad.connected) out[VIRTUAL_INDEX] = pad;
        return out;
      },
    });
  } catch (e) { console.warn("touch-gamepad: cannot patch getGamepads", e); }

  const touch = () => { pad.timestamp = performance.now(); };
  function setButton(i, down) {
    const b = pad.buttons[i];
    if (b.pressed === down) return;
    b.pressed = down; b.touched = down; b.value = down ? 1 : 0;
    touch();
  }
  function setAxes(i, x, y) { pad.axes[i] = x; pad.axes[i + 1] = y; touch(); }

  function setConnected(on) {
    if (pad.connected === on) return;
    if (!on) { pad.buttons.forEach((_, i) => setButton(i, false)); setAxes(0, 0, 0); setAxes(2, 0, 0); }
    pad.connected = on;
    touch();
    const ev = new Event(on ? "gamepadconnected" : "gamepaddisconnected");
    Object.defineProperty(ev, "gamepad", { value: pad });
    window.dispatchEvent(ev);
  }

  // ---------- Settings ----------
  const LS_ON = "mlx-touchpad-on", LS_OPACITY = "mlx-touchpad-opacity", LS_SIZE = "mlx-touchpad-size";
  const isTouchDevice = matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 1;
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  let enabled = false; // every stream starts in mouse & keyboard mode; Controller mode is switched on from Options
  let opacity = get(LS_OPACITY, 0.6);
  let size = get(LS_SIZE, 1);

  // ---------- UI ----------
  const CSS = `
  /* Layout follows Xbox Cloud Gaming's "Standard" touch layout: each thumb gets a wheel.
     Left wheel: left stick in the middle, LB just above it, LT above-outside, D-pad below-inside.
     Right wheel: A/B/X/Y in the middle, RB just above, RT above-outside, right stick below-inside.
     Menu/View sit in the upper-right zone; the Xbox button in the upper-left system corner. */
  #vpad { position: fixed; inset: 0; z-index: 3500; pointer-events: none; user-select: none; -webkit-user-select: none;
          -webkit-touch-callout: none; font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
          --s: calc(var(--vp-size, 1) * clamp(4.2px, 1vmin, 6.4px));
          --edge-l: calc(var(--s) * 3 + env(safe-area-inset-left)); --edge-r: calc(var(--s) * 3 + env(safe-area-inset-right));
          --edge-b: calc(var(--s) * 3 + env(safe-area-inset-bottom)); --edge-t: calc(var(--s) * 2.5 + env(safe-area-inset-top));
          /* wheel centres (from the left/right edge, from the bottom edge), in size units */
          --wx: 19; --wy: 17; }
  #vpad.off .vp-ctl { display: none; }
  #vpad .vp-ctl { position: absolute; pointer-events: auto; touch-action: none; opacity: var(--vp-opacity, .6); }
  /* centre-anchored placement helpers */
  #vpad .L { left: calc(var(--edge-l) + var(--s) * var(--x)); bottom: calc(var(--edge-b) + var(--s) * var(--y)); transform: translate(-50%, 50%); }
  #vpad .R { right: calc(var(--edge-r) + var(--s) * var(--x)); bottom: calc(var(--edge-b) + var(--s) * var(--y)); transform: translate(50%, 50%); }
  #vpad .vp-btn { display: flex; align-items: center; justify-content: center; box-sizing: border-box;
          background: rgba(20, 23, 30, .45); border: 1.5px solid rgba(255,255,255,.32); color: rgba(255,255,255,.9);
          font-weight: 700; transition: scale .06s, background .06s; }
  #vpad .vp-btn.down { background: rgba(255,255,255,.4); scale: .92; }

  /* sticks */
  #vpad .vp-stick { border-radius: 50%; background: radial-gradient(circle, rgba(255,255,255,.05), rgba(20,23,30,.4)); border: 1.5px solid rgba(255,255,255,.28); }
  #vpad .vp-stick.ls { width: calc(var(--s) * 22); height: calc(var(--s) * 22); --x: var(--wx); --y: var(--wy); }
  #vpad .vp-stick.rs { width: calc(var(--s) * 19); height: calc(var(--s) * 19); --x: 41.5; --y: 8.8; }
  #vpad .vp-knob { position: absolute; left: 50%; top: 50%; width: 44%; height: 44%; margin: -22% 0 0 -22%; border-radius: 50%;
          background: rgba(255,255,255,.26); border: 1.5px solid rgba(255,255,255,.5); }
  #vpad .vp-stick.active { border-color: rgba(124,131,255,.9); }
  #vpad .vp-stick.click .vp-knob { background: rgba(124,131,255,.7); }

  /* d-pad: below-right of the left stick */
  #vpad .vp-dpad { width: calc(var(--s) * 15); height: calc(var(--s) * 15); --x: 38; --y: 8.1; }
  #vpad .vp-dpad .vp-btn { position: absolute; width: 34%; height: 34%; border-radius: calc(var(--s) * 1.2); font-size: calc(var(--s) * 2.2); }
  #vpad .vp-dpad [data-d="up"] { left: 33%; top: 0; }  #vpad .vp-dpad [data-d="down"] { left: 33%; bottom: 0; }
  #vpad .vp-dpad [data-d="left"] { left: 0; top: 33%; } #vpad .vp-dpad [data-d="right"] { right: 0; top: 33%; }

  /* face buttons: right wheel centre */
  #vpad .vp-face { width: calc(var(--s) * 22); height: calc(var(--s) * 22); --x: var(--wx); --y: var(--wy); }
  #vpad .vp-face .vp-btn { position: absolute; width: 36%; height: 36%; border-radius: 50%; font-size: calc(var(--s) * 3.2); }
  #vpad .vp-face [data-b="3"] { left: 32%; top: 0; color: #f5c542; }
  #vpad .vp-face [data-b="2"] { left: 0; top: 32%; color: #4aa3ff; }
  #vpad .vp-face [data-b="1"] { right: 0; top: 32%; color: #ff5c6c; }
  #vpad .vp-face [data-b="0"] { left: 32%; bottom: 0; color: #3ecf8e; }

  /* bumpers + triggers arc above each wheel */
  #vpad .vp-bump, #vpad .vp-trig { width: calc(var(--s) * 11); font-size: calc(var(--s) * 2.5); }
  #vpad .vp-bump { height: calc(var(--s) * 6.5); border-radius: calc(var(--s) * 2.2); --x: 22; --y: 33.7; }
  #vpad .vp-trig { height: calc(var(--s) * 7.5); border-radius: calc(var(--s) * 2.2) calc(var(--s) * 2.2) calc(var(--s) * 3.6) calc(var(--s) * 3.6); --x: 8.1; --y: 32.6; }

  /* stick clicks (L3 / R3): above-inside each wheel, between the bumper and the d-pad / right stick */
  #vpad .vp-sclick { width: calc(var(--s) * 7); height: calc(var(--s) * 7); border-radius: 50%; font-size: calc(var(--s) * 2.1); --x: 36; --y: 24; }
  #vpad .vp-stick.held { border-color: rgba(255,255,255,.85); }
  #vpad .vp-stick.held .vp-knob { background: rgba(255,255,255,.55); }

  /* system buttons */
  #vpad .vp-sys { width: calc(var(--s) * 6.5); height: calc(var(--s) * 6.5); border-radius: 50%; }
  #vpad .vp-sys svg { width: 55%; height: 55%; fill: currentColor; }
  #vpad .vp-menu { right: var(--edge-r); top: var(--edge-t); }
  #vpad .vp-view { right: calc(var(--edge-r) + var(--s) * 9); top: var(--edge-t); }
  #vpad .vp-guide { left: var(--edge-l); top: var(--edge-t); }

  `;

  const PAD_ICON = `<svg viewBox="0 0 24 24"><path d="M7 7h10a5 5 0 0 1 4.9 6l-.9 4.2a2.4 2.4 0 0 1-4.1 1.1L14.6 16H9.4l-2.3 2.3a2.4 2.4 0 0 1-4.1-1.1L2.1 13A5 5 0 0 1 7 7zm1 3v1.5H6.5V13H8v1.5h1.5V13H11v-1.5H9.5V10H8zm7.5.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm2 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>`;
  const XBOX_ICON = `<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 0 0-6.3 2.2C7.5 3.6 10 5.3 12 7c2-1.7 4.5-3.4 6.3-2.8A10 10 0 0 0 12 2zM4.6 5.3A10 10 0 0 0 6 19.2c-1.4-2.6 2.4-8 5-10.6C8.5 6.4 5.9 4.8 4.6 5.3zm14.8 0c-1.3-.5-3.9 1.1-6.4 3.3 2.6 2.6 6.4 8 5 10.6a10 10 0 0 0 1.4-13.9zM12 10.4c-2.4 2.3-6 7.3-5 9.4A10 10 0 0 0 12 22a10 10 0 0 0 5-2.2c1-2.1-2.6-7.1-5-9.4z"/></svg>`;
  const VIEW_ICON = `<svg viewBox="0 0 24 24"><path d="M4 5h10v10H4zM8 9h12v10H8z" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
  const MENU_ICON = `<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z"/></svg>`;

  const root = document.createElement("div");
  root.id = "vpad";
  root.innerHTML = `
    <div class="vp-ctl vp-btn vp-trig L" data-b="6">LT</div>
    <div class="vp-ctl vp-btn vp-bump L" data-b="4">LB</div>
    <div class="vp-ctl vp-btn vp-trig R" data-b="7">RT</div>
    <div class="vp-ctl vp-btn vp-bump R" data-b="5">RB</div>
    <div class="vp-ctl vp-btn vp-sclick L" data-b="10" title="Left stick click (L3)">LS</div>
    <div class="vp-ctl vp-btn vp-sclick R" data-b="11" title="Right stick click (R3)">RS</div>
    <div class="vp-ctl vp-stick ls L" data-axis="0" data-click="10"><div class="vp-knob"></div></div>
    <div class="vp-ctl vp-stick rs R" data-axis="2" data-click="11"><div class="vp-knob"></div></div>
    <div class="vp-ctl vp-dpad L">
      <div class="vp-btn" data-d="up">▲</div><div class="vp-btn" data-d="left">◀</div>
      <div class="vp-btn" data-d="right">▶</div><div class="vp-btn" data-d="down">▼</div>
    </div>
    <div class="vp-ctl vp-face R">
      <div class="vp-btn" data-b="3">Y</div><div class="vp-btn" data-b="2">X</div>
      <div class="vp-btn" data-b="1">B</div><div class="vp-btn" data-b="0">A</div>
    </div>
    <div class="vp-ctl vp-btn vp-sys vp-guide" data-b="16" title="Xbox">${XBOX_ICON}</div>
    <div class="vp-ctl vp-btn vp-sys vp-view" data-b="8" title="View">${VIEW_ICON}</div>
    <div class="vp-ctl vp-btn vp-sys vp-menu" data-b="9" title="Menu">${MENU_ICON}</div>`;

  // Keep every touch on the controller away from the stream's own touch/mouse handlers.
  for (const t of ["touchstart", "touchmove", "touchend", "touchcancel", "mousedown", "mouseup", "mousemove", "click", "contextmenu", "wheel"]) {
    root.addEventListener(t, (e) => {
      if (!e.target.closest || !e.target.closest(".vp-ctl")) return;
      e.stopPropagation();
      if (t !== "click" && e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  // Every control registers how to let go, so a lost "finger lifted" event can't leave it stuck.
  const resets = [];
  const releaseAll = () => resets.forEach((f) => f());

  // --- plain buttons (face, shoulders, center) ---
  root.querySelectorAll("[data-b]").forEach((el) => {
    const i = +el.dataset.b;
    const ids = new Set();
    resets.push(() => { if (ids.size || el.classList.contains("down")) { ids.clear(); setButton(i, false); el.classList.remove("down"); } });
    const up = (e) => { ids.delete(e.pointerId); if (!ids.size) { setButton(i, false); el.classList.remove("down"); } };
    el.addEventListener("pointerdown", (e) => {
      e.stopPropagation(); e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch {}
      ids.add(e.pointerId); setButton(i, true); el.classList.add("down");
    });
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up);
  });

  // --- d-pad: one touch area, direction from finger position (diagonals allowed) ---
  const dpad = root.querySelector(".vp-dpad");
  const dEls = { up: dpad.querySelector('[data-d="up"]'), down: dpad.querySelector('[data-d="down"]'), left: dpad.querySelector('[data-d="left"]'), right: dpad.querySelector('[data-d="right"]') };
  let dPointer = null;
  function setDpad(dirs) {
    for (const [d, i] of [["up", BTN.UP], ["down", BTN.DOWN], ["left", BTN.LEFT], ["right", BTN.RIGHT]]) {
      setButton(i, dirs.has(d)); dEls[d].classList.toggle("down", dirs.has(d));
    }
  }
  function dpadFrom(e) {
    const r = dpad.getBoundingClientRect();
    const x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const dirs = new Set();
    if (Math.hypot(x, y) < 0.22) return dirs;
    const a = Math.atan2(y, x) * 180 / Math.PI; // 0 = right, 90 = down
    if (a > -67.5 && a < 67.5) dirs.add("right");
    if (a > 22.5 && a < 157.5) dirs.add("down");
    if (a > 112.5 || a < -112.5) dirs.add("left");
    if (a > -157.5 && a < -22.5) dirs.add("up");
    return dirs;
  }
  dpad.addEventListener("pointerdown", (e) => {
    e.stopPropagation(); e.preventDefault();
    dPointer = e.pointerId; try { dpad.setPointerCapture(e.pointerId); } catch {}
    setDpad(dpadFrom(e));
  });
  dpad.addEventListener("pointermove", (e) => { if (e.pointerId === dPointer) setDpad(dpadFrom(e)); });
  const dEnd = (e) => { if (e.pointerId === dPointer) { dPointer = null; setDpad(new Set()); } };
  dpad.addEventListener("pointerup", dEnd);
  dpad.addEventListener("pointercancel", dEnd);
  dpad.addEventListener("lostpointercapture", dEnd);
  resets.push(() => { if (dPointer !== null) { dPointer = null; setDpad(new Set()); } });

  // --- analog sticks (tap = stick click / L3 / R3) ---
  root.querySelectorAll(".vp-stick").forEach((base) => {
    const axis = +base.dataset.axis, clickBtn = +base.dataset.click;
    const knob = base.querySelector(".vp-knob");
    let pid = null, start = 0, moved = 0, cx = 0, cy = 0, radius = 1, lastTap = 0, held = false;
    const update = (e) => {
      let dx = (e.clientX - cx) / radius, dy = (e.clientY - cy) / radius;
      const m = Math.hypot(dx, dy);
      moved = Math.max(moved, m);
      if (m > 1) { dx /= m; dy /= m; }
      // small dead zone, then rescale so the edge still reaches 1.0
      const mag = Math.min(1, Math.hypot(dx, dy));
      const dz = 0.08;
      const k = mag < dz ? 0 : (mag - dz) / (1 - dz) / (mag || 1);
      setAxes(axis, dx * k, dy * k);
      knob.style.transform = `translate(${dx * radius * 0.75}px, ${dy * radius * 0.75}px)`;
    };
    base.addEventListener("pointerdown", (e) => {
      e.stopPropagation(); e.preventDefault();
      if (pid !== null) reset(); // the old finger's "lifted" event never came: let the new finger take over
      pid = e.pointerId; try { base.setPointerCapture(pid); } catch {}
      const r = base.getBoundingClientRect();
      cx = r.left + r.width / 2; cy = r.top + r.height / 2; radius = r.width / 2;
      start = performance.now(); moved = 0;
      base.classList.add("active");
      // double-tap and hold: keep the stick pressed in while it is moved (e.g. sprint / crouch while walking)
      held = start - lastTap < 300;
      if (held) { setButton(clickBtn, true); base.classList.add("held"); }
      update(e);
    });
    base.addEventListener("pointermove", (e) => { if (e.pointerId === pid) update(e); });
    const end = (e) => {
      if (e.pointerId !== pid) return;
      pid = null;
      base.classList.remove("active");
      setAxes(axis, 0, 0);
      knob.style.transform = "";
      if (held) { held = false; lastTap = 0; setButton(clickBtn, false); base.classList.remove("held"); return; }
      if (performance.now() - start < 220 && moved < 0.35) { // quick tap = click the stick
        lastTap = performance.now();
        setButton(clickBtn, true); base.classList.add("click");
        setTimeout(() => { if (!held) setButton(clickBtn, false); base.classList.remove("click"); }, 110);
      }
    };
    base.addEventListener("pointerup", end);
    base.addEventListener("pointercancel", end);
    base.addEventListener("lostpointercapture", end);
    function reset() {
      if (pid === null && !held) return;
      try { if (pid !== null) base.releasePointerCapture(pid); } catch {}
      pid = null; held = false; lastTap = 0;
      base.classList.remove("active", "held");
      setAxes(axis, 0, 0); setButton(clickBtn, false);
      knob.style.transform = "";
    }
    resets.push(reset);
  });

  // Safety nets: no fingers on the screen, or the page loses focus -> nothing can still be pressed.
  const onTouchGone = (e) => { if (!e.touches || e.touches.length === 0) releaseAll(); };
  document.addEventListener("touchend", onTouchGone, { capture: true, passive: true });
  document.addEventListener("touchcancel", onTouchGone, { capture: true, passive: true });
  window.addEventListener("blur", releaseAll);
  window.addEventListener("pagehide", releaseAll);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });

  // --- settings API (driven by the stream menu in stream-extras.js) ---
  const OPACITIES = [0.25, 0.4, 0.6, 0.85];
  const SIZES = [0.85, 1, 1.15];
  function apply() {
    root.classList.toggle("off", !enabled);
    root.style.setProperty("--vp-opacity", opacity);
    root.style.setProperty("--vp-size", size);
    // Plug the virtual controller in the first time the controls are shown, then leave it plugged in:
    // unplugging it mid-game makes games pause with "controller disconnected".
    if (enabled) setConnected(true);
    else { pad.buttons.forEach((_, i) => setButton(i, false)); setAxes(0, 0, 0); setAxes(2, 0, 0); }
    window.dispatchEvent(new Event("mlx-touchpad-change"));
  }
  window.mlxTouchPad = {
    isTouchDevice, OPACITIES, SIZES,
    get enabled() { return enabled; }, get opacity() { return opacity; }, get size() { return size; },
    setEnabled(v) { enabled = !!v; put(LS_ON, enabled); apply(); },
    setOpacity(v) { opacity = v; put(LS_OPACITY, v); apply(); },
    setSize(v) { size = v; put(LS_SIZE, v); apply(); },
  };

  function mount() {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    document.body.appendChild(root);
    apply();
  }
  // Connect the virtual pad as early as possible so the stream registers it at startup.
  if (enabled) { pad.connected = true; touch(); }
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);
})();
