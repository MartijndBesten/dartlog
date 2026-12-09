import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { createD1 } from './d1-shim.js';
import { contrast, validateBranding, getClubBranding } from '../src/club-branding.js';

const ORIGIN = 'https://app.okkiedarts.nl';
const API = 'https://api.okkiedarts.nl';
const env0 = extra => ({ DB:createD1(),ALLOWED_ORIGINS:ORIGIN,CLUBS_ENABLED:'true',REGISTRATION_ENABLED:'false',...extra });
const call = (env,path,{method='GET',body,token}={}) => worker.fetch(new Request(API+path, {
 method,headers:{Origin:ORIGIN,...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
 ...(body===undefined?{}:{body:JSON.stringify(body)})
}),env);
const ok=async(r,code=200)=>{const j=await r.json();assert.equal(r.status,code,JSON.stringify(j));return j};
async function founder(env,nickname,clubName){
 const acc=await ok(await call(env,'/v1/register',{method:'POST',body:{nickname,age:'adult',clubFounder:true}}),201);
 const club=(await ok(await call(env,'/v1/clubs',{method:'POST',token:acc.token,body:{name:clubName,consent:true}}),201)).club;
 return {...acc,club};
}
test('kleurregels garanderen leesbare primaire kleur en accent; geen CSS-injectie',()=>{
 assert.ok(contrast('#16374B','#FFFFFF')>=4.5);
 assert.equal(validateBranding({primaryColor:'#16374B',accentColor:'#CAFA50',mode:'system'}).branding.mode,'system');
 assert.match(validateBranding({primaryColor:'#FFFFFF',accentColor:'#CAFA50',mode:'system'}).error,/te licht/);
 assert.match(validateBranding({primaryColor:'#16374B',accentColor:'#111111',mode:'dark'}).error,/te donker/);
 assert.ok(validateBranding({primaryColor:'red; color:red',accentColor:'#CAFA50',mode:'dark'}).error);
 assert.ok(validateBranding({primaryColor:'#16374B',accentColor:'#CAFA50',mode:'invalid'}).error);
});
test('club A en club B hebben gescheiden thema; alleen eigen beheerder mag wijzigen',async()=>{
 const env=env0({CLUB_BRANDING_DEMO:'true',BRANDING_ENV:'staging'});
 const a=await founder(env,'Anja','Dartclub De Bulls');
 const b=await founder(env,'Bram','Dartclub De Roos');
 const path=`/v1/clubs/${a.club.id}/branding`;
 assert.equal((await ok(await call(env,`/v1/clubs/${a.club.id}`,{token:a.token}))).club.branding.enabled,true);
 assert.equal((await ok(await call(env,`/v1/clubs/${b.club.id}`,{token:b.token}))).club.branding.primaryColor,'#16374B');
 const updated=await ok(await call(env,path,{method:'PATCH',token:a.token,body:{primaryColor:'#173D33',accentColor:'#C7FA4C',mode:'dark'}}));
 assert.equal(updated.branding.primaryColor,'#173D33');
 assert.equal((await ok(await call(env,`/v1/clubs/${a.club.id}`,{token:a.token}))).club.branding.mode,'dark');
 assert.equal((await ok(await call(env,`/v1/clubs/${b.club.id}`,{token:b.token}))).club.branding.primaryColor,'#16374B');
 assert.equal((await call(env,path,{token:b.token})).status,404);
 assert.equal((await call(env,path,{method:'PATCH',token:b.token,body:{primaryColor:'#173D33',accentColor:'#C7FA4C',mode:'dark'}})).status,404);
 assert.equal((await call(env,path,{method:'PATCH',token:a.token,body:{primaryColor:'#FFFFFF',accentColor:'#C7FA4C',mode:'dark'}})).status,400);
});
test('premiumrecht nooit te wijzigen via klant; gratis club en verlopen licentie blijven ongewijzigd',async()=>{
 const env=env0();
 const a=await founder(env,'Piet','Dartclub Vrij');
 const path=`/v1/clubs/${a.club.id}/branding`;
 const p={primaryColor:'#173D33',accentColor:'#C7FA4C',mode:'dark'};
 assert.equal((await ok(await call(env,path,{token:a.token}))).branding.enabled,false);
 assert.equal((await call(env,path,{method:'PATCH',token:a.token,body:{...p,licensedUntil:'2099-12-31'}})).status,403);
 await env.DB.prepare("INSERT INTO club_branding(club_id,primary_color,accent_color,mode,licensed_until) VALUES(?,?,?,?,?)").bind(a.club.id,p.primaryColor,p.accentColor,p.mode,'2000-01-01').run();
 assert.equal((await ok(await call(env,path,{token:a.token}))).branding.enabled,false);
 await env.DB.prepare("UPDATE club_branding SET licensed_until = ? WHERE club_id = ?").bind('2099-12-31',a.club.id).run();
 assert.equal((await ok(await call(env,path,{token:a.token}))).branding.enabled,true);
 await ok(await call(env,path,{method:'PATCH',token:a.token,body:p}));
 const license=await env.DB.prepare('SELECT licensed_until FROM club_branding WHERE club_id = ?').bind(a.club.id).first();
 assert.equal(license.licensed_until,'2099-12-31');
 await env.DB.prepare("UPDATE club_branding SET licensed_until = ? WHERE club_id = ?").bind('2000-01-01',a.club.id).run();
 assert.equal((await ok(await call(env,path,{token:a.token}))).branding.enabled,false);
 const still=await env.DB.prepare('SELECT primary_color FROM club_branding WHERE club_id = ?').bind(a.club.id).first();
 assert.equal(still.primary_color,p.primaryColor);
});
