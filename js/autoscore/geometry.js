// OKKIE. AutoScore — maten van een standaard dartbord (WDF/BDO) en de score van een punt op het bord.
// Coördinaten in millimeters, oorsprong in het midden van de bull, x naar rechts, y naar beneden (zoals in een
// beeld). Hoek 0° = recht omhoog (midden van de 20), met de klok mee. Geen DOM: ook in Node te testen.
import { SECTORS } from '../logic.js';

// Zelfde maten als de trefferkaart (js/board.js): binnenkant draad tot binnenkant draad, gemiddelde waarden.
export const RINGS = { db: 6.35, sb: 15.9, tIn: 99, tOut: 107, dIn: 162, dOut: 170 };
export const BOARD_RADIUS = 225; // zwarte rand met getallen (buiten de dubbel = mis)

export function angleOf(x, y) {
  const a = (Math.atan2(x, -y) * 180) / Math.PI;
  return (a + 360) % 360;
}

export function sectorAt(x, y) {
  return SECTORS[Math.floor(((angleOf(x, y) + 9) % 360) / 18)];
}

// Score-code in de notatie van logic.js: S1..S20, D.., T.., SB (25), DB (bull), M (mis).
export function scoreAt(x, y) {
  const r = Math.hypot(x, y);
  if (r <= RINGS.db) return 'DB';
  if (r <= RINGS.sb) return 'SB';
  if (r > RINGS.dOut) return 'M';
  const seg = sectorAt(x, y);
  if (r >= RINGS.dIn) return 'D' + seg;
  if (r >= RINGS.tIn && r <= RINGS.tOut) return 'T' + seg;
  return 'S' + seg;
}

// Afstand (mm) van een punt tot de dichtstbijzijnde draad: ringen en spaken. Hoe kleiner, hoe groter de kans dat
// een kleine meetfout een andere score geeft.
export function wireDistance(x, y) {
  const r = Math.hypot(x, y);
  let d = Infinity;
  for (const R of [RINGS.db, RINGS.sb, RINGS.tIn, RINGS.tOut, RINGS.dIn, RINGS.dOut]) d = Math.min(d, Math.abs(r - R));
  if (r > RINGS.sb && r < RINGS.dOut + 4) {
    const a = angleOf(x, y);
    const off = ((a + 9) % 18 + 18) % 18;           // 0..18 binnen het vak
    const toSpoke = Math.min(off, 18 - off);        // graden tot de dichtstbijzijnde spaak
    d = Math.min(d, r * Math.sin((toSpoke * Math.PI) / 180));
  }
  return d;
}

// Normale verdelingsfunctie (Abramowitz-Stegun 7.1.26), genoeg voor een betrouwbaarheidsschatting.
export function normCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

// Betrouwbaarheid dat de score klopt bij een meetonzekerheid sigma (mm), plus de andere scores die in de buurt
// liggen (voor de correctieknoppen), meest waarschijnlijke eerst.
export function scoreWithAlternatives(x, y, sigma) {
  const code = scoreAt(x, y);
  const d = wireDistance(x, y);
  // Kans dat de meetfout loodrecht op de dichtstbijzijnde draad kleiner is dan de afstand tot die draad.
  const confidence = Math.max(0, Math.min(1, 2 * normCdf(d / Math.max(0.1, sigma)) - 1));
  const counts = new Map();
  const steps = [0.7, 1.4, 2.2];
  for (const k of steps) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 2 * Math.PI;
      const c = scoreAt(x + Math.cos(a) * sigma * k, y + Math.sin(a) * sigma * k);
      if (c !== code) counts.set(c, (counts.get(c) || 0) + 1 / k);
    }
  }
  const alternatives = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  return { code, confidence: alternatives.length ? confidence : 1, wire: d, alternatives };
}

// Punten op het bord (mm) voor de kalibratie: buitenkant dubbelring midden in de 20, 6, 3 en 11.
export const CAL_POINTS = [
  { id: '20', x: 0, y: -RINGS.dOut },
  { id: '6', x: RINGS.dOut, y: 0 },
  { id: '3', x: 0, y: RINGS.dOut },
  { id: '11', x: -RINGS.dOut, y: 0 },
];

// Punt op het bord bij een hoek (graden, 0 = boven) en straal.
export function boardPoint(angleDeg, r) {
  const a = (angleDeg * Math.PI) / 180;
  return { x: r * Math.sin(a), y: -r * Math.cos(a) };
}
