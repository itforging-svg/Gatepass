import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync,sign} from 'node:crypto';
import {workerDb} from '../scripts/gatepass-db.mjs';
import {previewDatabase} from '../scripts/preview-db.mjs';
import worker from '../dist/server/index.js';

export function fixture({starterEnabled=false}={}){
  const sql=previewDatabase(),db=sql.sqlite,DB=workerDb(sql);
  db.exec("INSERT INTO plant_names(plant,name) VALUES(1,'Alpha'),(2,'Beta')");
  const origin='http://localhost';
  const operator=randomUUID(),email=code=>code.toLowerCase()+'@chandansteel.net';
  const admin='entra:'+operator;
  async function call(who,path,body,status=200){
    const principal=typeof who==='object'?who:who==='superadmin'?{mode:'admin',email:'local:cslsuperadmin',superadmin:true,correct:true}:who==='admin'||who==='corrector'?
      {mode:'admin',email:admin,correct:who==='corrector'}:{mode:'staff',email:email(who)};
    const headers={origin,'content-type':'application/json','X-Gate-Mode':principal.mode};
    const req=new Request(origin+'/api/'+path,{headers,method:body?'POST':'GET',body:JSON.stringify(body)});
    const res=await worker.fetch(req,{DB,principal,localAuth:{starterEnabled,forgetSessions(){}}});
    const data=await res.json();
    assert.equal(res.status,status,who+' '+path+' '+(data.error||''));
    return data;
  }
  const manage=(path,body,status)=>call('admin','manage/'+path,body,status);
  const assign=(code,role='Employee',opts={})=>manage('member',{code,role,name:code,plant:1,department:'QA',...opts});
  const request=(code)=>call(code,'passes',{date:new Date(Date.now()+19800000).toISOString().slice(0,10),reason:'Private details',
    due:Date.now()+3600000,key:randomUUID()});
  return {db,sql,DB,operator,admin,call,manage,assign,email,request};
}

// An entirely in-process identity provider for integration tests. Never contacts Entra.
export function fakeProvider(operator){
  const config={tenant:randomUUID(),client:randomUUID(),context:'c1',admins:[operator],correctors:[]};
  const issuer='https://login.microsoftonline.com/'+config.tenant+'/v2.0';
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const jwk={...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
  const encode=object=>Buffer.from(JSON.stringify(object)).toString('base64url');
  const claims={tid:config.tenant,aud:config.client,oid:operator,acrs:['c1'],sub:'fixture',iss:issuer};
  function respond(input){
    const url=new URL(input);
    assert.equal(url.hostname,'login.microsoftonline.com');
    if(url.pathname.endsWith('/openid-configuration'))return Response.json({
      issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',jwks_uri:issuer+'/keys',
      id_token_signing_alg_values_supported:['RS256'],response_types_supported:['code'],subject_types_supported:['public']
    });
    if(url.pathname.endsWith('/keys'))return Response.json({keys:[jwk]});
    assert.ok(url.pathname.endsWith('/token'));
    const iat=Math.floor(Date.now()/1000);
    const data=encode({alg:'RS256',kid:'fixture'})+'.'+encode({...claims,iat,exp:iat+7200});
    const id_token=data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
    return Response.json({id_token,access_token:'fixture',token_type:'Bearer',expires_in:3600});
  }
  const callback=url=>{
    claims.nonce=url.searchParams.get('nonce');
    const target=new URL(url.searchParams.get('redirect_uri'));
    target.searchParams.set('code',randomUUID());
    target.searchParams.set('state',url.searchParams.get('state'));
    return target;
  };
  return {config,claims,callback,fetch:async url=>respond(url)};
}
