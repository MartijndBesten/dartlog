// OKKIE. AutoScore — tekenen over het camerabeeld: ringen en spaken volgens de kalibratie, gevonden inslagpunten met
// betrouwbaarheid, en de punten voor handmatige kalibratie. Werkt met een 2D-canvascontext; s = schaal beeld→scherm.
import { RINGS } from './geometry.js';
import { modelFromJSON } from './calibration.js';

export function confColor(c) { return c >= 0.9 ? '#b8ff3c' : c >= 0.7 ? '#ffc53d' : '#ff5a52'; }

export function drawBoard(ctx, modelOrJson, s = 1, { color = 'rgba(184,255,60,.85)', width = 1.2 } = {}) {
  const m = modelOrJson && modelOrJson.toImage ? modelOrJson : modelFromJSON(modelOrJson);
  if (!m) return;
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = width;
  for (const r of [RINGS.db, RINGS.sb, RINGS.tIn, RINGS.tOut, RINGS.dIn, RINGS.dOut]) {
    ctx.beginPath();
    for (let a = 0; a <= 360; a += 4) {
      const t = (a * Math.PI) / 180, p = m.toImage(r * Math.sin(t), -r * Math.cos(t));
      a ? ctx.lineTo(p.x * s, p.y * s) : ctx.moveTo(p.x * s, p.y * s);
    }
    ctx.stroke();
  }
  ctx.beginPath();
  for (let k = 0; k < 20; k++) {
    const t = ((k * 18 + 9) * Math.PI) / 180;
    const a = m.toImage(RINGS.sb * Math.sin(t), -RINGS.sb * Math.cos(t)), b = m.toImage(RINGS.dOut * Math.sin(t), -RINGS.dOut * Math.cos(t));
    ctx.moveTo(a.x * s, a.y * s); ctx.lineTo(b.x * s, b.y * s);
  }
  ctx.stroke();
  // 20 markeren, zodat een verkeerd gedraaide kalibratie meteen opvalt.
  const p = m.toImage(0, -(RINGS.dOut + 22));
  ctx.fillStyle = color; ctx.font = `bold ${Math.max(11, 16 * s)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('20', p.x * s, p.y * s);
  ctx.restore();
}

// darts: [{ image: {x,y}, code, confidence, label? }]
export function drawDarts(ctx, darts, s = 1) {
  ctx.save();
  ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textBaseline = 'middle';
  darts.forEach((d, i) => {
    const x = d.image.x * s, y = d.image.y * s, c = confColor(d.confidence);
    ctx.lineWidth = 2.5; ctx.strokeStyle = '#000a'; ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = c; ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 11, y); ctx.lineTo(x - 4, y); ctx.moveTo(x + 4, y); ctx.lineTo(x + 11, y); ctx.moveTo(x, y - 11); ctx.lineTo(x, y - 4); ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 11); ctx.stroke();
    const txt = `${d.label ?? i + 1}  ${d.code} ${Math.round(d.confidence * 100)}%`;
    const w = ctx.measureText(txt).width + 10;
    ctx.fillStyle = '#07120dd9'; ctx.fillRect(x + 12, y - 11, w, 22);
    ctx.fillStyle = c; ctx.fillText(txt, x + 17, y);
  });
  ctx.restore();
}

export function drawHandles(ctx, pts, s = 1, labels = ['20', '6', '3', '11', 'bull'], active = -1) {
  ctx.save();
  ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  pts.forEach((p, i) => {
    const x = p.x * s, y = p.y * s;
    ctx.fillStyle = i === active ? '#ffc53d' : '#b8ff3c';
    ctx.strokeStyle = '#07120d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#07120d'; ctx.fillText(labels[i], x, y + 0.5);
  });
  ctx.restore();
}

// Vergrootglas rond een punt (voor nauwkeurig slepen op een telefoon).
export function drawLoupe(ctx, source, sx, sy, s, at, zoom = 4, r = 60) {
  ctx.save();
  ctx.beginPath(); ctx.arc(at.x, at.y, r, 0, 7); ctx.clip();
  const size = (2 * r) / zoom;
  ctx.drawImage(source, sx - size / 2, sy - size / 2, size, size, at.x - r, at.y - r, 2 * r, 2 * r);
  ctx.strokeStyle = '#ffc53d'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(at.x - r, at.y); ctx.lineTo(at.x + r, at.y); ctx.moveTo(at.x, at.y - r); ctx.lineTo(at.x, at.y + r); ctx.stroke();
  ctx.restore();
  ctx.save(); ctx.strokeStyle = '#ffc53d'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(at.x, at.y, r, 0, 7); ctx.stroke(); ctx.restore();
}
