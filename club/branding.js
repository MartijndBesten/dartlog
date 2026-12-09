// OKKIE. Club op maat. Alleen de clubpagina krijgt deze kleuren, nooit de normale OKKIE.-app.
// De server bepaalt of een club premium/demorechten heeft; de browser kan geen licentie inschakelen.
export const DEFAULT_CLUB_THEME = Object.freeze({ primaryColor: '#16374B', accentColor: '#CAFA50', mode: 'system' });
const HEX = /^#[A-Fa-f0-9]{6}$/;
export function posterColors(branding) {
  return branding?.enabled && HEX.test(branding.primaryColor || '') && HEX.test(branding.accentColor || '')
    ? { primary: branding.primaryColor.toUpperCase(), accent: branding.accentColor.toUpperCase() } : {};
}
export function applyClubBranding(branding, doc = document) {
  const root = doc.documentElement;
  const colors = posterColors(branding);
  const vars = ['--lime', '--green', '--club-primary', '--club-accent'];
  if (!colors.primary) {
    for (const v of vars) root.style.removeProperty(v);
    root.removeAttribute('data-club-brand');
    root.removeAttribute('data-club-mode');
    return false;
  }
  root.style.setProperty('--lime', colors.accent);
  root.style.setProperty('--green', colors.accent);
  root.style.setProperty('--club-primary', colors.primary);
  root.style.setProperty('--club-accent', colors.accent);
  root.setAttribute('data-club-brand', 'on');
  root.setAttribute('data-club-mode', ['light','dark','system'].includes(branding.mode) ? branding.mode : 'system');
  return true;
}
export function themeFields(b) {
  const v = b?.enabled ? b : DEFAULT_CLUB_THEME;
  return { primaryColor: v.primaryColor, accentColor: v.accentColor, mode: v.mode };
}
