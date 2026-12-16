// Kol HaToshav — Cloudflare Workers + D1 + optional private R2 uploads.
// Run only after municipality agreements, privacy/security review, Cloudflare Access,
// and Turnstile are configured. SERVICE_ENABLED must explicitly be "true".
const CATEGORY = new Set(['lighting','roads','sanitation','water','parks','other']);
const STATUS = new Set(['open','in_progress','resolved','rejected']);
const ENCODER = new TextEncoder();
const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const invalid=(error,status=400)=>json({error},status);
const safeText=(s,max)=>typeof s==='string'?s.trim().slice(0,max+1):'';
const randomHex=(n)=>Array.from(crypto.getRandomValues(new Uint8Array(n))).map(n=>n.toString(16).padStart(2,'0')).join('');
const hash=async(s)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',ENCODER.encode(s)))).map(n=>n.toString(16).padStart(2,'0')).join('');
const date=()=>new Date().toISOString();
const live=e=>e.SERVICE_ENABLED==='true'&&!!e.DB&&!!e.TURNSTILE_SECRET&&!!e.TURNSTILE_SITE_KEY&&!!e.ACCESS_AUD&&!!e.ACCESS_TEAM_DOMAIN;
const orgs=async e=>(await e.DB.prepare('SELECT id,slug,name_he,name_ar,name_en,active,authority_type,official_code FROM municipalities ORDER BY name_he').all()).results;
const reportView=r=>({id:r.id,municipality_id:r.municipality_id,category:r.category,location:r.location,description:r.description,status:r.status,assigned_department:r.assigned_department,priority:r.priority,created_at:r.created_at,updated_at:r.updated_at,photo:r.photo_key?`/api/staff/reports/${encodeURIComponent(r.id)}/photo`:null});
function cleanString(s,low,high){return typeof s==='string'&&s.trim().length>=low&&s.trim().length<=high&&!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(s)}
async function bodyJson(request,maxBytes=1100000){const type=request.headers.get('content-type')||'';if(!type.startsWith('application/json'))throw Error('JSON required');const len=Number(request.headers.get('content-length')||0);if(len>maxBytes)throw Error('Payload too large');const text=await request.text();if(text.length>maxBytes)throw Error('Payload too large');return JSON.parse(text)}
function decodeBase64Url(s){const b64=s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=');return Uint8Array.from(atob(b64),c=>c.charCodeAt(0))}
function decodeJwtPart(s){return JSON.parse(new TextDecoder().decode(decodeBase64Url(s)))}
let cachedKeys={expires:0,domain:'',keys:null};
async function verifyAccess(request,env){
  // Never trust an unsigned header or a JWT without verifying signature, iss and aud.
  const domain=String(env.ACCESS_TEAM_DOMAIN||'').replace(/^https?:\/\//,'').replace(/\/$/,'');
  const token=request.headers.get('Cf-Access-Jwt-Assertion');
  if(!token||!domain||!env.ACCESS_AUD)throw Error('Access verification required');
  const parts=token.split('.');if(parts.length!==3)throw Error('Invalid token');
  let header,payload;try{header=decodeJwtPart(parts[0]);payload=decodeJwtPart(parts[1])}catch{throw Error('Malformed token')}
  const expectedIssuer=`https://${domain}`;
  if(header.alg!=='RS256'||!header.kid||payload.iss!==expectedIssuer||!(Array.isArray(payload.aud)?payload.aud.includes(env.ACCESS_AUD):payload.aud===env.ACCESS_AUD)||!payload.exp||payload.exp<=Date.now()/1000||payload.nbf&&payload.nbf>Date.now()/1000+30)throw Error('Token rejected');
  if(!cachedKeys.keys||cachedKeys.expires<Date.now()||cachedKeys.domain!==domain){const response=await fetch(`https://${domain}/cdn-cgi/access/certs`);if(!response.ok)throw Error('Cannot verify Access keys');const payload=await response.json();cachedKeys={keys:payload.keys||[],expires:Date.now()+5*60*1000,domain};}
  const key=cachedKeys.keys.find(k=>k.kid===header.kid);if(!key)throw Error('Unknown signing key');
  const imported=await crypto.subtle.importKey('jwk',key,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  const verified=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',imported,decodeBase64Url(parts[2]),ENCODER.encode(parts[0]+'.'+parts[1]));
  if(!verified||!payload.email||typeof payload.email!=='string')throw Error('Invalid identity');
  return payload.email.trim().toLowerCase();
}
async function staffIdentity(request,env){const email=await verifyAccess(request,env);const r=await env.DB.prepare('SELECT email,role,municipality_id FROM staff_members WHERE email=? AND active=1').bind(email).first();if(!r)throw Error('Not authorized');return r;}
const allowedReport=(staff,report)=>staff.role==='superadmin'||staff.municipality_id===report.municipality_id;
async function turnstileValid(env,token){if(!token||typeof token!=='string')return false;const form=new FormData();form.append('secret',env.TURNSTILE_SECRET);form.append('response',token);const reply=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:form});if(!reply.ok)return false;return (await reply.json()).success===true;}
function jpegBytes(dataUrl){if(typeof dataUrl!=='string'||!dataUrl.startsWith('data:image/jpeg;base64,')||dataUrl.length>900000)throw Error('Only sanitized JPEG photos are accepted');let bytes;try{bytes=Uint8Array.from(atob(dataUrl.split(',')[1]),c=>c.charCodeAt(0))}catch{throw Error('Bad photo encoding')};if(bytes.length>675000||bytes.length<100||bytes[0]!==0xff||bytes[1]!==0xd8||bytes.at(-2)!==0xff||bytes.at(-1)!==0xd9)throw Error('Invalid image');let i=2;while(i+4<bytes.length&&bytes[i]===0xff){let marker=bytes[i+1];if(marker===0xda)break;if(marker>=0xe1&&marker<=0xef||marker===0xfe)throw Error('Image metadata not allowed');const length=(bytes[i+2]<<8)+bytes[i+3];if(length<2||i+length+2>bytes.length)throw Error('Invalid JPEG segments');i+=2+length;}return bytes}
async function eventsFor(id,e){const rows=(await e.DB.prepare('SELECT status,note,created_at AS date FROM report_events WHERE report_id=? ORDER BY created_at,id').bind(id).all()).results;return rows}
export default {async fetch(request,env){
  const path=new URL(request.url).pathname;
  if(!path.startsWith('/api/')){let response=await env.ASSETS.fetch(request);const headers=new Headers(response.headers);headers.set('X-Content-Type-Options','nosniff');headers.set('Referrer-Policy','strict-origin-when-cross-origin');headers.set('X-Frame-Options','DENY');headers.set('Permissions-Policy','camera=(),microphone=(),geolocation=()');headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");return new Response(response.body,{status:response.status,headers});}
  if(request.method==='OPTIONS')return invalid('Not allowed',405);
  if(!live(env)){if(path==='/api/config')return json({mode:'demo'});return invalid('Service not activated',503)}
  try{
    if(path==='/api/config'&&request.method==='GET')return json({mode:'live',site_key:env.TURNSTILE_SITE_KEY,photo_enabled:!!env.PHOTOS,municipalities:await orgs(env)});
    if(path==='/api/municipalities'&&request.method==='GET')return json(await orgs(env));
    if(path==='/api/reports'&&request.method==='POST'){
      const x=await bodyJson(request);if(!CATEGORY.has(x.category)||!cleanString(x.location,4,180)||!cleanString(x.description,12,1200)||typeof x.municipality_id!=='string')return invalid('Invalid report fields');
      const exists=await env.DB.prepare('SELECT id FROM municipalities WHERE id=? AND active=1').bind(x.municipality_id).first();if(!exists)return invalid('Unknown municipality');
      // Never save requester IP, email, name, national ID, or user-agent.
      if(!await turnstileValid(env,x.turnstile_token))return invalid('Human verification failed',403);
      let bytes=null;if(x.photo){if(!env.PHOTOS)return invalid('Photo uploads disabled',503);bytes=jpegBytes(x.photo)}
      const id=`KTH-${new Date().getUTCFullYear()}-${randomHex(7).toUpperCase()}`;const secret=randomHex(32);const secret_hash=await hash(secret);const created_at=date();const key=bytes?`reports/${randomHex(12)}.jpg`:null;
      await env.DB.prepare('INSERT INTO reports (id,municipality_id,category,location,description,status,assigned_department,priority,secret_hash,photo_key,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,x.municipality_id,x.category,x.location.trim(),x.description.trim(),'open',x.category,'normal',secret_hash,key,created_at,created_at).run();
      try{if(bytes)await env.PHOTOS.put(key,bytes,{httpMetadata:{contentType:'image/jpeg'}});}catch(err){await env.DB.prepare('DELETE FROM reports WHERE id=?').bind(id).run();throw err}
      await env.DB.prepare('INSERT INTO report_events (id,report_id,status,note,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),id,'open','',created_at).run();
      return json({id,secret},201);
    }
    const publicTrack=path.match(/^\/api\/track\/(KTH-\d{4}-[0-9A-F]{14})$/);
    if(publicTrack&&request.method==='GET'){
      const key=request.headers.get('X-Tracking-Key')||'';if(!/^[0-9a-f]{64}$/.test(key))return invalid('Not found',404);
      const r=await env.DB.prepare('SELECT id,category,location,description,status,created_at,updated_at,secret_hash FROM reports WHERE id=?').bind(publicTrack[1]).first();if(!r||await hash(key)!==r.secret_hash)return invalid('Not found',404);
      return json({...reportView(r),history:await eventsFor(r.id,env)});
    }
    // Every staff/admin route below requires a signed Access JWT plus a server-held role.
    if(path.startsWith('/api/staff/')||path.startsWith('/api/admin/')){
      let staff;try{staff=await staffIdentity(request,env)}catch{return invalid('Unauthorized',401)}
      if(path==='/api/staff/me'&&request.method==='GET')return json(staff);
      if(path==='/api/staff/reports'&&request.method==='GET'){
        const rows=staff.role==='superadmin'?(await env.DB.prepare('SELECT * FROM reports ORDER BY created_at DESC LIMIT 200').all()).results:(await env.DB.prepare('SELECT * FROM reports WHERE municipality_id=? ORDER BY created_at DESC LIMIT 200').bind(staff.municipality_id).all()).results;
        return json({reports:rows.map(reportView)});
      }
      const photo=path.match(/^\/api\/staff\/reports\/(KTH-\d{4}-[0-9A-F]{14})\/photo$/);
      if(photo&&request.method==='GET'){
        const r=await env.DB.prepare('SELECT id,municipality_id,photo_key FROM reports WHERE id=?').bind(photo[1]).first();if(!r||!allowedReport(staff,r)||!r.photo_key||!env.PHOTOS)return invalid('Not found',404);
        const obj=await env.PHOTOS.get(r.photo_key);if(!obj)return invalid('Not found',404);
        return new Response(obj.body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'",'Content-Disposition':'inline'}});
      }
      const patch=path.match(/^\/api\/staff\/reports\/(KTH-\d{4}-[0-9A-F]{14})$/);
      if(patch&&request.method==='PATCH'){
        const data=await bodyJson(request,1500);if(!STATUS.has(data.status)||typeof data.note!=='string'&&data.note!==undefined||String(data.note||'').length>350||(data.assigned_department&&!CATEGORY.has(data.assigned_department))||(data.priority&&!['normal','high'].includes(data.priority)))return invalid('Invalid status or note');
        const report=await env.DB.prepare('SELECT * FROM reports WHERE id=?').bind(patch[1]).first();if(!report||!allowedReport(staff,report))return invalid('Not found',404);
        let now=date();await env.DB.batch([env.DB.prepare('UPDATE reports SET status=?,assigned_department=?,priority=?,updated_at=? WHERE id=?').bind(data.status,data.assigned_department||report.assigned_department||report.category,data.priority||report.priority||'normal',now,report.id),env.DB.prepare('INSERT INTO report_events (id,report_id,status,note,actor_email,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),report.id,data.status,safeText(data.note||'',350),staff.email,now)]);
        return json({ok:true});
      }
      if(staff.role!=='superadmin')return invalid('Forbidden',403);
      if(path==='/api/admin/municipalities'&&request.method==='GET')return json({municipalities:await orgs(env)});
      const toggleOrg=path.match(/^\/api\/admin\/municipalities\/([a-z0-9-]{2,50})$/);
      if(toggleOrg&&request.method==='PATCH'){
        // Onboard an authority only after verifying the municipality and obtaining consent.
        const x=await bodyJson(request,500);
        if(typeof x.active!=='boolean')return invalid('Boolean active required');
        const result=await env.DB.prepare('UPDATE municipalities SET active=? WHERE id=?').bind(x.active?1:0,toggleOrg[1]).run();
        if(!result.meta?.changes)return invalid('Unknown municipality',404);
        return json({ok:true,id:toggleOrg[1],active:x.active});
      }
      if(path==='/api/admin/staff'&&request.method==='GET'){
        // Only the authorized platform owner receives a staff directory.
        const rows=(await env.DB.prepare('SELECT email,role,municipality_id,active FROM staff_members ORDER BY email LIMIT 500').all()).results;
        return json({staff:rows});
      }
      if(path==='/api/admin/municipalities'&&request.method==='POST'){
        const x=await bodyJson(request,3000);if(!cleanString(x.name_he,2,100)||!cleanString(x.name_ar,2,100)||!/^[-a-z0-9]{3,45}$/.test(x.slug||''))return invalid('Invalid municipality');
        const id=crypto.randomUUID();await env.DB.prepare('INSERT INTO municipalities (id,slug,name_he,name_ar,name_en,active) VALUES (?,?,?,?,?,0)').bind(id,x.slug,x.name_he.trim(),x.name_ar.trim(),safeText(x.name_en||x.name_he,100)).run();return json({id},201);
      }
      if(path==='/api/admin/staff'&&request.method==='POST'){
        const x=await bodyJson(request,2000);if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email||'')||!['staff','municipal_manager'].includes(x.role)||typeof x.municipality_id!=='string')return invalid('Invalid staff fields');
        const exists=await env.DB.prepare('SELECT id FROM municipalities WHERE id=? AND active=1').bind(x.municipality_id).first();if(!exists)return invalid('Unknown municipality');
        await env.DB.prepare('INSERT INTO staff_members (id,email,municipality_id,role,active) VALUES (?,?,?,?,1)').bind(crypto.randomUUID(),x.email.trim().toLowerCase(),x.municipality_id,x.role).run();return json({ok:true},201);
      }
      return invalid('Not found',404);
    }
    return invalid('Not found',404);
  }catch(err){console.error('Request failed',err?.message||'unknown');return invalid('Request could not be completed',500)}
}};