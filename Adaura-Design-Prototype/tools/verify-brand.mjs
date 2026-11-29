import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('C:/Users/sc/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const url = new URL('../index.html',import.meta.url).href;
try {
  for (const width of [390,1440]) {
    const page = await browser.newPage({viewport:{width,height:900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button',{name,exact:true});
    const field = key => page.locator('#brand-'+key);
    await page.goto(url+'#01-authentication');
    await button('Sign in to workspace').click();
    await button('Continue').click();
    assert.equal(await field('name').evaluate(el=>el.validity.valueMissing), true);
    await field('name').fill('Test & Co');
    await field('category').selectOption('Accessories');
    await field('description').fill('Handmade leather bags');
    await button('Continue').click();
    await field('audience').fill('Commuters');
    await button('Skip for now').click();
    await page.getByRole('link',{name:'Edit brand profile',exact:true}).click();
    assert.equal(await field('audience').inputValue(),'Commuters');
    await field('market').fill('Lahore');
    await field('voice').selectOption('Minimal & understated');
    await button('Save profile').first().click();
    await page.goto(url+'#02-onboarding');
    await page.reload();
    assert.equal(await field('market').inputValue(),'Lahore');
    await button('Back').click();
    assert.equal(await field('name').inputValue(),'Test & Co');
    await button('Continue').click(); await button('Continue').click();
    assert.equal(await field('voice').inputValue(),'Minimal & understated');
    await field('language').selectOption('English');
    await field('treatment').selectOption('Studio');
    await field('accent').fill('#223344');
    await button('Continue').click();
    await field('budget').fill('42000'); await field('reference-1').fill('https://example.com');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    await button('Finish setup').click();
    await page.waitForURL(url+'#04-overview');
    assert.equal(await page.getByText('Resume setup',{exact:true}).count(),0);
    await page.goto(url+'#03-brand-profile');
    for (const [key,value] of Object.entries({name:'Test & Co',accent:'#223344',budget:'42000','reference-1':'https://example.com',language:'English',treatment:'Studio'})) {
      assert.equal(await field(key).inputValue(),value);
    }
    await page.goto(url+'#01-authentication'); await button('Sign in to workspace').click();
    await page.waitForURL(url+'#04-overview');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Brand setup passed at '+width+'px');
  }
} finally { await browser.close(); }
