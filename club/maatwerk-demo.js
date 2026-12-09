import { applyClubBranding, DEFAULT_CLUB_THEME } from './branding.js';
const $ = s => document.querySelector(s);
const $all = s => [...document.querySelectorAll(s)];
const name = $('#demo-name'), primary = $('#demo-primary'), accent = $('#demo-accent'), mode = $('#demo-mode');
const summary = '<div class="card"><div class="eyebrow">CLUBTRAINING</div><h3>De 60-pijlenuitdaging</h3><p>Doe mee met de wekelijkse oefening, ook als je thuis dart.</p><div class="demo-meta"><span>60 pijlen</span><span>Tot zondag 22:00</span></div><button class="btn primary" disabled>Gooi de clubtraining</button><p class="help">Dit is een voorbeeld. In de echte clubapp start deze knop de training.</p></div><div class="card demo-score"><strong>Clubranglijst</strong><div><span>1 · Iris</span><b>52,40</b></div><div><span>2 · Stefan</span><b>47,20</b></div><div><span>3 · Noor</span><b>43,10</b></div></div>';
const screens = {
 trainingen: summary,
 ranglijst: '<div class="card demo-score"><h3>Ranglijst — deze maand</h3><div><span>1 · Iris</span><b>52,40</b></div><div><span>2 · Stefan</span><b>47,20</b></div><div><span>3 · Noor</span><b>43,10</b></div><p class="help">Iedereen ziet uitsluitend de resultaten van leden van deze club.</p></div>',
 leden: '<div class="card"><h3>Onze clubgenoten</h3><p>In de echte omgeving ziet alleen een actief clublid het ledenoverzicht.</p><div class="demo-score"><div><span>Iris</span><b>lid</b></div><div><span>Stefan</span><b>captain</b></div><div><span>Noor</span><b>lid</b></div></div></div>',
};
function initials(v){return (v.trim().split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()||'').join('') || 'DC');}
function update() {
 const n=name.value.trim()||'Dartclub De Bulls';
 $('#club-name').textContent=n; $('#demo-top-name').textContent=n; if(!$('#logo-box img'))$('#logo-box').textContent=initials(n);
 applyClubBranding({enabled:true,primaryColor:primary.value.toUpperCase(),accentColor:accent.value.toUpperCase(),mode:mode.value});
}
$all('input:not([type=file]),select').forEach(x=>x.addEventListener('input',update));
$all('[data-primary]').forEach(x=>x.addEventListener('click',()=>{primary.value=x.dataset.primary;accent.value=x.dataset.accent;update()}));
$all('[data-view]').forEach(b=>b.addEventListener('click',()=>{$all('[data-view]').forEach(x=>{x.classList.toggle('selected',x===b);x.setAttribute('aria-selected',x===b?'true':'false')});$('#demo-panel').innerHTML=screens[b.dataset.view]||summary}));
let previewUrl=null;
$('#demo-logo').addEventListener('change',e=>{
 const file=e.target.files?.[0];if(!file)return;
 if(!['image/jpeg','image/png'].includes(file.type)||file.size>1_000_000){alert('Kies een JPG- of PNG-afbeelding van maximaal 1 MB.');e.target.value='';return;}
 if(previewUrl)URL.revokeObjectURL(previewUrl);
 previewUrl=URL.createObjectURL(file);
 const img=document.createElement('img');img.src=previewUrl;img.alt='Proeflogo';$('#logo-box').replaceChildren(img);
});
$('#demo-reset').addEventListener('click',()=>{name.value='Dartclub De Bulls';primary.value=DEFAULT_CLUB_THEME.primaryColor;accent.value=DEFAULT_CLUB_THEME.accentColor;mode.value='system';$('#logo-box').replaceChildren(document.createTextNode('DB'));$('#demo-logo').value='';update()});
update();
