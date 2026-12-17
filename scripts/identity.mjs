import {createHash,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import * as oidc from 'openid-client';

const derive=promisify(scrypt);
const token=()=>randomBytes(32).toString('hex');
const digest=value=>createHash('sha256').update(value).digest('hex');
const guid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const deny=(status=401)=>{throw Object.assign(new Error(status===429?'Too many attempts. Try again in a minute.':'Sign-in failed. Check your details or contact IT.'),{status})};
const deriveKey=(password,salt)=>derive(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024});
export const idleMs=15*60_000;

export async function passwordHash(password){
  const salt=token();
  return salt+':'+(await deriveKey(password,salt)).toString('hex');
}
async function matches(password,saved){
  const [salt,hash]=(saved||'').split(':');
  const valid=/^[a-f0-9]{64}:[a-f0-9]{128}$/.test(saved);
  const actual=await deriveKey(password,valid?salt:token());
  return valid&&timingSafeEqual(actual,Buffer.from(hash,'hex'));
}

// Microsoft administrators still require a tenant-specific signed token and MFA.
export function adminIdentity(claims,config){
  if(!claims||!guid.test(config.tenant)||!guid.test(config.client)||!/^c[1-9]\d?$/.test(config.context)||
    claims.tid!==config.tenant||claims.aud!==config.client||!guid.test(claims.oid)||
    !Array.isArray(claims.acrs)||!claims.acrs.includes(config.context)||
    !Array.isArray(config.admins)||!config.admins.includes(claims.oid))deny(403);
  return {email:'entra:'+claims.oid,oid:claims.oid,mode:'admin',context:config.context,tenant:config.tenant,client:config.client};
}

