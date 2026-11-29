// Brand setup and the dashboard editor share field definitions and storage.
const brandSections = [
  {
    title: 'Brand essentials', description: 'Introduce the brand and the products you advertise.',
    fields: [
      {key:'name', label:'Brand name', required:true, placeholder:'e.g. Zariya Official'},
      {key:'category', label:'Fashion category', required:true, options:['Luxury prêt & unstitched','Ready-to-wear','Accessories','Footwear','Other']},
      {key:'description', label:'Product description', required:true, type:'textarea', placeholder:'What do you sell? What distinguishes your collection?'}
    ]
  },
  {
    title:'Audience', description:'Define who your campaigns should reach.',
    fields:[
      {key:'audience', label:'Target audience', required:true, type:'textarea', placeholder:'e.g. Women aged 22–45 shopping for occasion wear'},
      {key:'market', label:'Primary market', required:true, placeholder:'e.g. Lahore and Karachi, Pakistan'}
    ]
  },
  {
    title:'Creative direction', description:'Choose the defaults for campaign copy and imagery.',
    fields:[
      {key:'language', label:'Copy language', options:['Roman Urdu','English','Urdu']},
      {key:'voice', label:'Brand voice', options:['Elegant & warm','Confident & expressive','Minimal & understated']},
      {key:'treatment', label:'Visual treatment', options:['Lifestyle','Studio','Promotional']},
      {key:'accent', label:'Accent color', type:'color'}
    ]
  },
  {
    title:'Budget & references', description:'Optional planning details for future campaigns.',
    fields:[
      {key:'budget', label:'Monthly advertising budget (PKR)', type:'number', placeholder:'e.g. 150000'},
      ...[1,2,3].map(i => ({key:'reference-'+i, label:'Competitor reference '+i, type:'url', placeholder:'https://'}))
    ]
  }
];

