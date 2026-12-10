"use strict";
// Canvas renderer for the bundled portraits and food cutouts.
(() => {
  const { foods, portraits } = window.FOODFACE_CATALOG;
  const maskPaths = window.FOODFACE_PATHS;
  const assets = new Map();
  const portraitLayers = new Map();

  const originalUrl = (id) => `assets/web/portraits/${id}-original.webp`;
  const foodThumbnailUrl = (id) => `assets/web/food-thumbnails/${id}.webp`;

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Could not load ${url}`));
      image.src = url;
    });
  }

  function loadWithFallback(url, fallback) {
    return loadImage(url)
      .catch(() => loadImage(fallback));
  }

  function createCanvas(width, height, options) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext("2d", options);
  }

  async function loadFood(id) {
    const image = await loadWithFallback(`assets/web/foods/${id}.webp`, `assets/foods/${id}.png`);
    const w = image.naturalWidth;
    const h = image.naturalHeight;
    // The web asset is already cropped. Keep only its alpha channel for hit tests.
    const context = createCanvas(w, h, { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const rgba = context.getImageData(0, 0, w, h).data;
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
    let box = { x: 0, y: 0, w, h };
    if (image.src.endsWith(".png")) {
      // Match the precropped WebP geometry when using an original PNG.
      let left = w, top = h, right = -1, bottom = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (alpha[y * w + x] <= 64) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
      const x = Math.max(0, left - 2);
      const y = Math.max(0, top - 2);
      box = { x, y, w: Math.min(w, right + 3) - x, h: Math.min(h, bottom + 3) - y };
    }
    assets.set(id, { image, box, alpha, sourceWidth: w });
  }

  function dimensions(item, width) {
    const { box } = assets.get(item.id);
    const longest = item.size * width;
    return {
      w: (longest * box.w) / Math.max(box.w, box.h),
      h: (longest * box.h) / Math.max(box.w, box.h),
    };
  }
  function imageToCanvas(g, item, width, height) {
    const a = assets.get(item.id);
    if (!a) return;
    const { w, h } = dimensions(item, width);
    g.save();
    g.translate(item.x * width, item.y * height);
    g.rotate((item.angle * Math.PI) / 180);
    // Reflect around the food's center in its own axes before rotation.
    if (item.flipX || item.flipY) g.scale(item.flipX ? -1 : 1, item.flipY ? -1 : 1);
    g.drawImage(
      a.image,
      a.box.x,
      a.box.y,
      a.box.w,
      a.box.h,
      -w / 2,
      -h / 2,
      w,
      h,
    );
    g.restore();
  }
  function backdropPatch(id, portrait, face, plate) {
    const { w, h } = portrait;
    const b = createCanvas(w, h);
    const m = createCanvas(w, h);
    // A broad feathered region removes the old ear-shaped boundary itself.
    m.filter = "blur(14px)";
    m.fill(new Path2D(maskPaths[id].backdrop));
    m.filter = "none";
    m.fill(face);
    m.globalCompositeOperation = "destination-in";
    m.fill(new Path2D(maskPaths[id].bodyBoundary));
    b.drawImage(plate, 0, 0, w, h);
    // Extend clean backdrop through the neck opening; never sample the
    // generated collar, whose boundary may differ from the original collar.
    const e = createCanvas(w, h);
    e.drawImage(plate, 0, plate.naturalHeight * 0.38,
      plate.naturalWidth, plate.naturalHeight * 0.16,
      0, 440, w, 270);
    e.globalCompositeOperation = "destination-in";
    const fade = e.createLinearGradient(0, 440, 0, 480);
    fade.addColorStop(0, "transparent"); fade.addColorStop(1, "black");
    e.fillStyle = fade;
    e.fillRect(0, 440, w, 270);
    b.drawImage(e.canvas, 0, 0);
    b.globalCompositeOperation = "destination-in";
    b.drawImage(m.canvas, 0, 0);
    return b.canvas;
  }

  async function loadPortrait(id) {
    const portrait = portraits[id];
    const { w: width, h: height } = portrait;
    const [original, fill] = await Promise.all([
      loadWithFallback(originalUrl(id), `assets/portraits/${portrait.original || id + "-original.png"}`),
      loadWithFallback(
        `assets/web/portraits/${id}-fill.webp`,
        `assets/portraits/${portrait.cleanPlate || (id === "euro" ? "euro-background.png" : id + "-face-fill.png")}`,
      ),
    ]);
    const face = new Path2D(maskPaths[id].face);
    const base = createCanvas(width, height);
    base.drawImage(original, 0, 0, width, height);
    if (portrait.cleanPlate) {
      base.drawImage(backdropPatch(id, portrait, face, fill), 0, 0);
    } else {
      base.save();
      base.clip(face);
      if (id === "euro") base.filter = "saturate(0.25) brightness(0.8)";
      if (portrait.fillSample) {
        const [x, y, w, h] = portrait.fillSample;
        const { naturalWidth, naturalHeight } = fill;
        base.drawImage(fill, x * naturalWidth, y * naturalHeight,
          w * naturalWidth, h * naturalHeight, ...portrait.faceBounds);
      } else {
        base.drawImage(fill, 0, 0, width, height);
      }
      base.restore();
    }

    // Cache the original hair and headwear above the food. Clothing stays below.
    const foreground = createCanvas(width, height);
    const { foreground: hair, hat } = maskPaths[id];
    foreground.clip(new Path2D(hair || hat));
    foreground.drawImage(original, 0, 0, width, height);
    portraitLayers.set(id, { original, base: base.canvas, foreground: foreground.canvas });
  }

  async function prepareAssets() {
    const results = await Promise.allSettled([
      ...Object.keys(portraits).filter(id => !portraits[id].hidden).map(loadPortrait),
      ...foods.map(({ id }) => loadFood(id)),
    ]);
    for (const result of results) {
      if (result.status === "rejected") console.error(result.reason);
    }
  }

  function drawScene(context, id, items) {
    const { w: width, h: height } = portraits[id];
    const layers = portraitLayers.get(id);
    if (!layers) return;
    context.clearRect(0, 0, width, height);
    context.drawImage(layers.base, 0, 0);
    for (const item of items) imageToCanvas(context, item, width, height);
    context.drawImage(layers.foreground, 0, 0);
  }

  window.FOODFACE_RENDERER = {
    assets,
    dimensions,
    drawScene,
    foodThumbnailUrl,
    getOriginal: (id) => portraitLayers.get(id)?.original,
    ready: prepareAssets(),
  };
})();
