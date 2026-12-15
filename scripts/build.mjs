import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
const read=async path=>(await readFile(path,'utf8')).replace(/^\uFEFF/,'');
const assets={};
for(const name of ['index.html','style.css','access.js','app.js']) assets[name]=await read('src/'+name);
const license=await read('src/vendor/fflate-LICENSE.txt');
assets['app.js']+='\n/*! fflate 0.8.2\n'+license+'\n*/\n'+await read('src/vendor/fflate-0.8.2.js')
  +';\n'+await read('src/workbook.js')+'\n'+await read('src/bulk.js')+'\n'+await read('src/hrms.js');
await mkdir('dist/server',{recursive:true});
await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js','const assets = '+JSON.stringify(assets)+';\n'+await read('src/import.mjs')+'\n'+await read('src/worker.mjs'));
await cp('.openai/hosting.json','dist/.openai/hosting.json');
await cp('drizzle','dist/drizzle',{recursive:true});