function readBrandProfile() {
  try {
    const data = JSON.parse(localStorage.getItem('adaura-brand'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}
let brandData = readBrandProfile();

function storeBrandFields(form) {
  for (const control of form.querySelectorAll('[data-brand-field]')) {
    brandData[control.id] = control.value.trim();
  }
  try { localStorage.setItem('adaura-brand', JSON.stringify(brandData)); }
  catch { toast('Browser storage is unavailable. Your edits are available in this tab.'); return false; }
  return true;
}

function brandControl(f, requireEssentials) {
  const id = 'brand-' + f.key;
  const value = String(brandData[id] || '');
  const required = requireEssentials && f.required;
  const attrs = `id="${id}" data-brand-field aria-label="${esc(f.label)}" ${required ? 'required' : ''}`;
  let control;
  if (f.options) {
    control = `<select ${attrs}><option value="">Select…</option>${f.options.map(option => `<option ${value === option ? 'selected' : ''}>${esc(option)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    control = `<textarea ${attrs} rows="3" placeholder="${esc(f.placeholder)}">${esc(value)}</textarea>`;
  } else if (f.type === 'color') {
    control = `<div class="color-control"><input ${attrs} type="color" value="${/^#[0-9a-f]{6}$/i.test(value) ? value : '#176b50'}"><output for="${id}">${esc(value || '#176b50')}</output></div>`;
  } else {
    control = `<input ${attrs} type="${f.type || 'text'}" ${f.type === 'number' ? 'min="0" step="any"' : ''} placeholder="${esc(f.placeholder || '')}" value="${esc(value)}">`;
  }
  return `<label class="field brand-field"><span>${f.label}${required ? ' <b aria-hidden="true">*</b>' : ''}</span>${control}</label>`;
}

function onboarding() {
  const index = Math.min(Math.max(Number(state.brandStep) || 0, 0), brandSections.length - 1);
  const section = brandSections[index];
  return `<main class="brand-wizard"><aside class="setup-outline">${logo()}
    <ol>${brandSections.map((s,i) => `<li class="${i === index ? 'current' : ''}" ${i === index ? 'aria-current="step"' : ''}><span>${i+1}</span>${s.title}</li>`).join('')}</ol>
    <div class="setup-photo" aria-hidden="true"></div></aside>
    <div class="setup-workspace"><header class="setup-header"><h1>Brand setup</h1><button class="text-btn" data-action="brand-skip">Skip for now</button></header>
    <form id="brand-wizard-form" class="setup-sheet"><div class="wizard-progress">Step ${index+1} of ${brandSections.length}<progress max="4" value="${index+1}"></progress></div>
    <h2 tabindex="-1" id="wizard-title">${section.title}</h2><p>${section.description}</p>
    <div class="wizard-fields">${section.fields.map(f => brandControl(f,true)).join('')}</div>
    ${index === 3 ? '<a class="text-btn" href="#10-accounts-team">Manage advertising accounts</a>' : ''}
    <div class="wizard-actions">${index ? btn('Back','brand-back') : '<span></span>'}<button type="submit" class="btn primary">${index === 3 ? 'Finish setup' : 'Continue'}</button></div>
    <small>Saved in this browser. Edit these details later in Brand profile.</small></form></div></main>`;
}

function brandProfile() {
  const sections = brandSections.map(s => `<section class="profile-section" id="section-${s.fields[0].key}"><h2>${s.title}</h2>
    <div class="profile-fields">${s.fields.map(f => brandControl(f,false)).join('')}</div>
    ${s.fields.some(f => f.type === 'url') ? '<p class="profile-reference-note">Add up to three public competitor websites for planning context. An unavailable reference never blocks campaign creation.</p>' : ''}</section>`).join('');
  const budget = brandData['brand-budget'];
  const snapshot = [
    ['Category', brandData['brand-category']], ['Voice', brandData['brand-voice']],
    ['Copy language', brandData['brand-language']], ['Monthly budget', budget && Number.isFinite(Number(budget)) ? 'PKR '+Number(budget).toLocaleString() : '']
  ];
  const accent = /^#[0-9a-f]{6}$/i.test(brandData['brand-accent']) ? brandData['brand-accent'] : '#176b50';
  const palette = ['#143c2d', accent, '#e7dfce', '#f6f4ed'];
  return shell('03-brand-profile', title('','Brand profile','',btn('Save profile','save-brand','primary')) +
    `<div class="profile-layout"><aside class="profile-index"><div class="profile-cover"></div><h2>${esc(brandData['brand-name'] || 'Your brand')}</h2>
    <section class="profile-snapshot" aria-label="Brand snapshot"><h3>Brand snapshot</h3><dl>${snapshot.map(([key,value]) => `<div><dt>${key}</dt><dd>${esc(value || 'Not set')}</dd></div>`).join('')}</dl>
    <h3 class="snapshot-palette-title">Brand palette</h3><div class="snapshot-palette">${palette.map(color => `<span style="background:${color}" role="img" aria-label="${color}" title="${color}"></span>`).join('')}</div>
    <p>Profile updates apply to future campaigns. Completed campaigns keep their original context.</p></section>
    ${brandSections.map(s => `<button type="button" data-action="brand-section" data-target="section-${s.fields[0].key}">${s.title}</button>`).join('')}
    <a href="#10-accounts-team">Advertising accounts ${icon('external')}</a></aside>
    <form id="brand-editor">${sections}<div class="editor-actions">${btn('Save profile','save-brand')}${btn('Continue to campaign planning','brand-plan','primary')}</div></form></div>`);
}

function moveBrandStep(index) {
  state.brandStep = index;
  persist();
  render();
  document.getElementById('wizard-title')?.focus();
}

function handleBrandAction(action, button) {
  const wizard = document.getElementById('brand-wizard-form');
  if (action === 'brand-section') {
    document.getElementById(button.dataset.target)?.querySelector('input,select,textarea')?.focus();
  } else if (action === 'brand-skip' || action === 'brand-back') {
    storeBrandFields(wizard);
    if (action === 'brand-back') moveBrandStep(state.brandStep - 1);
    else { state.brandSetup = 'deferred'; persist(); location.hash = '04-overview'; }
  } else if (action === 'save-brand' || action === 'brand-plan') {
    const editor = document.getElementById('brand-editor');
    if (editor.reportValidity() && storeBrandFields(editor)) {
      const essentials = brandSections.flatMap(s => s.fields).filter(f => f.required);
      state.brandSetup = essentials.every(f => brandData['brand-'+f.key]) ? 'complete' : 'deferred';
      persist();
      if (action === 'brand-plan') location.hash = '05-campaign-brief';
      else {render(); toast('Brand profile saved.');}
    }
  } else return false;
  return true;
}

document.addEventListener('input', event => {
  const field = event.target;
  if (!field.hasAttribute('data-brand-field')) return;
  field.setCustomValidity('');
  if (field.type === 'color') field.nextElementSibling.textContent = field.value;
  if (field.form?.id === 'brand-wizard-form') storeBrandFields(field.form);
});
document.addEventListener('submit', event => {
  if (event.target.id === 'brand-editor') {
    event.preventDefault();
    handleBrandAction('save-brand');
    return;
  }
  if (event.target.id !== 'brand-wizard-form') return;
  event.preventDefault();
  for (const field of event.target.querySelectorAll('[required]')) {
    if (!field.value.trim()) { field.setCustomValidity('Enter a value to continue.'); field.reportValidity(); return; }
  }
  if (!storeBrandFields(event.target)) return;
  const index = state.brandStep || 0;
  if (index < brandSections.length - 1) moveBrandStep(index + 1);
  else {
    const missing = brandSections.findIndex(s => s.fields.some(f => f.required && !brandData['brand-'+f.key]));
    if (missing >= 0) { moveBrandStep(missing); return; }
    state.brandSetup = 'complete'; state.brandStep = 0; persist(); location.hash = '04-overview';
  }
});
