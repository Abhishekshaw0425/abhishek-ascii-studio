// Photo mosaic: one main photo built out of many small "memory" photos.
// Used by studio.js. Everything stays in the browser.
window.Mosaic = (function () {
  "use strict";
  const THUMB = 128, LENGTH = 15;
  const make = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const rand = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

  function loadImage(file) {
    return new Promise((done) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); done(img); };
      img.onerror = () => { URL.revokeObjectURL(url); done(null); };
      img.src = url;
    });
  }

  function average(c) {
    const t = make(8, 8), g = t.getContext("2d", { willReadFrequently: true });
    g.drawImage(c, 0, 0, 8, 8);
    const p = g.getImageData(0, 0, 8, 8).data, sum = [0, 0, 0];
    for (let i = 0; i < p.length; i += 4) { sum[0] += p[i]; sum[1] += p[i + 1]; sum[2] += p[i + 2]; }
    return sum.map((v) => v / 64);
  }

  // Square thumbnail, cropped a little above centre so faces are kept.
  function thumb(img) {
    const c = make(THUMB, THUMB), s = Math.min(img.naturalWidth, img.naturalHeight);
    c.getContext("2d").drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) * 0.35, s, s, 0, 0, THUMB, THUMB);
    return { image: c, avg: average(c) };
  }

  // The finished video is a 9:16 reel: picture on top, words and typing code below.
  const RW = 1080, RH = 1920, AH = 1280;
  const MONO = "ui-monospace, Menlo, Consolas, monospace", SERIF = "italic 600 78px Georgia, 'Times New Roman', serif";

  // across = number of small photos across the picture
  function create(main, thumbs, across, options) {
    const warm = options.sepia;
    const aspect = RW / AH;
    const size = Math.floor(2160 / across);
    const cols = across, rows = Math.round(cols / aspect);
    const W = cols * size, H = rows * size;

    // Cover-crop the main photo to the picture area, keeping a little more of the top.
    const k = Math.max(W / main.naturalWidth, H / main.naturalHeight);
    const sw = W / k, sh = H / k;
    const target = make(W, H), tg = target.getContext("2d");
    tg.drawImage(main, (main.naturalWidth - sw) / 2, (main.naturalHeight - sh) * 0.3, sw, sh, 0, 0, W, H);
    if (warm) toSepia(target);
    if (warm) thumbs = thumbs.map((t) => { const c = make(THUMB, THUMB); c.getContext("2d").drawImage(t.image, 0, 0); toSepia(c); return { image: c, avg: average(c) }; });
    const small = make(cols, rows), sg = small.getContext("2d", { willReadFrequently: true });
    sg.imageSmoothingQuality = "high";
    sg.drawImage(target, 0, 0, cols, rows);
    const px = sg.getImageData(0, 0, cols, rows).data;

    // Pick the closest photo for every square, and avoid repeating it next door.
    const used = new Array(thumbs.length).fill(0), tiles = [];
    const order = Array.from({ length: cols * rows }, (_, i) => i).sort((a, b) => rand(a, 1) - rand(b, 1));
    for (const i of order) {
      const c = i % cols, r = (i / cols) | 0;
      const R = px[i * 4], G = px[i * 4 + 1], B = px[i * 4 + 2];
      let best = 0, score = Infinity;
      for (let n = 0; n < thumbs.length; n++) {
        const a = thumbs[n].avg;
        let s = 2 * (a[0] - R) ** 2 + 4 * (a[1] - G) ** 2 + 3 * (a[2] - B) ** 2 + used[n] * 900;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const near = c + dx >= 0 && c + dx < cols && tiles[(r + dy) * cols + c + dx];
          if (near && near.n === n) s += 9000;
        }
        if (s < score) { score = s; best = n; }
      }
      used[best]++;
      tiles[i] = { n: best, c, r, color: `rgb(${R},${G},${B})` };
    }

    // One square: the memory photo, gently coloured to match the main picture.
    function drawTile(g, tile, x, y, s, strength) {
      g.drawImage(thumbs[tile.n].image, x, y, s + 0.5, s + 0.5);
      g.globalAlpha = 0.38 * strength; g.fillStyle = tile.color; g.fillRect(x, y, s + 0.5, s + 0.5);
      g.globalAlpha = 0.36 * strength; g.drawImage(target, tile.c * size, tile.r * size, size, size, x, y, s + 0.5, s + 0.5);
      g.globalAlpha = 1;
    }

    const full = make(W, H), fg = full.getContext("2d");
    for (const tile of tiles) drawTile(fg, tile, tile.c * size, tile.r * size, size, 1);

    // Camera stops: [time, x, y, zoom]. x and y are fractions of the picture; zoom 1 = all of it.
    const near = Math.max(4, cols / 9);
    const STOPS = [[0, .5, .5, 1], [3, .5, .5, 1.06], [4.8, .5, .38, near], [6, .42, .39, near * 1.1],
                   [7.4, .52, .55, near * 0.9], [8.8, .68, .47, near * 1.25], [11.6, .5, .5, 1], [LENGTH, .5, .5, 1.04]];
    function camera(t) {
      let i = 0;
      while (i < STOPS.length - 2 && t >= STOPS[i + 1][0]) i++;
      const a = STOPS[i], b = STOPS[i + 1], p = smooth((t - a[0]) / (b[0] - a[0]));
      return { x: a[1] + (b[1] - a[1]) * p, y: a[2] + (b[2] - a[2]) * p, zoom: a[3] * Math.pow(b[3] / a[3], p) };
    }

    function picture(ctx, t) {
      const cam = camera(t), zoom = (RW / W) * cam.zoom;
      const vw = RW / zoom, vh = AH / zoom;
      const left = clamp(cam.x * W - vw / 2, Math.min(0, W - vw), Math.max(0, W - vw));
      const top = clamp(cam.y * H - vh / 2, Math.min(0, H - vh), Math.max(0, H - vh));
      const s = size * zoom;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, RW, AH); ctx.clip();
      if (s < 34) ctx.drawImage(full, -left * zoom, -top * zoom, W * zoom, H * zoom);
      else {
        const strength = 1 - 0.6 * smooth((s - 34) / 170);
        for (let r = Math.max(0, Math.floor(top / size)); r < Math.min(rows, (top + vh) / size); r++) {
          for (let c = Math.max(0, Math.floor(left / size)); c < Math.min(cols, (left + vw) / size); c++) {
            drawTile(ctx, tiles[r * cols + c], (c * size - left) * zoom, (r * size - top) * zoom, s, strength);
          }
        }
      }
      // Memories drifting past the lens while the camera is close.
      const depth = smooth((cam.zoom - 1.5) / (near - 1.5));
      for (let i = 0; i < 26 && depth > 0; i++) {
        const d = 40 + rand(i, 2) * 150;
        const x = ((rand(i, 3) + t * 0.025 * (rand(i, 4) - 0.5)) % 1) * RW;
        const y = ((rand(i, 5) - t * (0.015 + rand(i, 6) * 0.03) + 2) % 1) * AH;
        ctx.save();
        ctx.translate(x, y); ctx.rotate(Math.sin(t * 0.4 + i) * 0.35);
        ctx.globalAlpha = depth * (0.12 + rand(i, 7) * 0.22);
        ctx.drawImage(thumbs[i % thumbs.length].image, -d / 2, -d / 2, d, d);
        ctx.restore();
      }
      const shade = ctx.createRadialGradient(RW / 2, AH * 0.45, AH * 0.3, RW / 2, AH * 0.5, AH * 0.75);
      shade.addColorStop(0, "rgba(0,0,0,0)"); shade.addColorStop(1, "rgba(8,4,2,.72)");
      ctx.fillStyle = shade; ctx.fillRect(0, 0, RW, AH);
      const fade = ctx.createLinearGradient(0, AH - 240, 0, AH);
      fade.addColorStop(0, "rgba(10,7,6,0)"); fade.addColorStop(1, "#0a0706");
      ctx.fillStyle = fade; ctx.fillRect(0, AH - 240, RW, 240);
      ctx.restore();
    }

    // The typing code box.
    const CODE = ['you = open("favourite.jpg")', "memories = every_photo_of(us)", "camera.look_closer(eyes, smile)",
                  "memories.float_gently()", "camera.pull_back()", "memories.become(you)"];
    const WORD = /("[^"]*")|\b(open|every_photo_of|look_closer|float_gently|pull_back|become)\b|([^"a-z_]+|[a-z_]+)/gi;
    function code(ctx, t) {
      const x = 70, y = 1530, w = RW - 140, h = 310;
      ctx.fillStyle = "#17100d"; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = "#3a2a22"; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
      ctx.font = `24px ${MONO}`; ctx.textBaseline = "middle"; ctx.fillStyle = "#8d776a";
      ctx.textAlign = "left"; ctx.fillText("memories.py", x + 24, y + 30);
      ctx.textAlign = "right"; ctx.fillText(`${(cols * rows).toLocaleString("en-IN")} tiny photos`, x + w - 24, y + 30);
      ctx.textAlign = "left"; ctx.font = `28px ${MONO}`;
      let budget = Math.max(0, (t - 0.6) * 17);
      for (let i = 0; i < CODE.length; i++) {
        const ly = y + 82 + i * 41, shown = CODE[i].slice(0, Math.floor(budget));
        budget -= CODE[i].length;
        if (!shown) break;
        ctx.fillStyle = "#5f4d43"; ctx.fillText(String(i + 1), x + 24, ly);
        let cx = x + 68;
        for (const m of shown.matchAll(WORD)) {
          ctx.fillStyle = m[1] ? "#f2b45a" : m[2] ? "#e98a9b" : "#eadfd6";
          ctx.fillText(m[0], cx, ly); cx += ctx.measureText(m[0]).width;
        }
        if (budget < 0 || i === CODE.length - 1) { if (Math.floor(t * 2) % 2 === 0) { ctx.fillStyle = "#eadfd6"; ctx.fillRect(cx + 4, ly - 16, 14, 32); } break; }
      }
    }

    // Words wrap onto two lines at most.
    function wrap(ctx, text, y, gap) {
      const words = text.split(" ");
      let line = "", lines = [];
      for (const word of words) {
        const next = line ? line + " " + word : word;
        if (ctx.measureText(next).width > RW - 140 && line) { lines.push(line); line = word; } else line = next;
      }
      lines.push(line);
      lines.slice(0, 2).forEach((l, i) => ctx.fillText(l, RW / 2, y + i * gap, RW - 140));
    }

    function render(ctx, t) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#0a0706"; ctx.fillRect(0, 0, RW, RH);
      picture(ctx, t);
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0,0,0,.8)"; ctx.shadowBlur = 18;
      ctx.globalAlpha = smooth(t / 1.5);
      ctx.fillStyle = "#f6ece2"; ctx.font = SERIF; ctx.fillText(options.title, RW / 2, 92, RW - 100);
      ctx.globalAlpha = smooth((t - 1) / 1.5);
      ctx.font = `bold 44px ${MONO}`; wrap(ctx, options.line, 1345, 60);
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
      code(ctx, t);
      ctx.textAlign = "center"; ctx.font = `bold 30px ${MONO}`; ctx.fillStyle = "#cdb9ac";
      ctx.fillText(options.sign, RW / 2, 1882, RW - 100);
      ctx.textAlign = "left";
    }

    // The still picture for the JPEG: everything typed, whole portrait showing.
    const poster = make(RW, RH);
    render(poster.getContext("2d"), LENGTH - 0.3);

    return { width: RW, height: RH, full: poster, render, count: cols * rows };
  }

  function toSepia(c) {
    const g = c.getContext("2d"), data = g.getImageData(0, 0, c.width, c.height), p = data.data;
    for (let i = 0; i < p.length; i += 4) {
      const l = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000;
      const v = clamp((l - 128) * 1.12 + 132, 0, 255);
      p[i] = Math.min(255, v * 1.08 + 6); p[i + 1] = v * 0.93; p[i + 2] = v * 0.76;
    }
    g.putImageData(data, 0, 0);
  }

  return { create, thumb, loadImage, SECONDS: LENGTH };
})();
