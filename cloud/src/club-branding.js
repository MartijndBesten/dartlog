// OKKIE. Club op maat: één gedeelde backend, gescheiden branding per club.
// Rechten/clubbestaan worden vóór aanroep afgedwongen door handleClubs (activeMembership).
// In productie is een betaalde licentie nodig, in de expliciete stagingomgeving mag een demothema.
export const DEFAULT_BRANDING = Object.freeze({ primaryColor: '#16374B', accentColor: '#CAFA50', mode: 'system' });
const HEX = /^#[0-9A-Fa-f]{6}$/;
const modes = new Set(['system','dark','light']);
const linear = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = h => 0.2126*linear(parseInt(h.slice(1,3),16)) + 0.7152*linear(parseInt(h.slice(3,5),16)) + 0.0722*linear(parseInt(h.slice(5,7),16));
export const contrast = (a,b) => { const x=luminance(a), y=luminance(b); return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05); };
export function validateBranding(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Kies geldige clubkleuren.' };
  const { primaryColor, accentColor, mode } = body;
  if (![primaryColor,accentColor].every(s => typeof s === 'string' && HEX.test(s)) || !modes.has(mode))
    return { error: 'Kies twee hexkleuren en licht, donker of automatisch.' };
  if (contrast(primaryColor,'#FFFFFF') < 4.5)
    return { error: 'De hoofdkleur is te licht. Kies een donkerdere kleur voor goed leesbare clubkoppen.' };
  if (contrast(accentColor,'#13200C') < 4.5)
    return { error: 'De accentkleur is te donker. Kies een lichtere kleur voor leesbare knoppen.' };
  return { branding: { primaryColor: primaryColor.toUpperCase(), accentColor: accentColor.toUpperCase(), mode } };
}
const demoEnabled = env => env.CLUB_BRANDING_DEMO === 'true' && env.CLUBS_ENABLED === 'true' && env.BRANDING_ENV === 'staging';
export async function getClubBranding(env, clubId) {
  const b = await env.DB.prepare('SELECT primary_color AS primaryColor, accent_color AS accentColor, mode, licensed_until AS licensedUntil FROM club_branding WHERE club_id = ?').bind(clubId).first();
  const entitled = !!(b?.licensedUntil && /^\d{4}-\d{2}-\d{2}$/.test(b.licensedUntil) && b.licensedUntil >= new Date().toISOString().slice(0,10));
  const demo = demoEnabled(env);
  const enabled = entitled || demo;
  // No premium color leaks for expired licences: free view remains standard OKKIE.
  return { enabled, demo: demo && !entitled, ...(!enabled ? DEFAULT_BRANDING : {
    primaryColor: b?.primaryColor || DEFAULT_BRANDING.primaryColor,
    accentColor: b?.accentColor || DEFAULT_BRANDING.accentColor,
    mode: b?.mode || DEFAULT_BRANDING.mode,
  }) };
}
export async function handleClubBranding(request, env, rest, ctx) {
  if (rest !== '/branding') return null;
  const { clubId, me, member, h, cors } = ctx;
  if (request.method === 'GET') return h.json({ branding: await getClubBranding(env,clubId) },200,cors);
  if (request.method !== 'PATCH') return h.fail('Methode niet toegestaan.',405,cors);
  if (me.role !== 'admin') return h.fail('Alleen de clubbeheerder kan de huisstijl wijzigen.',403,cors);
  const current = await getClubBranding(env,clubId);
  if (!current.enabled) return h.fail('Clubhuisstijl op maat is nog niet geactiveerd.',403,cors);
  const { branding, error } = validateBranding(await h.bodyJson(request));
  if (error) return h.fail(error,400,cors);
  await env.DB.prepare(`INSERT INTO club_branding(club_id,primary_color,accent_color,mode,updated_at,updated_by)
    VALUES(?,?,?,?,datetime('now'),?)
    ON CONFLICT(club_id) DO UPDATE SET primary_color=excluded.primary_color,
    accent_color=excluded.accent_color,mode=excluded.mode,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
    .bind(clubId,branding.primaryColor,branding.accentColor,branding.mode,member.id).run();
  return h.json({ branding: await getClubBranding(env,clubId) },200,cors);
}
