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
export function createGrabber() {
  let canvas = null, ctx = null;
  return function grab(source, width, height, region = null) {
    if (!canvas) {
      canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    ctx.drawImage(source, 0, 0, width, height);
    if (region) {
      const img = ctx.getImageData(region.x, region.y, region.w, region.h);
      return { data: img.data, width: img.width, height: img.height, crop: { x: region.x, y: region.y } };
    }
    const img = ctx.getImageData(0, 0, width, height);
    return { data: img.data, width, height };
  };
}
