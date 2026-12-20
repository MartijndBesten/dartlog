// OKKIE. AutoScore — verbinding tussen het scherm en het rekenwerk. Gebruikt een Web Worker als dat kan (het scherm
// blijft vloeiend), anders hetzelfde rekenwerk in de hoofdthread. Alles blijft op het toestel: er gaat niets naar
// internet.
export function createEngine({ useWorker = true } = {}) {
  let worker = null, local = null, seq = 0;
  const waiting = new Map();
  if (useWorker && typeof Worker !== 'undefined') {
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = e => { const w = waiting.get(e.data.id); if (w) { waiting.delete(e.data.id); w(e.data); } };
      worker.onerror = () => { worker = null; for (const [, w] of waiting) w({ error: 'worker' }); waiting.clear(); };
    } catch { worker = null; }
  }
  async function call(cmd, payload = {}, transfer = []) {
    if (worker) {
      const id = ++seq;
      return new Promise(res => { waiting.set(id, res); worker.postMessage({ id, cmd, ...payload }, transfer); });
    }
    local ??= await import('./worker.js');
    return local.handle({ cmd, ...payload });
  }
  return {
    call,
    get threaded() { return !!worker; },
    terminate() { worker?.terminate(); worker = null; },
  };
}

// Beeld uit een bron (video, VideoFrame, ImageBitmap, canvas) als RGBA, eventueel alleen een uitsnede.
// Hergebruikt één canvas; geeft { data, width, height, crop? } terug, klaar om naar de worker te sturen.
// Met een werkgebied (region) wordt alleen dat stuk getekend en uitgelezen: bij een 2K-camera scheelt dat per beeld
// het uitlezen en doorsturen van het hele beeld (minder rekenwerk, warmte en accu op de telefoon). Zelfde pixels als voorheen.
export function createGrabber() {
  let canvas = null, ctx = null;
  const size = (w, h) => {
    if (!canvas) {
      canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  };
  return function grab(source, width, height, region = null) {
    if (region) {
      const x = Math.max(0, Math.min(width - 1, Math.round(region.x))), y = Math.max(0, Math.min(height - 1, Math.round(region.y)));
      const w = Math.max(1, Math.min(width - x, Math.round(region.w))), h = Math.max(1, Math.min(height - y, Math.round(region.h)));
      size(w, h);
      // Bewust geen bronrechthoek (9 argumenten): WebKit leest die bij een VideoFrame anders uit dan Chromium
      // (iOS-zelftest: pijlen op verkeerde plekken). Het hele beeld verschoven tekenen; het canvas knipt het werkgebied.
      ctx.drawImage(source, -x, -y, width, height);
      const img = ctx.getImageData(0, 0, w, h);
      return { data: img.data, width: w, height: h, crop: { x, y } };
    }
    size(width, height);
    ctx.drawImage(source, 0, 0, width, height);
    const img = ctx.getImageData(0, 0, width, height);
    return { data: img.data, width, height };
  };
}