export function createIdentity(sql,{origin,policy,secret,now=Date.now}){
  const sessions=new Map(),pending=new Map(),attempts=new Map();
  const minutes=policy()?.idleMinutes;
  const idleLimit=Number.isInteger(minutes)&&minutes>=1&&minutes<=60?minutes*60_000:idleMs;
  const grantQuery=`SELECT m.email,m.employee_code,g.salt,g.verifier FROM hrms_members m
    JOIN admin_access g ON g.enabled=1 AND g.owner_id='grant:' || m.email
    WHERE m.enabled=1 AND COALESCE(m.hr_active,1)=1 AND m.email LIKE '%@%' AND `;
  async function superadmin(data,previous){
    const code=typeof data?.code==='string'?data.code.trim().toUpperCase():'';
    if(!code||code.length>40||!policy().superadmin||typeof data.password!=='string'||data.password.length>128)deny();
    throttle('admin:all',90);
    throttle('admin:'+code,6);
    const root=code==='CSLSUPERADMIN';
    const rows=root?[]:await sql.prepare(grantQuery+'UPPER(m.employee_code)=?').all(code);
    const user=rows.length===1?rows[0]:null;
    const saved=root?policy().superadmin:user?user.salt+':'+user.verifier:'';
    if(!await matches(data.password,saved))deny();
    attempts.delete('admin:'+code);
    return issue({email:root?'local:cslsuperadmin':'grant:'+user.email,mode:'admin',localVersion:digest(saved)},previous);
  }
  const gateCode=plant=>'admin_ch'+String(plant).padStart(2,'0');
  const gateCredential=plant=>sql.prepare('SELECT g.password_hash FROM gate_accounts g JOIN plant_names p ON p.plant=g.plant WHERE g.plant=? AND g.enabled=1 AND p.enabled=1').get(plant);
  async function manageGate(principal,data){
    if(!principal.superadmin||principal.email!=='local:cslsuperadmin')deny(403);
    const {plant,action}=data||{};
    if(!Number.isSafeInteger(plant)||plant<1||!['issue','reset','disable'].includes(action))deny(400);
    const code=gateCode(plant);
    const password=action==='disable'?null:randomBytes(18).toString('base64url');
    const hash=password?await passwordHash(password):null;
    await sql.transaction(async db=>{
      const site=await db.prepare('SELECT enabled FROM plant_names WHERE plant=?').get(plant);
      if(!site?.enabled)deny(400);
      await db.prepare('INSERT INTO gate_accounts(plant) VALUES(?) ON CONFLICT(plant) DO NOTHING').run(plant);
      const result=password?
        await db.prepare('UPDATE gate_accounts SET password_hash=?,enabled=1 WHERE plant=? AND enabled=?').run(hash,plant,action==='issue'?0:1):
        await db.prepare('UPDATE gate_accounts SET enabled=0 WHERE plant=? AND enabled=1').run(plant);
      if(!result.changes)deny(409);
      await db.prepare('INSERT INTO security_events(at,actor,action,target,details) VALUES(?,?,?,?,?)')
        .run(now(),principal.email,'gate.'+action,code,JSON.stringify({plant}));
    });
    forgetSessions(code);
    return password?{code,password}:{code};
  }
  async function manageGrant(principal,data){
    if(!principal.superadmin||principal.email!=='local:cslsuperadmin')deny(403);
    const {email,code,action}=data||{};
    if(typeof email!=='string'||!email.includes('@')||typeof code!=='string'||code.toUpperCase()==='CSLSUPERADMIN'||
       !['grant','revoke'].includes(action))deny(400);
    const key='grant:'+email;
    const password=action==='grant'?randomBytes(18).toString('base64url'):null;
    const [salt,verifier]=password?(await passwordHash(password)).split(':'):[];
    await sql.transaction(async db=>{
      const person=await db.prepare('SELECT email,enabled,hr_active FROM hrms_members WHERE email=? AND employee_code=?').get(email,code);
      if(!person||person.email!==email)deny(400);
      if(password){
        if(!person.enabled||person.hr_active===0||await db.prepare('SELECT owner_id FROM admin_access WHERE enabled=1 AND owner_id=?').get(key))deny(400);
        await db.prepare('INSERT INTO admin_access(owner_id,salt,verifier) VALUES(?,?,?) ON CONFLICT(owner_id) DO UPDATE SET salt=excluded.salt,verifier=excluded.verifier,enabled=1').run(key,salt,verifier);
      }else{
        const removed=await db.prepare('UPDATE admin_access SET enabled=0 WHERE enabled=1 AND owner_id=?').run(key);
        if(!removed.changes)deny(400);
      }
      await db.prepare('INSERT INTO security_events(at,actor,action,target,details) VALUES(?,?,?,?,?)')
        .run(now(),principal.email,'superadmin.'+action,email,'{}');
    });
    forgetSessions(key);
    return password?{password}:{ok:true};
  }
  function prune(){
    const time=now();
    for(const table of [sessions,pending,attempts]){
      for(const [id,value] of table)if(value.expires<=time || value.idle<=time)table.delete(id);
    }
  }
  function throttle(key,max){
    prune();
    const use=attempts.get(key)||{n:0,expires:now()+60000};
    if(use.n>=max)deny(429);
    use.n++;
    attempts.set(key,use);
  }
  function forgetSessions(email){
    for(const [id,value] of sessions)if(value.email===email)sessions.delete(id);
  }
  function logout(raw){if(raw)sessions.delete(digest(raw))}
  function issue(person,previous,until=Infinity){
    logout(previous);
    const raw=token();
    const lifetime=person.mode==='admin'?60*60_000:8*60*60_000;
    sessions.set(digest(raw),{...person,idle:now()+idleLimit,expires:Math.min(now()+lifetime,until)});
    return raw;
  }
  async function authenticate(raw,mode,active=false){
    if(!raw)deny();
    const key=digest(raw),current=sessions.get(key);
    if(!current||current.mode!==mode)deny();
    const expire=()=>{sessions.delete(key);deny()};
    if(current.expires<=now()||current.idle<=now())expire();
    let correct=false;
    if(mode==='admin'&&current.localVersion){
      let saved=policy().superadmin;
      if(current.email.startsWith('grant:')){
        const user=await sql.prepare(grantQuery+'m.email=?').get(current.email.slice(6));
        if(!user||!saved)expire();
        saved=user.salt+':'+user.verifier;
      }
      if(!saved||digest(saved)!==current.localVersion)expire();
      correct=true;
    }else if(mode==='admin'){
      const config=policy();
      if(current.tenant!==config.tenant||current.client!==config.client||current.context!==config.context||
        !Array.isArray(config.admins)||!config.admins.includes(current.oid))expire();
      correct=Array.isArray(config.correctors)&&config.correctors.includes(current.oid);
    }else if(current.gatePlant){
      const row=await gateCredential(current.gatePlant);
      if(!row?.password_hash||digest(row.password_hash)!==current.version)expire();
    }else{
      const row=await sql.prepare('SELECT password_hash FROM hrms_members WHERE enabled=1 AND COALESCE(hr_active,1)=1 AND email=?').get(current.email);
      const credential=row?.password_hash===null?policy().starter:row?.password_hash;
      if(!credential||digest(credential)!==current.version)expire();
    }
    if(sessions.get(key)!==current||current.expires<=now()||current.idle<=now())expire();
    if(active)current.idle=now()+idleLimit;
    return {email:current.email,...(current.gatePlant?{gatePlant:current.gatePlant}:{}),mode,correct,superadmin:mode==='admin'&&!!current.localVersion,expires:Math.min(current.expires,current.idle)};
  }
  // Recheck the HttpOnly session without counting navigation as user activity.
  async function resumeMode(raw){
    const mode=raw&&sessions.get(digest(raw))?.mode;
    if(!mode)return null;
    try{return (await authenticate(raw,mode)).mode}
    catch(error){
      if(error.status===401)return null;
      throw error;
    }
  }
  async function staff(data,previous){
    const code=typeof data?.code==='string'?data.code.trim().toUpperCase():'';
    if(!code||code.length>40)deny();
    throttle('staff:all',180);
    throttle('staff:'+code,6);
    const password=data.password;
    if(typeof password!=='string'||password.trim().length<6||password.length>128)deny();
    if(/^ADMIN_CH[0-9]+$/.test(code)){
      const plant=Number(code.slice(8));
      if(!Number.isSafeInteger(plant)||plant<1||plant>2147483647||gateCode(plant)!==code.toLowerCase()||data.activation!==undefined)deny();
      const row=await gateCredential(plant);
      if(!await matches(password,row?.password_hash))deny();
      attempts.delete('staff:'+code);
      return issue({email:gateCode(plant),gatePlant:plant,mode:'staff',version:digest(row.password_hash)},previous);
    }
    const rows=await sql.prepare("SELECT email,password_hash FROM hrms_members WHERE employee_code=? COLLATE NOCASE AND enabled=1 AND COALESCE(hr_active,1)=1 AND email LIKE '%@%'").all(code);
    const row=rows.length===1?rows[0]:null;
    const saved=row?.password_hash||'';
    const [salt,hash,check]=saved.split(':');
    let version=row?.password_hash===null?policy().starter:saved;
    if(data.activation!==undefined){
      if(typeof data.activation!=='string'||!/^([a-f0-9]{32})$/.test(data.activation)||salt!=='activate'||!(Number(hash)>now())||
        !/^[a-f0-9]{64}$/.test(check)||!timingSafeEqual(Buffer.from(check,'hex'),Buffer.from(digest(data.activation),'hex')))deny();
      version=await replacePassword(row,password,'staff.activated',Number(hash));
    }else if(!await matches(password,version))deny();
    attempts.delete('staff:'+code);
    return issue({email:row.email,mode:'staff',version:digest(version)},previous);
  }
  async function replacePassword(row,password,action,expires=Infinity){
    const version=await passwordHash(password);
    await sql.transaction(async db=>{
      if(expires<=now())deny();
      const result=row.password_hash===null
        ?await db.prepare('UPDATE members SET password_hash=? WHERE email=? AND enabled=1 AND password_hash IS NULL').run(version,row.email)
        :await db.prepare('UPDATE members SET password_hash=? WHERE email=? AND enabled=1 AND password_hash=?').run(version,row.email,row.password_hash);
      if(!result.changes)deny();
      await db.prepare('INSERT INTO security_events(at,actor,action,target,details) VALUES(?,?,?,?,?)')
        .run(now(),row.email,action,row.email,'{}');
    });
    forgetSessions(row.email);
    return version;
  }
  async function changePassword(raw,data){
    const {email,gatePlant}=await authenticate(raw,'staff');
    if(gatePlant)deny(403);
    throttle('password:'+email,6);
    const {password,newPassword}=data||{};
    if(typeof password!=='string'||password.length>128||typeof newPassword!=='string'||
       newPassword.trim().length<6||newPassword.length>128||password===newPassword)
      throw Object.assign(new Error('Choose a different password of 6 to 128 characters.'),{status:400});
    const row=await sql.prepare('SELECT email,password_hash FROM hrms_members WHERE enabled=1 AND COALESCE(hr_active,1)=1 AND email=?').get(email);
    if(!row)deny();
    const credential=row.password_hash===null?policy().starter:row.password_hash;
    if(!await matches(password,credential))
      throw Object.assign(new Error('Current password is incorrect.'),{status:400});
    await authenticate(raw,'staff');
    const version=await replacePassword(row,newPassword,'staff.password_changed');
    attempts.delete('password:'+email);
    return issue({email,mode:'staff',version:digest(version)},raw);
  }
  let discovery;
  async function begin(){
    throttle('entra:start',40);
    const cfg=policy();
    if(!guid.test(cfg.tenant)||!guid.test(cfg.client)||!/^c[1-9]\d?$/.test(cfg.context)||!Array.isArray(cfg.admins)||!cfg.admins.length||!secret)deny(403);
    const issuer=new URL('https://login.microsoftonline.com/'+cfg.tenant+'/v2.0');
    if(!discovery)discovery=oidc.discovery(issuer,cfg.client,secret,oidc.ClientSecretPost(secret),{execute:[oidc.enableNonRepudiationChecks]});
    const client=await discovery.catch(e=>{discovery=null;throw e});
    const bind=token(),state=oidc.randomState(),nonce=oidc.randomNonce();
    const verifier=oidc.randomPKCECodeVerifier();
    const url=oidc.buildAuthorizationUrl(client,{
      scope:'openid profile',redirect_uri:origin+'/auth/callback',prompt:'login',
      state,nonce,code_challenge_method:'S256',code_challenge:await oidc.calculatePKCECodeChallenge(verifier),
      claims:JSON.stringify({id_token:{acrs:{essential:true,value:cfg.context}}})
    });
    pending.set(digest(bind),{client,state,nonce,verifier,expires:now()+300000});
    return {bind,url};
  }
  async function finish(url,bind,previous){
    throttle('entra:finish',40);
    const id=digest(bind||''),flow=pending.get(id);
    pending.delete(id);
    if(!flow||flow.expires<=now()||url.searchParams.get('state')!==flow.state)deny();
    const result=await oidc.authorizationCodeGrant(flow.client,url,{
      pkceCodeVerifier:flow.verifier,expectedNonce:flow.nonce,expectedState:flow.state,idTokenExpected:true
    });
    const claims=result.claims();
    if(!(claims?.exp*1000>now()))deny();
    return issue(adminIdentity(claims,policy()),previous,claims.exp*1000);
  }
  return {idleLimit,resumeMode,staff,superadmin,manageGrant,manageGate,changePassword,logout,authenticate,forgetSessions,begin,finish,prune};
}
