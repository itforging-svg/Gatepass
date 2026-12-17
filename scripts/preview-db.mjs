import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';

// A disposable database for the loopback preview and integration tests only.
export function previewDatabase(){
  const sqlite=new DatabaseSync(':memory:');
  const dir=new URL('../drizzle/',import.meta.url);
  for(const name of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())
    sqlite.exec(readFileSync(new URL(name,dir),'utf8'));
  let tail=Promise.resolve();
  const transaction=async fn=>{
    const prev=tail;
    let release;
    tail=new Promise(resolve=>{release=resolve});
    await prev;
    try{
      sqlite.exec('BEGIN IMMEDIATE');
      const value=await fn(inner);
      sqlite.exec('COMMIT');
      return value;
    }catch(error){if(sqlite.isTransaction)sqlite.exec('ROLLBACK');throw error}
    finally{release()}
  };
  const inner={
    prepare(query){
      const statement=sqlite.prepare(query);
      let args=[];
      return {
        bind(...v){args=v;return this},
        get:(...v)=>statement.get(...v),first:()=>statement.get(...args),
        all(...v){const rows=statement.all(...(v.length?v:args));return this.bound?{results:rows}:rows},
        run(...v){const meta=statement.run(...(v.length?v:args));return {...meta,meta}},
        query,values:()=>args
      };
    },
    transaction:fn=>fn(inner),
    batch:async items=>{for(const stmt of items)await stmt.run()}
  };
  return {sqlite,transaction,prepare:inner.prepare,batch:items=>transaction(tx=>tx.batch(items))};
}
