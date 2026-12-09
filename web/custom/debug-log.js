// Moonlight Web — debug log. Loaded before everything else in stream.html.
// Records the app's console output, every error (with stack), worker errors, WebCodecs decoder
// setup/errors and what the browser supports, so a failing stream on a device without dev tools
// (e.g. iPad Safari) can be diagnosed. Open it from the menu ("Debug log") or with ?debuglog.
(function () {
  "use strict";
  const MAX = 600;
  const lines = [];
  const t0 = performance.now();
  const ts = () => ((performance.now() - t0) / 1000).toFixed(2).padStart(7);
  const str = (x) => {
    if (x == null) return String(x);
    if (typeof x === "string") return x;
    if (x instanceof Error || (x && x.name && x.message !== undefined)) return `${x.name}: ${x.message}${x.stack ? "\n    " + String(x.stack).split("\n").slice(0, 6).join("\n    ") : ""}`;
    if (typeof Event !== "undefined" && x instanceof Event) return `[${x.constructor.name} type=${x.type}${x.message ? " message=" + x.message : ""}]`;
    try { return JSON.stringify(x); } catch { return String(x); }
  };
  function add(level, args) {
    const text = Array.from(args).map(str).join(" ");
    lines.push(`${ts()} ${level.padEnd(5)} ${text}`);
    if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  }
  window.mlxDebugLog = { add: (...a) => add("note", a), lines };

  // ---- console ----
  for (const lvl of ["log", "info", "debug", "warn", "error"]) {
    const orig = console[lvl];
    if (typeof orig !== "function") continue;
    console[lvl] = function (...a) { try { add(lvl, a); } catch {} return orig.apply(this, a); };
  }

  // ---- errors (capture phase, before fixes.js / the app filter them) ----
  window.addEventListener("error", (e) => {
    add("ERROR", [`window error: ${e.message || "(no message)"} at ${e.filename || "?"}:${e.lineno || 0}:${e.colno || 0}`, e.error === undefined ? "" : e.error]);
  }, true);
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    add("ERROR", [`unhandled rejection (reason type: ${r === null ? "null" : typeof r}${r && r.constructor ? "/" + r.constructor.name : ""}):`, r]);
  }, true);

  // ---- workers ----
  const OrigWorker = window.Worker;
  if (OrigWorker) {
    const W = function (...a) {
      const w = new OrigWorker(...a);
      add("note", [`worker started: ${a[0]}`]);
      w.addEventListener("error", (e) => add("ERROR", [`worker error: ${e.message || "(no message)"} at ${e.filename || "?"}:${e.lineno || 0}`]));
      w.addEventListener("messageerror", () => add("ERROR", ["worker messageerror (could not deserialize a message)"]));
      return w;
    };
    W.prototype = OrigWorker.prototype;
    Object.setPrototypeOf(W, OrigWorker);
    window.Worker = W;
  }

  // ---- WebCodecs (main thread) ----
  for (const name of ["VideoDecoder", "AudioDecoder"]) {
    const Orig = window[name];
    if (!Orig) continue;
    const P = function (init) {
      const userErr = init && init.error;
      const d = new Orig({ ...init, error: (err) => { add("ERROR", [`${name} error:`, err]); userErr && userErr(err); } });
      const cfg = d.configure.bind(d);
      d.configure = (c) => {
        add("note", [`${name}.configure`, { ...c, description: c && c.description ? `(${c.description.byteLength} bytes)` : undefined }]);
        try { return cfg(c); } catch (err) { add("ERROR", [`${name}.configure threw:`, err]); throw err; }
      };
      return d;
    };
    P.prototype = Orig.prototype;
    Object.setPrototypeOf(P, Orig);
    window[name] = P;
  }

  // ---- what this browser supports ----
  async function env() {
    const has = (o, k) => { try { return k in o; } catch { return false; } };
    const out = [
      `URL: ${location.pathname}${location.search}`,
      `UA: ${navigator.userAgent}`,
      `touch points: ${navigator.maxTouchPoints}, screen ${screen.width}x${screen.height} @${devicePixelRatio}x`,
      `secure context: ${window.isSecureContext}, crossOriginIsolated: ${window.crossOriginIsolated}`,
      `VideoDecoder: ${has(window, "VideoDecoder")}, AudioDecoder: ${has(window, "AudioDecoder")}, VideoFrame: ${has(window, "VideoFrame")}`,
      `MediaStreamTrackGenerator: ${has(window, "MediaStreamTrackGenerator")}, VideoTrackGenerator: ${has(window, "VideoTrackGenerator")}, MediaStreamTrackProcessor: ${has(window, "MediaStreamTrackProcessor")}`,
      `MediaSource: ${has(window, "MediaSource")}, ManagedMediaSource: ${has(window, "ManagedMediaSource")}`,
      `OffscreenCanvas: ${has(window, "OffscreenCanvas")}, OffscreenCanvasRenderingContext2D: ${has(window, "OffscreenCanvasRenderingContext2D")}, WebGL2: ${!!document.createElement("canvas").getContext("webgl2")}`,
      `AudioContext: ${has(window, "AudioContext") || has(window, "webkitAudioContext")}, AudioWorklet: ${has(window, "AudioWorkletNode")}, WebAssembly: ${has(window, "WebAssembly")}`,
      `RTCPeerConnection: ${has(window, "RTCPeerConnection")}`,
    ];
    try { out.push(`settings: ${localStorage.getItem("mlSettings")}`); } catch {}
    if (window.VideoDecoder && VideoDecoder.isConfigSupported) {
      const codecs = { "H264 (avc1.640033)": "avc1.640033", "H264 baseline (avc1.42E01E)": "avc1.42E01E", "HEVC Main": "hvc1.1.6.L153.B0", "HEVC Main10": "hvc1.2.4.L153.B0", "AV1 Main8": "av01.0.08M.08" };
      for (const [label, codec] of Object.entries(codecs)) {
        for (const hw of ["no-preference", "prefer-hardware"]) {
          try {
            const r = await VideoDecoder.isConfigSupported({ codec, hardwareAcceleration: hw });
            out.push(`decode ${label} [${hw}]: ${r.supported}`);
          } catch (err) { out.push(`decode ${label} [${hw}]: threw ${str(err)}`); }
        }
      }
    }
    // worker-only APIs (Safari only has VideoTrackGenerator inside workers)
    try {
      const src = `postMessage({VideoTrackGenerator:"VideoTrackGenerator" in self,MediaStreamTrackProcessor:"MediaStreamTrackProcessor" in self,VideoDecoder:"VideoDecoder" in self,OffscreenCanvas:"OffscreenCanvas" in self,OffscreenCanvasRenderingContext2D:"OffscreenCanvasRenderingContext2D" in self})`;
      const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
      const w = new OrigWorker(url);
      const r = await new Promise((res) => { w.onmessage = (e) => res(JSON.stringify(e.data)); w.onerror = (e) => res("worker failed: " + e.message); setTimeout(() => res("worker timed out"), 3000); });
      w.terminate(); URL.revokeObjectURL(url);
      out.push(`in a worker: ${r}`);
    } catch (err) { out.push(`worker probe threw: ${str(err)}`); }
    return out.join("\n");
  }
  let envText = "(still checking…)";
  env().then((t) => { envText = t; }, (e) => { envText = "env check failed: " + str(e); });

  // ---- viewer ----
  function show() {
    let box = document.getElementById("mlx-debuglog");
    if (box) box.remove();
    box = document.createElement("div");
    box.id = "mlx-debuglog";
    box.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.94);color:#ddd;display:flex;flex-direction:column;font:12px/1.4 ui-monospace,Menlo,Consolas,monospace;pointer-events:auto";
    const bar = document.createElement("div");
    bar.style.cssText = "display:flex;gap:8px;padding:10px;border-bottom:1px solid #333;flex:none;align-items:center";
    const btn = (label, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = label;
      b.style.cssText = "font:600 14px system-ui;padding:8px 14px;border-radius:8px;border:0;background:#fff;color:#000";
      b.addEventListener("click", (e) => { e.stopPropagation(); fn(b); });
      bar.appendChild(b); return b;
    };
    const text = () => `== Moonlight debug log ==\n${envText}\n\n== log ==\n${lines.join("\n")}`;
    const pre = document.createElement("pre");
    pre.style.cssText = "margin:0;padding:10px;overflow:auto;flex:1;white-space:pre-wrap;word-break:break-word;-webkit-user-select:text;user-select:text";
    pre.textContent = text();
    btn("Copy", async (b) => {
      try { await navigator.clipboard.writeText(text()); b.textContent = "Copied"; }
      catch {
        const r = document.createRange(); r.selectNodeContents(pre);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        b.textContent = "Selected — use Copy";
      }
    });
    btn("Refresh", () => { pre.textContent = text(); });
    btn("Close", () => box.remove());
    for (const t of ["pointerdown", "mousedown", "touchstart", "touchend", "touchmove", "keydown", "wheel", "contextmenu"])
      box.addEventListener(t, (e) => e.stopPropagation());
    box.append(bar, pre);
    document.body.appendChild(box);
  }
  window.mlxShowDebugLog = show;
  if (/[?&]debuglog\b/.test(location.search)) addEventListener("load", () => setTimeout(show, 4000));
})();
