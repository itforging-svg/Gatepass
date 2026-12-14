import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
const read=async path=>(await readFile(path,'utf8')).replace(/^\uFEFF/,'');
const assets={};
for(const name of ['index.html','style.css','access.js','app.js']) assets[name]=await read('src/'+name);
await mkdir('dist/server',{recursive:true});
await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js','const assets = '+JSON.stringify(assets)+';\n'+await read('src/worker.mjs'));
await cp('.openai/hosting.json','dist/.openai/hosting.json');
await cp('drizzle','dist/drizzle',{recursive:true});
