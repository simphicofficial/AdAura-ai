import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
const require=createRequire(import.meta.url);
const bundled='C:/Users/sc/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/';
const {chromium}=require(bundled+'playwright');
const sharp=require(bundled+'sharp');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({viewport:{width:1600,height:1100},deviceScaleFactor:1.5});
await page.addStyleTag({content:'body{position:relative;min-height:100vh} .sidebar{position:absolute;min-height:100vh;height:100%}'});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto(pathToFileURL(path.join(root,'index.html')).href);
await page.evaluate(()=>{localStorage.clear();state=createDemoState();state.planApproved=true;state.modelSource='ai';state.modelGenerated=true;state.modelRevision=1;state.model=state.generatedModel={key:'ai-1-0',name:'Studio model',source:'ai',src:'assets/model-neutral-studio.png'};state.product={key:'sample-emerald',name:'Emerald chiffon  · sample garment',src:'assets/emerald-product-flatlay.png',sample:true};state.fitting={modelKey:state.model.key,productKey:state.product.key,src:PHOTOS[1],version:1};state.fitAccepted=true});
const screens=await page.evaluate(()=>SCREENS);
const results=[];
for(const [id,title] of screens){
 await page.goto(pathToFileURL(path.join(root,'index.html')).href+'#'+id);
 await page.addStyleTag({content:'body{position:relative;min-height:100vh} .sidebar{position:absolute;min-height:100vh;height:100%}'});
 await page.evaluate(()=>document.fonts.ready);
 await page.waitForTimeout(120);
 const checks=await page.evaluate(()=>({width:innerWidth,bodyWidth:document.body.scrollWidth,height:document.body.scrollHeight,missingImages:[...document.images].filter(i=>!i.complete||i.naturalWidth===0).map(i=>i.src),overflow:[...document.querySelectorAll('h1,h2,h3,p,.btn,.badge')].filter(e=>e.scrollWidth>e.clientWidth+3&&getComputedStyle(e).display!=='inline').map(e=>e.textContent.trim().slice(0,80))}));
 await page.screenshot({path:path.join(root,'screens',id+'.png'),fullPage:true});
 results.push({id,title,...checks});
}
// Additional states supplement the fifteen primary screens.
await page.goto(pathToFileURL(path.join(root,'index.html')).href+'#09-publishing');
await page.addStyleTag({content:'body{position:relative;min-height:100vh} .sidebar{position:absolute;min-height:100vh;height:100%}'});
await page.evaluate(()=>{state.approved=true;state.confirmed=true;state.submission='failed';render()});
await page.screenshot({path:path.join(root,'screens','14-publishing-recovery.png'),fullPage:true});
await page.goto(pathToFileURL(path.join(root,'index.html')).href+'#13-billing');
await page.addStyleTag({content:'body{position:relative;min-height:100vh} .sidebar{position:absolute;min-height:100vh;height:100%}'});
await page.getByRole('button',{name:'Preview failed renewal'}).click();
await page.screenshot({path:path.join(root,'screens','15-billing-read-only.png'),fullPage:false});
await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
// Capture both alternate preparation states as well as the primary AI-model/fit-result views.
await page.goto(pathToFileURL(path.join(root,'index.html')).href+'#06a-fashion-model');
await page.evaluate(()=>{state.modelSource='upload';state.model=state.uploadedModel={key:'upload-example',name:'Campaign model.jpg',source:'upload',src:'assets/model-neutral-studio.png'};render()});
await page.addStyleTag({content:'body{position:relative;min-height:100vh} .sidebar{position:absolute;min-height:100vh;height:100%}'});
await page.screenshot({path:path.join(root,'screens','16-model-upload.png'),fullPage:true});
await page.goto(pathToFileURL(path.join(root,'index.html')).href+'#06b-product-fitting');
await page.evaluate(()=>{state.product=null;invalidateFitting();render()});
await page.addStyleTag({content:'body{position:relative;min-height:100vh} .sidebar{position:absolute;min-height:100vh;height:100%}'});
await page.screenshot({path:path.join(root,'screens','17-fitting-inputs.png'),fullPage:true});
await page.goto(pathToFileURL(path.join(root,'index.html')).href+'#04-overview');
await page.evaluate(()=>{sidebarCollapsed=true;applySidebarState()});
await page.addStyleTag({content:'body{position:relative;min-height:100vh} .sidebar{position:absolute;min-height:100vh;height:100%}'});
await page.screenshot({path:path.join(root,'screens','18-sidebar-collapsed.png'),fullPage:true});
const tiles=[];const tileW=480,tileH=390,gap=24;
for(let i=0;i<screens.length;i++){
 const [id,title]=screens[i];
 const shot=await sharp(path.join(root,'screens',id+'.png')).resize({width:tileW,height:330,fit:'contain',background:'#f8f7f6'}).png().toBuffer();
 tiles.push({input:shot,left:gap+(i%3)*(tileW+gap),top:gap+Math.floor(i/3)*(tileH+gap)});
 const svg=Buffer.from(`<svg width="480" height="50"><rect width="480" height="50" fill="white"/><text x="16" y="30" font-family="Segoe UI" font-size="16" fill="#31293a">${String(i+1).padStart(2,'0')} / ${title.replaceAll('&','&amp;')}</text></svg>`);
 tiles.push({input:svg,left:gap+(i%3)*(tileW+gap),top:gap+Math.floor(i/3)*(tileH+gap)+330});
}
await sharp({create:{width:3*(tileW+gap)+gap,height:Math.ceil(screens.length/3)*(tileH+gap)+gap,channels:3,background:'#edeaf0'}}).composite(tiles).png().toFile(path.join(root,'Adaura-design-contact-sheet.png'));
await fs.writeFile(path.join(root,'docs','visual-qa.json'),JSON.stringify({viewport:{width:1600,height:1100},deviceScaleFactor:1.5,errors,results},null,2));
console.log(JSON.stringify({errors,screenCount:results.length,issues:results.filter(r=>r.missingImages.length||r.overflow.length||r.bodyWidth>r.width)},null,2));
await browser.close();
