// Upload a photo or video, draw it with characters, animate it, save as JPEG or video.
// Everything stays in the browser. The art has its own fixed resolution, so phones and
// computers get the same sharp picture.
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const canvas = $("art"), ctx = canvas.getContext("2d"), bar = $("bar"), toast = $("toast");
  const RAMP = " .,:;-=+*?%S#&8@";
  const REVEAL = 3.6, VIDEO_SECONDS = 8, BG = "#07070a";
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let photo = null, art = null, cells = [], cw = 0, ch = 0;
  let start = 0, busy = false, toastTimer;
  let video = null, vid = null, audio = null;       // set while a video is loaded
  const MAX_SECONDS = 60;
  let mosaic = null, mosaicInput = null;            // set while a mosaic is shown

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
  const rand = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const make = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

  function say(text, ms) {
    clearTimeout(toastTimer);
    toast.textContent = text; toast.hidden = !text;
    if (ms) toastTimer = setTimeout(() => say(""), ms);
  }

  // Stretch the tones and sharpen edges so faces stay readable as characters.
  function enhance(c) {
    const g = c.getContext("2d"), w = c.width, h = c.height;
    const data = g.getImageData(0, 0, w, h), p = data.data;
    const hist = new Array(256).fill(0);
    const lum = (i) => (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000;
    for (let i = 0; i < p.length; i += 4) hist[lum(i) | 0]++;
    const at = (q) => { let n = 0; for (let v = 0; v < 256; v++) { n += hist[v]; if (n >= q * w * h) return v; } return 255; };
    const lo = at(0.01), hi = Math.max(at(0.99), lo + 40);

    const soft = make(w, h), sg = soft.getContext("2d");
    const tiny = make(Math.max(1, w >> 3), Math.max(1, h >> 3));
    tiny.getContext("2d").drawImage(c, 0, 0, tiny.width, tiny.height);
    sg.imageSmoothingQuality = "high";
    sg.drawImage(tiny, 0, 0, w, h);
    const b = sg.getImageData(0, 0, w, h).data;

    for (let i = 0; i < p.length; i += 4) {
      for (let k = 0; k < 3; k++) {
        const sharp = p[i + k] + (p[i + k] - b[i + k]) * 0.45;      // local contrast
        const v = clamp((sharp - lo) / (hi - lo), 0, 1);
        p[i + k] = 255 * Math.pow(v, 0.85);
      }
    }
    g.putImageData(data, 0, 0);
  }

  function tint(r, g, b, l, style) {
    if (style === "mono") return [l, l, l];
    if (style === "matrix") return [l * 0.25, l, l * 0.4];
    if (style === "gold") return [l, l * 0.78, l * 0.38];
    return [r, g, b];
  }

  // Draw the finished picture once; the animation then moves pieces of it around.
  // Timing and starting positions for every animation.
  function prepareCells(colsN, rowsN, W, H) {
    for (const q of cells) {
      const n = rand(q.c, q.r), m = rand(q.r + 9, q.c);
      q.n = n;
      q.fromX = rand(q.c + 3, q.r) * W; q.fromY = rand(q.r + 5, q.c) * H;
      q.rain = rand(q.c, 1) * 0.45 + (1 - q.r / rowsN) * 0.4 + n * 0.08;
      q.bloom = Math.hypot(q.c / colsN - 0.5, q.r / rowsN - 0.4) * 1.1 + m * 0.12;
      q.type = (q.r * colsN + q.c) / (rowsN * colsN);
    }
  }

  // ---------- Video: redraw every frame, so letters are stamped from a ready-made strip ----------
  function setupVideo() {
    const k = 1280 / Math.max(video.videoWidth, video.videoHeight);
    const W = Math.round(video.videoWidth * k / 2) * 2, H = Math.round(video.videoHeight * k / 2) * 2;
    const base = Math.round(Number($("detail").value) * 0.75);
    const cols = W >= H ? Math.round(base * 1.35) : base;
    cw = W / cols;
    const rows = Math.max(1, Math.round(H / (cw * 1.5)));
    ch = H / rows;
    canvas.width = W; canvas.height = H;
    art = make(W, H);

    const gw = Math.ceil(cw), gh = Math.ceil(ch), atlas = make(gw * RAMP.length, gh);
    const g = atlas.getContext("2d");
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `bold ${Math.min(ch * 1.05, cw * 1.75)}px ui-monospace, Menlo, Consolas, monospace`;
    for (let i = 0; i < RAMP.length; i++) g.fillText(RAMP[i], gw * i + gw / 2, gh / 2);

    const small = make(cols, rows);
    vid = { atlas, gw, gh, cols, rows, small, sg: small.getContext("2d", { willReadFrequently: true }),
            colour: make(cols, rows), letters: make(W, H) };
    cells = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ x: c * cw, y: r * ch, c, r });
    prepareCells(cols, rows, W, H);
    paintVideo();
  }

  function paintVideo() {
    if (!vid || video.readyState < 2) return;
    const { atlas, gw, gh, cols, rows, small, sg, colour, letters } = vid;
    const W = art.width, H = art.height, style = $("style").value;
    sg.drawImage(video, 0, 0, cols, rows);
    const px = sg.getImageData(0, 0, cols, rows).data;
    const cg = colour.getContext("2d"), out = cg.createImageData(cols, rows);
    const lg = letters.getContext("2d");
    lg.globalCompositeOperation = "source-over"; lg.clearRect(0, 0, W, H);
    for (let i = 0, j = 0; i < cols * rows; i++, j += 4) {
      const R = px[j], G = px[j + 1], B = px[j + 2];
      const l = (R * 299 + G * 587 + B * 114) / 1000;
      const [tr, tg, tb] = tint(R, G, B, l, style);
      out.data[j] = tr * 1.3 + 26; out.data[j + 1] = tg * 1.3 + 26; out.data[j + 2] = tb * 1.3 + 26; out.data[j + 3] = 255;
      const k = Math.round(clamp((l - 12) / 225, 0, 1) * (RAMP.length - 1));
      if (k) lg.drawImage(atlas, k * gw, 0, gw, gh, (i % cols) * cw, Math.floor(i / cols) * ch, gw, gh);
    }
    cg.putImageData(out, 0, 0);
    lg.globalCompositeOperation = "source-in";        // colour the white letters
    lg.imageSmoothingEnabled = false;
    lg.drawImage(colour, 0, 0, W, H);

    const a = art.getContext("2d");
    a.globalCompositeOperation = "source-over"; a.globalAlpha = 1;
    a.fillStyle = BG; a.fillRect(0, 0, W, H);
    a.globalAlpha = 0.42;
    if (style === "color") a.drawImage(video, 0, 0, W, H);
    else a.drawImage(colour, 0, 0, W, H);
    a.globalAlpha = 1;
    a.drawImage(letters, 0, 0);
  }

  function build() {
    if (mosaicInput) {
      const across = { 110: 40, 160: 56, 220: 72 }[$("detail").value];
      mosaic = window.Mosaic.create(mosaicInput.main, mosaicInput.thumbs, across, mosaicInput.options);
      canvas.width = mosaic.width; canvas.height = mosaic.height;
      art = mosaic.full;
      return;
    }
    if (video) return setupVideo();
    if (!photo) return;
    const style = $("style").value;
    const k = 1600 / Math.max(photo.naturalWidth, photo.naturalHeight);
    const cols = Number($("detail").value);
    const W = Math.round(photo.naturalWidth * k / 2) * 2, H = Math.round(photo.naturalHeight * k / 2) * 2;
    const acrossShort = W >= H ? Math.round(cols * 1.35) : cols;
    cw = W / acrossShort;
    const rows = Math.max(1, Math.round(H / (cw * 1.5)));
    ch = H / rows;

    const work = make(W, H), wg = work.getContext("2d", { willReadFrequently: true });
    wg.imageSmoothingQuality = "high";
    wg.drawImage(photo, 0, 0, W, H);
    enhance(work);

    const small = make(acrossShort, rows), sg = small.getContext("2d", { willReadFrequently: true });
    sg.imageSmoothingQuality = "high";
    sg.drawImage(work, 0, 0, acrossShort, rows);
    const px = sg.getImageData(0, 0, acrossShort, rows).data;

    canvas.width = W; canvas.height = H;
    art = make(W, H);
    const a = art.getContext("2d");
    a.fillStyle = BG; a.fillRect(0, 0, W, H);

    // A soft copy of the photo underneath keeps the likeness clear between the letters.
    a.globalAlpha = 0.42;
    if (style === "color") a.drawImage(work, 0, 0);
    else {
      a.filter = "grayscale(1)"; a.drawImage(work, 0, 0); a.filter = "none";
      if (style !== "mono") {
        a.globalAlpha = 1; a.globalCompositeOperation = "multiply";
        a.fillStyle = style === "matrix" ? "#40ff66" : "#ffc761"; a.fillRect(0, 0, W, H);
        a.globalCompositeOperation = "source-over";
      }
    }
    a.globalAlpha = 1;

    a.font = `bold ${Math.min(ch * 1.05, cw * 1.75)}px ui-monospace, Menlo, Consolas, monospace`;
    a.textAlign = "center"; a.textBaseline = "middle";
    cells = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < acrossShort; c++) {
        const i = (r * acrossShort + c) * 4, R = px[i], G = px[i + 1], B = px[i + 2];
        const l = (R * 299 + G * 587 + B * 114) / 1000;
        const glyph = RAMP[Math.round(clamp(l / 255, 0, 1) * (RAMP.length - 1))];
        const x = c * cw, y = r * ch;
        cells.push({ x, y, c, r });
        if (glyph === " ") continue;
        const [tr, tg, tb] = tint(R, G, B, l, style);
        const lift = 1.25, add = 22;
        a.fillStyle = `rgb(${Math.min(255, tr * lift + add) | 0},${Math.min(255, tg * lift + add) | 0},${Math.min(255, tb * lift + add) | 0})`;
        a.fillText(glyph, x + cw / 2, y + ch / 2);
      }
    }
    const rowsN = rows, colsN = acrossShort;
    prepareCells(colsN, rowsN, W, H);
  }

  const piece = (q, x, y, alpha, size) => {
    ctx.globalAlpha = alpha;
    ctx.drawImage(art, q.x, q.y, cw, ch, x - (cw * (size - 1)) / 2, y - (ch * (size - 1)) / 2, cw * size + 0.6, ch * size + 0.6);
  };

  // t = seconds since the animation began. After REVEAL the picture is complete.
  function render(t, lively = true) {
    if (!art) return;
    const W = canvas.width, H = canvas.height, mode = $("anim").value;
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    if (t >= REVEAL) ctx.drawImage(art, 0, 0);
    else {
      ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
      const u = t / REVEAL;
      for (const q of cells) {
        if (mode === "assemble") {
          const p = ease((u - q.n * 0.35) / 0.65);
          if (p <= 0) continue;
          piece(q, q.fromX + (q.x - q.fromX) * p, q.fromY + (q.y - q.fromY) * p, p, 1 + (1 - p) * 1.4);
        } else if (mode === "rain") {
          const p = ease((u - q.rain) / 0.2);
          if (p <= 0) continue;
          piece(q, q.x, q.y - (1 - p) * H * 0.3, p, 1);
          if (p < 0.85) { ctx.fillStyle = "#7dffa0"; ctx.globalAlpha = (0.85 - p) * 0.8; ctx.fillRect(q.x + cw * 0.3, q.y - (1 - p) * H * 0.3, cw * 0.4, ch * 0.8); }
        } else if (mode === "bloom") {
          const p = ease((u - q.bloom) / 0.22);
          if (p > 0) piece(q, q.x, q.y, p, 1 + Math.sin(p * Math.PI) * 0.9);
        } else {
          const p = (u - q.type * 0.95) / 0.02;
          if (p > 0) piece(q, q.x, q.y, Math.min(1, p), 1);
          if (p > 0 && p < 1) { ctx.globalAlpha = 1; ctx.fillStyle = "#fff"; ctx.fillRect(q.x, q.y, cw * 2, ch); }
        }
      }
    }
    ctx.globalAlpha = 1;
    if (video || !lively || still || t < REVEAL) return;   // videos already move

    // Alive afterwards: a slow band of light, a gentle wave and a few twinkles.
    const s = t - REVEAL;
    const bandY = ((s % 4.5) / 3) * (H * 1.4) - H * 0.2;
    for (let y = Math.max(0, bandY - 90); y < Math.min(H, bandY + 90); y += 6) {
      const f = 1 - Math.abs(y - bandY) / 90;
      const shift = Math.sin(y * 0.03 + s * 5) * 5 * f;
      ctx.drawImage(art, 0, y, W, 6, shift, y, W, 6);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.3 * f;
      ctx.drawImage(art, 0, y, W, 6, shift, y, W, 6);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    }
    ctx.globalCompositeOperation = "lighter";
    const tick = Math.floor(s * 8);
    for (let i = 0; i < 24; i++) {
      const q = cells[Math.floor(rand(tick, i) * cells.length)];
      piece(q, q.x, q.y, 0.45, 1.5);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
  }

  let recording = null;
  function loop(now) {
    requestAnimationFrame(loop);
    if (!art) return;
    if (video) paintVideo();
    if (mosaic) mosaic.render(ctx, still ? window.Mosaic.SECONDS - 0.3 : (now - start) / 1000 % (window.Mosaic.SECONDS + 2));
    else render((now - start) / 1000);
    if (recording) recording((now - start) / 1000);
  }
  requestAnimationFrame(loop);
  const replay = () => {
    start = performance.now();
    if (video) { video.currentTime = 0; video.play().catch(() => {}); }
  };

  function closeVideo() {
    if (!video) return;
    video.pause(); URL.revokeObjectURL(video.src);
    video.removeAttribute("src"); video.load();
    video = vid = audio = null;
  }

  function shown() {
    $("welcome").hidden = true; canvas.hidden = false; bar.hidden = false;
    build(); replay();
  }

  function closeMosaic() {
    mosaic = mosaicInput = null;
    document.body.classList.remove("mosaic");
  }

  // ---------- Photo mosaic set-up ----------
  let mainImage = null, thumbs = [], reading = false;
  const status = () => {
    $("mosaic-status").textContent = (mainImage ? "Main photo ready. " : "No main photo yet. ") + thumbs.length + " memory photos.";
    $("mosaic-make").disabled = reading || !mainImage || !thumbs.length;
  };
  $("mosaic-open").addEventListener("click", () => { $("mosaic-setup").hidden = false; $("mosaic-open").hidden = true; });
  $("mosaic-main").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    mainImage = await window.Mosaic.loadImage(file);
    status();
    if (!mainImage) say("That photo could not be opened. Please use a JPG or PNG.", 5000);
  });
  $("mosaic-memories").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files).slice(0, 400);
    reading = true; thumbs = [];
    for (let i = 0; i < files.length; i++) {
      const img = await window.Mosaic.loadImage(files[i]);
      if (img) thumbs.push(window.Mosaic.thumb(img));
      $("mosaic-status").textContent = "Reading photo " + (i + 1) + " of " + files.length + "…";
    }
    reading = false;
    status();
  });
  $("mosaic-make").addEventListener("click", () => {
    say("Building your mosaic…");
    setTimeout(() => {
      closeVideo(); photo = null;
      mosaicInput = { main: mainImage, thumbs, options: {
        title: $("mosaic-title").value.trim(), line: $("mosaic-line").value.trim(),
        sign: $("mosaic-sign").value.trim(), sepia: $("mosaic-sepia").checked } };
      document.body.classList.add("mosaic");
      shown(); say("");
    }, 60);
  });

  function openVideo(file) {
    const v = document.createElement("video");
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = "auto";
    say("Loading your video…");
    v.onloadeddata = () => {
      v.onloadeddata = null;
      closeVideo(); closeMosaic(); photo = null; video = v; shown();
      say(v.duration > MAX_SECONDS ? "Long video: the download keeps the first " + MAX_SECONDS + " seconds." : "", 6000);
    };
    v.onerror = () => { URL.revokeObjectURL(v.src); say("This video could not be opened. Please use an MP4 or WebM file.", 6000); };
    v.src = URL.createObjectURL(file);
    v.load();
  }

  function open(file) {
    if (busy || !file) return;
    if (file.type.startsWith("video/")) return openVideo(file);
    const url = URL.createObjectURL(file), img = new Image();
    say("Drawing your photo…");
    img.onload = () => {
      closeVideo(); closeMosaic(); photo = img; shown(); say("");
      URL.revokeObjectURL(url);
    };
    img.onerror = () => { URL.revokeObjectURL(url); say("This file could not be opened. Please use a JPG or PNG photo.", 6000); };
    img.src = url;
  }

  document.querySelectorAll(".picker").forEach((input) =>
    input.addEventListener("change", () => { open(input.files[0]); input.value = ""; }));
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); open(e.dataTransfer.files[0]); });
  ["style", "detail"].forEach((id) => $(id).addEventListener("change", () => { build(); replay(); }));
  $("anim").addEventListener("change", replay);
  $("replay").addEventListener("click", replay);

  function save(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  function lock(on) {
    busy = on;
    bar.querySelectorAll("button, input, select").forEach((el) => { el.disabled = on; });
  }

  $("jpeg").addEventListener("click", () => {
    lock(true);
    const out = make(canvas.width, canvas.height);
    out.width = art.width; out.height = art.height;
    out.getContext("2d").drawImage(art, 0, 0);       // the finished picture, without motion
    out.toBlob((blob) => { save(blob, "ascii-art.jpg"); lock(false); say("JPEG saved.", 3000); }, "image/jpeg", 0.93);
  });

  const TYPES = ["video/mp4;codecs=avc1.4D401F", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const type = window.MediaRecorder && canvas.captureStream ? TYPES.find((t) => MediaRecorder.isTypeSupported(t)) : null;
  if (!type) $("video").hidden = true;
  else if (!type.startsWith("video/mp4")) $("video").textContent = "Download video (WebM)";

  $("video").addEventListener("click", async () => {
    lock(true);
    const k = Math.min(1, 1280 / Math.max(canvas.width, canvas.height));
    const out = make(Math.round(canvas.width * k / 2) * 2, Math.round(canvas.height * k / 2) * 2);
    const g = out.getContext("2d");
    const clip = video;
    let seconds = mosaic ? window.Mosaic.SECONDS : VIDEO_SECONDS;
    const stream = () => out.captureStream(30);
    let tracks;
    if (clip) {
      seconds = Math.min(Number.isFinite(clip.duration) ? clip.duration : MAX_SECONDS, MAX_SECONDS);
      clip.pause(); clip.loop = false;
      // Keep the sound: route it into the recording (and to the speakers).
      try {
        if (!audio) {
          const ac = new AudioContext(), source = ac.createMediaElementSource(clip), dest = ac.createMediaStreamDestination();
          source.connect(dest); source.connect(ac.destination);
          audio = { ac, dest };
        }
        await audio.ac.resume();
        clip.muted = false;
      } catch (e) { audio = null; }
      if (clip.currentTime > 0) await new Promise((done) => { clip.onseeked = done; clip.currentTime = 0; });
      clip.onseeked = null;
      tracks = stream();
      if (audio) audio.dest.stream.getAudioTracks().forEach((t) => tracks.addTrack(t));
      start = performance.now();
      try { await clip.play(); } catch (e) { clip.muted = true; await clip.play(); }
      paintVideo();
    } else {
      replay();
      tracks = stream();
    }
    if (mosaic) mosaic.render(ctx, 0); else render(0);
    g.drawImage(canvas, 0, 0, out.width, out.height);
    const rec = new MediaRecorder(tracks, { mimeType: type, videoBitsPerSecond: 10000000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const ext = type.startsWith("video/mp4") ? "mp4" : "webm";
      save(new Blob(chunks, { type: "video/" + ext }), "ascii-art." + ext);
      if (clip) { clip.muted = true; clip.loop = true; clip.play().catch(() => {}); }
      lock(false); say("Video saved.", 3000);
    };
    rec.start(500);
    recording = (t) => {
      g.drawImage(canvas, 0, 0, out.width, out.height);
      const done = clip ? clip.currentTime : t;
      say("Recording " + Math.max(1, Math.ceil(seconds - done)) + "s… keep this tab open");
      if (done >= seconds || (clip && clip.ended)) { recording = null; rec.stop(); }
    };
  });
})();
