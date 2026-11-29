import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/sc/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({viewport:{width:1600,height:1100}});
const url=pathToFileURL(path.join(root,'index.html')).href;
await page.goto(url+'#gallery');
const screens=await page.evaluate(()=>SCREENS.map(x=>x[0]));
const baseline=JSON.parse(await fs.readFile(path.join(root,'tools','qa','finish-baseline.json'),'utf8'));
const results=[];
for(const id of screens){
 await page.goto(url+'#'+id);await page.evaluate(()=>document.fonts.ready);
 const result=await page.evaluate(()=>({
  font:getComputedStyle(document.body).fontFamily,
  interLoaded:[...document.fonts].some(f=>f.family==='Inter'&&f.status==='loaded'),
  controls:[...document.querySelectorAll('button,input,select,textarea,a')].map(el=>({tag:el.tagName,action:el.dataset.action||'',type:el.getAttribute('type')||'',href:el.getAttribute('href')||'',text:el.textContent.trim(),disabled:el.disabled||false})),
  gridTemplates:[...document.querySelectorAll('.main-aside,.aside-main,.visual-workbench')].map(el=>({classes:el.className,columns:getComputedStyle(el).gridTemplateColumns})),
 }));
 const previous=baseline.layouts.find(x=>x.id===id&&x.viewport===1600);
 const controlsUnchanged=JSON.stringify(previous.controls)===JSON.stringify(result.controls);
 results.push({screen:id,font:result.font,interLoaded:result.interLoaded,controlsUnchanged,gridTemplates:result.gridTemplates});
}
const hash=crypto.createHash('sha256').update(await fs.readFile(path.join(root,'app.js'))).digest('hex');
const report={revision:'enterprise-ui-v4',basis:'shadcn/ui component patterns adapted to the existing HTML prototype',font:'Inter Variable — bundled locally',logicUnchanged:hash===baseline.logicHash,allControlsUnchanged:results.every(x=>x.controlsUnchanged),fontLoadedEverywhere:results.every(x=>x.interLoaded),notes:'Screen composition and features are preserved. The explicit font change alters text metrics; pixel-identical geometry is not asserted.',results};
await fs.writeFile(path.join(root,'docs','enterprise-ui-qa.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({logicUnchanged:report.logicUnchanged,allControlsUnchanged:report.allControlsUnchanged,fontLoadedEverywhere:report.fontLoadedEverywhere,screens:results.length},null,2));
await browser.close();
if(!report.logicUnchanged||!report.allControlsUnchanged||!report.fontLoadedEverywhere)process.exitCode=1;
