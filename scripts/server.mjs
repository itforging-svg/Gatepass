import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {isIPv4} from 'node:net';
import {createIdentity} from './identity.mjs';
import {createHrms} from './hrms.mjs';
import {workerDb} from './gatepass-db.mjs';
import worker,{expirePasses} from '../dist/server/index.js';

export function policy(){
  if(!process.env.GATEPASS_POLICY)return {};
  return JSON.parse(readFileSync(process.env.GATEPASS_POLICY,'utf8').replace(/^\uFEFF/,''));
}
export function createGatepass(sql,{origin,port=8174,settings=policy,secret=process.env.GATEPASS_ENTRA_SECRET,allowLanHttp=false,
  schedule=false,enableHrms=true,now=Date.now}={}){
  const external=new URL(origin);
  const secure=external.protocol==='https:';
  const lanHttp=allowLanHttp===true&&isIPv4(external.hostname)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(external.hostname)
    &&origin==='http://'+external.hostname+':8080';
  if(!secure&&!lanHttp&&external.hostname!=='127.0.0.1')throw Error('HTTPS required.');
  if(lanHttp)secret=undefined;
  const allowed=new Set([external.host]);
  if(port!==null)allowed.add('127.0.0.1:'+port); // Only proxied sites have a backend Host.
  const cookie=(secure?'__Host-':'')+'gatepass';
  const flags='; Path=/; HttpOnly'+(secure?'; Secure':'');
  const session=value=>cookie+'='+value+flags+'; SameSite=Strict'+(value?'':'; Max-Age=0');
  const binding=value=>cookie+'-login='+value+flags+'; SameSite=Lax; Max-Age='+(value?'300':'0');
  const auth=createIdentity(sql,{origin,policy:settings,secret,now});
  const DB=workerDb(sql);
  const hrms=enableHrms?createHrms(sql,{forgetSessions:auth.forgetSessions,targets:()=>settings().hrms||[]}):null;
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    function reply(status,data){
      res.writeHead(status,{'Content-Type':'application/json'});
      res.end(JSON.stringify(data));
    }
    try{
      const url=new URL(req.url,origin);
      const path=url.pathname,get=req.method==='GET';
      if(!allowed.has(req.headers.host)||url.origin!==origin||(!get&&(req.method!=='POST'||req.headers.origin!==origin||
        !req.headers['content-type']?.startsWith('application/json'))))return reply(403,{error:'Use the GatePass site.'});
      const cookies=new Map((req.headers.cookie||'').split(';').map(pair=>pair.trim().split('=')));
      const previous=cookies.get(cookie);
      if(get&&path==='/auth/start'){
        const result=await auth.begin();
        res.writeHead(302,{'Set-Cookie':binding(result.bind),Location:result.url.href});
        return res.end();
      }
      if(get&&path==='/auth/callback'){
        const value=await auth.finish(url,cookies.get(cookie+'-login'),previous);
        res.writeHead(303,{'Set-Cookie':[binding(''),session(value)],Location:'/admin#signed-in'});
        return res.end();
      }
      const chunks=[];
      let size=0;
      for await(const part of req){
        size+=part.length;
        if(size>(path==='/api/manage/import'?600000:65536))return reply(413,{error:'Request too large.'});
        chunks.push(part);
      }
      const body=Buffer.concat(chunks);
      if(get&&path==='/api/login'){
        const resumeMode=await auth.resumeMode(previous);
        return reply(200,{local:true,resumeMode,hrms:!!hrms,superadmin:!!settings().superadmin,starter:!!settings().starter,owner:!!(settings().admins?.length&&secret),idleMs:auth.idleLimit});
      }
      if(!get&&path==='/api/local/sign-out'){
        auth.logout(previous);
        res.setHeader('Set-Cookie',session(''));
        return reply(200,{});
      }
      if(!get&&['/api/local/sign-in','/api/local/superadmin','/api/local/password'].includes(path)){
        let data;
        try{data=JSON.parse(body.toString())}catch{return reply(400,{error:'Invalid request.'})}
        const raw=path==='/api/local/password'?await auth.changePassword(previous,data):
          path==='/api/local/superadmin'?await auth.superadmin(data,previous):await auth.staff(data,previous);
        res.setHeader('Set-Cookie',session(raw));
        return reply(200,{});
      }
      const mode=req.headers['x-gate-mode']||'staff';
      let principal;
      if(path.startsWith('/api/')){
        principal=await auth.authenticate(previous,mode,path==='/api/activity'&&!get);
        res.setHeader('X-Session-Until',String(principal.expires));
        res.setHeader('X-Session-Remaining',String(Math.max(1,principal.expires-now())));
        if(!get&&['/api/manage/superadmin','/api/manage/gate-account'].includes(path)){
          let data;
          try{data=JSON.parse(body.toString())}catch{return reply(400,{error:'Invalid request.'})}
          if(path==='/api/manage/gate-account')return reply(200,await auth.manageGate(principal,data));
          return reply(200,await auth.manageGrant(principal,data));
        }
        if(!get&&path==='/api/activity')return reply(200,{});
      }
      const headers=new Headers({'X-Gate-Mode':mode});
      if(!get){headers.set('origin',origin);headers.set('content-type','application/json')}
      const response=await worker.fetch(new Request(url,{method:req.method,headers,body:!get?body:undefined}),
        {DB,principal,hrms,localAuth:{forgetSessions:auth.forgetSessions,starterEnabled:!!settings().starter}});
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    }catch(e){
      if(res.headersSent)return res.end();
      const status=[400,401,403,429].includes(e.status)?e.status:500;
      if(req.url.startsWith('/auth/')){
        res.writeHead(303,{Location:'/admin#unavailable','Set-Cookie':binding('')});
        return res.end();
      }
      reply(status,{error:status===500?'GatePass could not complete the request.':e.message});
    }
  });
  server.on('listening',()=>{
    let running=false;
    const tick=async()=>{
      if(running)return;
      running=true;
      try{
        auth.prune();
        await expirePasses(DB);
        if(schedule&&hrms)await hrms.tick();
      }catch{console.error('GatePass maintenance failed. Check database access and sync history.')}
      finally{running=false}
    };
    const timer=setInterval(tick,30000);
    server.once('close',()=>clearInterval(timer));
    void tick();
  });
  return server;
}
