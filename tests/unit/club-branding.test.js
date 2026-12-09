import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyClubBranding,posterColors } from '../../club/branding.js';
import { posterHtml,readPosterHash } from '../../club/poster.js';
test('geen thema zonder servertoekenning; thema alleen in clubdocument',()=>{
 const values=new Map();
 const root={style:{setProperty:(k,v)=>values.set(k,v),removeProperty:k=>values.delete(k)},setAttribute:(k,v)=>values.set(k,v),removeAttribute:k=>values.delete(k)};
 const document={documentElement:root};
 assert.equal(applyClubBranding({enabled:false,primaryColor:'#173D33',accentColor:'#C7FA4C'},document),false);
 assert.equal(values.size,0);
 assert.equal(applyClubBranding({enabled:true,primaryColor:'#173D33',accentColor:'#C7FA4C',mode:'light'},document),true);
 assert.equal(values.get('--club-primary'),'#173D33');
 assert.equal(values.get('data-club-mode'),'light');
 assert.equal(applyClubBranding(null,document),false);
 assert.equal(values.size,0);
});
test('poster uit clubkleuren; geen scriptinjectie in hash of poster',()=>{
 const c={enabled:true,primaryColor:'#173D33',accentColor:'#C7FA4C'};
 assert.deepEqual(posterColors(c),{primary:'#173D33',accent:'#C7FA4C'});
 assert.deepEqual(posterColors({...c,enabled:false}),{});
 const details=readPosterHash('#code=K7M2Q9RT&club=Dartclub%20De%20Bulls&primary=%23173D33&accent=%23C7FA4C');
 assert.equal(details.primary,'#173D33');
 assert.equal(details.accent,'#C7FA4C');
 assert.ok(posterHtml(details).includes('Dartclub De Bulls'));
 assert.equal(readPosterHash('#code=K7M2Q9RT&club=Club%20X&primary=red').primary,undefined);
});
test('publieke demo toont alleen fictieve inhoud en vraagt geen backendcredentials',()=>{
 const html=readFileSync(new URL('../../club/maatwerk-demo.html',import.meta.url),'utf8');
 assert.match(html,/FICTIEVE DEMO/);
 assert.match(html,/noindex,nofollow/);
 assert.doesNotMatch(html,/token|password|live[- ]?score|koppelcode/i);
});
