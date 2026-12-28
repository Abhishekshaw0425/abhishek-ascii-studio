// Upload a photo, show it as ASCII art, save it as JPEG or video. Everything stays in the browser.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const canvas = $("portrait"), toast = $("toast"), bar = $("bar");
  const VIDEO_SECONDS = 8, SETTLE_MS = 5500;
  let readyAt = 0, busy = false, toastTimer;

  function say(text, ms) {
    clearTimeout(toastTimer);
    toast.textContent = text; toast.hidden = !text;
    if (ms) toastTimer = setTimeout(() => say(""), ms);
  }

  // Shrink large photos and lift the shadows so dark areas still show up as characters.
  function prepare(img) {
    const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, c.width, c.height);
    const data = g.getImageData(0, 0, c.width, c.height), p = data.data;
    const lut = new Uint8ClampedArray(256).map((_, v) => 255 * Math.pow(v / 255, 0.75));
    for (let i = 0; i < p.length; i += 4) { p[i] = lut[p[i]]; p[i + 1] = lut[p[i + 1]]; p[i + 2] = lut[p[i + 2]]; }
    g.putImageData(data, 0, 0);
    return c.toDataURL("image/png");
  }

  function open(file) {
    if (busy || !file) return;
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      window.ASCII.load(prepare(img));
      URL.revokeObjectURL(url);
      $("welcome").hidden = true; bar.hidden = false;
      readyAt = performance.now() + SETTLE_MS;
      say("");
    };
    img.onerror = () => { URL.revokeObjectURL(url); say("This file could not be opened. Please use a JPG or PNG photo.", 6000); };
    img.src = url;
  }

  document.querySelectorAll(".picker").forEach((input) =>
    input.addEventListener("change", () => { open(input.files[0]); input.value = ""; }));
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); open(e.dataTransfer.files[0]); });

  // The part of the screen the picture occupies, copied onto its own canvas (even sizes for video).
  function makeCopy(longSide) {
    const r = window.ASCII.rect(), dpr = canvas.width / window.innerWidth;
    const k = Math.min(1, longSide / (Math.max(r.w, r.h) * dpr));
    const out = document.createElement("canvas");
    out.width = Math.round(r.w * dpr * k / 2) * 2; out.height = Math.round(r.h * dpr * k / 2) * 2;
    const g = out.getContext("2d");
    const draw = () => g.drawImage(canvas, r.x * dpr, r.y * dpr, r.w * dpr, r.h * dpr, 0, 0, out.width, out.height);
    draw();
    return { out, draw };
  }

  function save(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  function lock(on) {
    busy = on;
    bar.querySelectorAll("button, input").forEach((el) => { el.disabled = on; });
  }

  $("jpeg").addEventListener("click", () => {
    lock(true);
    say("Preparing your JPEG…");
    setTimeout(() => {
      makeCopy(2000).out.toBlob((blob) => {
        save(blob, "ascii-art.jpg"); lock(false); say("JPEG saved.", 3000);
      }, "image/jpeg", 0.92);
    }, Math.max(0, readyAt - performance.now()));
  });

  const TYPES = ["video/mp4;codecs=avc1.4D401F", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const type = window.MediaRecorder && canvas.captureStream ? TYPES.find((t) => MediaRecorder.isTypeSupported(t)) : null;
  if (!type) $("video").hidden = true;
  else if (!type.startsWith("video/mp4")) $("video").textContent = "Download video (WebM)";

  $("video").addEventListener("click", () => {
    lock(true);
    window.ASCII.restart();                    // the video starts with the reveal animation
    readyAt = performance.now() + SETTLE_MS;
    const { out, draw } = makeCopy(1280);
    const rec = new MediaRecorder(out.captureStream(30), { mimeType: type, videoBitsPerSecond: 8000000 });
    const chunks = [], start = performance.now();
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const ext = type.startsWith("video/mp4") ? "mp4" : "webm";
      save(new Blob(chunks, { type: "video/" + ext }), "ascii-art." + ext);
      lock(false); say("Video saved.", 3000);
    };
    rec.start(500);
    (function tick(now) {
      const t = ((now || performance.now()) - start) / 1000;
      if (t >= VIDEO_SECONDS) { rec.stop(); return; }
      draw();
      say("Recording " + Math.max(1, Math.ceil(VIDEO_SECONDS - t)) + "s… keep this tab open");
      requestAnimationFrame(tick);
    })();
  });
})();
