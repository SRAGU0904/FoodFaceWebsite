"use strict";
// Canvas renderer for the bundled portraits and food cutouts.
(() => {
  const { portraits } = window.FOODFACE_CATALOG;
  const maskPaths = window.FOODFACE_PATHS;
  const assets = new Map();
  const portraitLayers = new Map();
  const pending = new Map();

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

  function loadOnce(cache, id, prepare) {
    if (cache.has(id)) return Promise.resolve(cache.get(id));
    if (!pending.has(id)) {
      const task = prepare()
        .then((value) => {
          cache.set(id, value);
          return value;
        })
        .finally(() => pending.delete(id));
      pending.set(id, task);
    }
    return pending.get(id);
  }

  function createCanvas(width, height, options) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext("2d", options);
  }

  function loadFood(id) {
    return loadOnce(assets, id, async () => {
      const image = await loadImage(`assets/web/foods/${id}.webp`);
      const w = image.naturalWidth;
      const h = image.naturalHeight;
      // The web asset is already cropped. Keep only its alpha channel for hit tests.
      const context = createCanvas(w, h, { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const rgba = context.getImageData(0, 0, w, h).data;
      const alpha = new Uint8Array(w * h);
      for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
      return { image, box: { x: 0, y: 0, w, h }, alpha };
    });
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

  function loadPortrait(id) {
    return loadOnce(portraitLayers, id, async () => {
      const portrait = portraits[id];
      const { w: width, h: height } = portrait;
      const [original, fill] = await Promise.all([
        loadImage(originalUrl(id)),
        loadImage(`assets/web/portraits/${id}-fill.webp`),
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
      return { base: base.canvas, foreground: foreground.canvas };
    });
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
    assets, dimensions, drawScene, foodThumbnailUrl, loadFood, loadPortrait, originalUrl,
  };
})();
