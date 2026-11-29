import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require('C:/Users/sc/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const sharp=require('C:/Users/sc/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const url=pathToFileURL(path.join(root,'index.html')).href;
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const page=await browser.newPage({viewport:{width:1600,height:1100}});
const errors=[],checks=[],layout=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto(url+'#05-campaign-brief');
await page.locator('#campaign-name').fill('Unsaved campaign name');
await page.getByRole('button',{name:'Toggle navigation',exact:true}).click();
assert(await page.locator('body').evaluate(e=>e.classList.contains('sidebar-collapsed')));
assert.equal(await page.locator('#campaign-name').inputValue(),'Unsaved campaign name');
assert.equal(await page.getByRole('button',{name:'Toggle navigation',exact:true}).getAttribute('aria-expanded'),'false');
checks.push('Collapse preserves unsaved form fields and exposes the correct expanded state.');
await page.goto(url+'#04-overview');await page.reload();
assert(await page.locator('body').evaluate(e=>e.classList.contains('sidebar-collapsed')));
assert.equal(await page.locator('.sidebar .nav').first().getAttribute('aria-label'),'Campaign desk');
checks.push('Collapsed preference survives navigation/reload; icon links retain accessible labels.');
await page.getByRole('button',{name:'Toggle navigation',exact:true}).focus();await page.keyboard.press('Space');
assert.equal(await page.getByRole('button',{name:'Toggle navigation',exact:true}).getAttribute('aria-expanded'),'true');
checks.push('Navigation can be expanded with the keyboard.');
await page.getByRole('button',{name:'Prototype',exact:true}).click();
assert(await page.getByRole('dialog').getByText('AI generation',{exact:false}).isVisible());
await page.keyboard.press('Escape');checks.push('Prototype boundaries remain available through the header disclosure.');
await page.evaluate(()=>{state=createDemoState();state.planApproved=true;state.modelSource='ai';state.modelGenerated=true;state.modelRevision=1;state.model=state.generatedModel={key:'ai-1-0',name:'Studio model',source:'ai',src:'assets/model-neutral-studio.png'};state.product={key:'sample-emerald',name:'Emerald chiffon',src:'assets/emerald-product-flatlay.png',sample:true};state.fitting={modelKey:state.model.key,productKey:state.product.key,src:PHOTOS[1],version:1};state.fitAccepted=true;persist()});
const screens=await page.evaluate(()=>SCREENS);
for(const width of [1280,1600]){
 await page.setViewportSize({width,height:1100});
 for(const collapsed of [false,true]){
  await page.evaluate(value=>{sidebarCollapsed=value;applySidebarState()},collapsed);
  for(const [id] of screens){
   await page.goto(url+'#'+id);await page.evaluate(()=>document.fonts.ready);
   await page.evaluate(()=>Promise.all([...document.images].map(i=>i.decode().catch(()=>{}))));
   const result=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth,missing:[...document.images].filter(i=>!i.naturalWidth).map(i=>i.src),font:getComputedStyle(document.body).fontFamily}));
   assert(result.document<=width+1,`Overflow ${id} at ${width}, collapsed=${collapsed}`);assert.deepEqual(result.missing,[]);assert(result.font.includes('Instrument Sans'));
   layout.push({id,width,collapsed,...result});
  }
 }
}
checks.push('All 15 screens fit 1280/1600 px in expanded and collapsed modes, with Instrument Sans and complete image assets.');
await page.setViewportSize({width:760,height:1000});await page.goto(url+'#04-overview');
await page.evaluate(()=>{sidebarCollapsed=true;applySidebarState()});
await page.getByRole('button',{name:'Toggle navigation',exact:true}).click();
assert.equal(await page.getByRole('button',{name:'Toggle navigation',exact:true}).getAttribute('aria-expanded'),'true');
await page.setViewportSize({width:680,height:1000});
assert(await page.getByRole('button',{name:'Close navigation',exact:true}).isVisible());
await page.getByRole('button',{name:'Close navigation',exact:true}).click({position:{x:500,y:40}});
assert(await page.locator('body').evaluate(e=>e.classList.contains('sidebar-collapsed')));
checks.push('Small-screen navigation expands and closes through its backdrop.');
assert.deepEqual(errors,[]);
await fs.writeFile(path.join(root,'docs','ui-polish-qa.json'),JSON.stringify({date:'2026-11-25',checks,layout,errors},null,2));
// Render portable vector-brand previews without a font or network dependency.
for(const variant of ['dark','light'])await sharp(path.join(root,'assets',`adaura-logo-${variant}.svg`)).resize({width:1200}).png().toFile(path.join(root,'assets',`adaura-logo-${variant}.png`));
const brandLogo=await sharp(path.join(root,'assets','adaura-logo-light.svg')).resize({width:670}).png().toBuffer();
await sharp({create:{width:1100,height:540,channels:4,background:'#176b50'}}).composite([{input:brandLogo,left:215,top:168}]).png().toFile(path.join(root,'assets','adaura-brand-preview.png'));
console.log(JSON.stringify({checks:checks.length,layoutChecks:layout.length,errors},null,2));
await browser.close();
