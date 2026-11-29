// Verify the user's final-revision constraint: identical layout and app logic.
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/sc/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const mode=process.argv[2]||'compare';
const target=path.join(root,'tools','qa','finish-baseline.json');
await fs.mkdir(path.dirname(target),{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({viewport:{width:1600,height:1100}});
const url=pathToFileURL(path.join(root,'index.html')).href;
await page.goto(url+'#gallery');
const screens=await page.evaluate(()=>SCREENS.map(x=>x[0]));
const layouts=[];
for(const width of [1600,1280]){
 await page.setViewportSize({width,height:1100});
 for(const id of screens){
  await page.goto(url+'#'+id);
  await page.evaluate(()=>document.fonts.ready);
  const geometry=await page.evaluate(()=>({
   height:document.body.scrollHeight,width:document.body.scrollWidth,
   elements:[...document.querySelectorAll('#app *')].map(el=>{
    const r=el.getBoundingClientRect();
    return {tag:el.tagName,classes:el.className?.baseVal??el.className,x:r.x,y:r.y,w:r.width,h:r.height};
   }),
   controls:[...document.querySelectorAll('button,input,select,textarea,a')].map(el=>({tag:el.tagName,action:el.dataset.action||'',type:el.getAttribute('type')||'',href:el.getAttribute('href')||'',text:el.textContent.trim(),disabled:el.disabled||false}))
  }));
  layouts.push({id,viewport:width,...geometry});
 }
}
const logicHash=crypto.createHash('sha256').update(await fs.readFile(path.join(root,'app.js'))).digest('hex');
if(mode==='baseline'){
 await fs.writeFile(target,JSON.stringify({logicHash,layouts}));
 console.log(JSON.stringify({baselineScreens:layouts.length,logicHash}));
}else{
 const before=JSON.parse(await fs.readFile(target,'utf8'));
 const differences=[];
 for(let i=0;i<layouts.length;i++){
  const a=before.layouts[i],b=layouts[i];
  if(JSON.stringify(a)!==JSON.stringify(b)){
   let changed=0;
   for(let j=0;j<Math.max(a.elements.length,b.elements.length);j++)if(JSON.stringify(a.elements[j])!==JSON.stringify(b.elements[j]))changed++;
   differences.push({screen:b.id,width:b.viewport,changedElements:changed,controlsUnchanged:JSON.stringify(a.controls)===JSON.stringify(b.controls)});
  }
 }
 const result={revision:'v3-final',screensCompared:layouts.length,logicUnchanged:before.logicHash===logicHash,identicalGeometry:differences.length===0,differences};
 await fs.writeFile(path.join(root,'docs','final-revision-qa.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify(result,null,2));
 if(!result.logicUnchanged||!result.identicalGeometry)process.exitCode=1;
}
await browser.close();
