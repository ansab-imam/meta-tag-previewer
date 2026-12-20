// UI wiring: reads the form, renders the previews, checks and tags,
// and remembers inputs in localStorage.
(function () {
  'use strict';

  const STORAGE_KEY = 'meta-tag-previewer:v1';
  const DEFAULTS = {
    title: 'Website Design for Small Restaurants, Cafés and Food Trucks | Northwind Studio',
    description: 'Simple, fast websites for restaurants and cafés. Menus you can update yourself, online bookings and clear pricing. See recent work and get a quote.',
    url: 'https://northwind.example.com/services/restaurant-websites',
    siteName: 'Northwind Studio', ogType: 'website',
    image: 'https://northwind.example.com/img/restaurant-share.png',
    imageAlt: 'A restaurant website shown on a laptop and a phone',
    twitterCard: 'summary_large_image',
    ogTitle: '', ogDescription: '', twitterTitle: '', twitterDescription: '', twitterImage: '',
  };
  const FIELDS = MetaTags.FIELDS;
  const OVERRIDES = ['ogTitle', 'ogDescription', 'twitterTitle', 'twitterDescription', 'twitterImage'];
  const LEVELS = { error: 'Fix', warning: 'Warning', info: 'Tip' };
  const EMPTY = Object.fromEntries(FIELDS.map((k) => [k, '']));
  const COPY_HINT = 'Paste these inside the <head> of the page, replacing the old ones.';

  const $ = (id) => document.getElementById(id);
  const images = new Map(); // url -> { state: 'loading' | 'ready' | 'failed', width, height }
  let imageTimer = 0;

  function load() {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
  }

  function save(state) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
  }

  function readForm() {
    const state = { loadImage: $('loadImage').checked };
    FIELDS.forEach((k) => { state[k] = $(k).value; });
    return state;
  }

  // Imported pages can use card types that are not in the list (for example "player").
  function ensureCardOption(value) {
    const select = $('twitterCard');
    if (![...select.options].some((o) => o.value === value)) select.add(new Option(value, value));
  }

  function writeForm(state) {
    ensureCardOption(state.twitterCard);
    FIELDS.forEach((k) => { $(k).value = state[k]; });
    $('loadImage').checked = Boolean(state.loadImage);
    $('overrides').open = OVERRIDES.some((k) => state[k]);
  }

  function setCount(id, text, over) {
    $(id).textContent = text;
    $(id).classList.toggle('over', over);
  }

  function requestImages(urls) {
    clearTimeout(imageTimer);
    const wanted = urls.filter((u) => u && !images.has(u));
    if (!wanted.length) return;
    // Wait until typing stops, so half-typed addresses are not requested.
    imageTimer = setTimeout(() => wanted.forEach((src) => {
      images.set(src, { state: 'loading' });
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.onload = () => { images.set(src, { state: 'ready', width: img.naturalWidth, height: img.naturalHeight }); render(); };
      img.onerror = () => { images.set(src, { state: 'failed' }); render(); };
      img.src = src;
    }), 700);
  }

  function renderShot(box, src, loadImage) {
    const entry = loadImage ? images.get(src) : undefined;
    const state = entry ? entry.state : 'idle';
    const key = `${state} ${src}`;
    box.hidden = !src && !box.closest('#x-small');
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    if (state === 'ready') {
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      img.src = src;
      box.replaceChildren(img);
      return;
    }
    const label = document.createElement('span');
    label.textContent = !src ? 'No image' : state === 'failed' ? 'Image could not be loaded' : 'Share image';
    box.replaceChildren(label);
  }

  function renderChecks(list) {
    const items = list.length ? list : [{ level: 'ok', message: 'No problems found.' }];
    const key = JSON.stringify(items);
    if ($('checks').dataset.key === key) return; // avoid repeating the same list to screen readers
    $('checks').dataset.key = key;
    $('checks').replaceChildren(...items.map((item) => {
      const li = document.createElement('li');
      li.className = `is-${item.level}`;
      if (LEVELS[item.level]) {
        const label = document.createElement('strong');
        label.textContent = LEVELS[item.level];
        li.append(label);
      }
      li.append(item.message);
      return li;
    }));
  }

  function render() {
    const state = readForm();
    save(state);
    const { google, social, x } = MetaTags.resolvePreviews(state);
    const { LIMITS } = MetaTags;

    setCount('title-count', `${google.title.length} characters (aim for ${LIMITS.titleChars} or fewer), about ${Math.round(google.title.width)} of ${LIMITS.titlePx} px`,
      google.title.truncated || google.title.length > LIMITS.titleChars);
    setCount('description-count', `${google.description.length} characters (aim for ${LIMITS.descriptionSafe} or fewer)`, google.description.truncated);

    if (state.loadImage) requestImages([...new Set([social.image, x.image])]);
    else clearTimeout(imageTimer);

    const name = google.siteName || 'Site name';
    $('g-icon').textContent = Array.from(name)[0].toUpperCase();
    $('g-name').textContent = name;
    $('g-crumb').textContent = google.breadcrumb || 'https://example.com';
    $('g-title').textContent = google.title.text || 'Untitled page';
    $('g-desc').textContent = google.description.text || 'Google will pick some text from the page.';
    $('g-cut').hidden = !google.title.truncated;
    $('g-cut-text').textContent = google.title.cut;

    const large = x.large && Boolean(x.image);
    $('x-large').hidden = !large;
    $('x-small').hidden = large;
    $('x-title').textContent = x.title || 'Untitled page';
    $('x-from').textContent = `From ${x.domain || 'example.com'}`;
    $('xs-title').textContent = x.title || 'Untitled page';
    $('xs-desc').textContent = x.description;
    $('xs-domain').textContent = x.domain || 'example.com';

    const text = { title: social.title || 'Untitled page', description: social.description, domain: social.domain || 'example.com' };
    document.querySelectorAll('[data-text]').forEach((el) => { el.textContent = text[el.dataset.text]; });
    document.querySelectorAll('[data-image]').forEach((el) => {
      renderShot(el, (el.dataset.image === 'x' ? x : social).image, state.loadImage);
    });
    $('wa-link').textContent = MetaTags.absoluteUrl(state.url) || 'https://example.com/';

    const list = MetaTags.check(state);
    const entry = state.loadImage && images.get(social.image);
    if (entry && entry.state === 'ready') list.push(...MetaTags.checkImageSize(entry.width, entry.height));
    if (entry && entry.state === 'failed') list.push({ level: 'warning', message: 'Share image could not be loaded. Check that the address is right and public.' });
    renderChecks(list);

    $('tags').textContent = MetaTags.generateTags(state);
  }

  function importHead() {
    const { fields, found, missing } = MetaTags.parseHead($('headHtml').value);
    if (!found.length) {
      $('import-status').textContent = 'No title or meta tags found. Paste the HTML source of the page, not the text on it.';
      return;
    }
    writeForm({ ...fields, loadImage: $('loadImage').checked });
    $('copy-status').textContent = COPY_HINT;
    render();
    $('import-status').textContent = `Read ${found.length} ${found.length === 1 ? 'tag' : 'tags'}. `
      + (missing.length ? `Not on the page: ${missing.join(', ')}.` : 'All the main tags are there.');
  }

  async function copyTags() {
    const value = $('tags').textContent;
    if (!value) { $('copy-status').textContent = 'Nothing to copy yet. Add a title first.'; return; }
    let ok = true;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Blocked or unavailable (common on file:// pages): select the block and use the legacy copy command.
      const selection = window.getSelection();
      selection.selectAllChildren($('tags'));
      ok = document.execCommand('copy');
      if (ok) selection.removeAllRanges(); // otherwise leave it selected, ready for Ctrl+C
    }
    $('copy-status').textContent = ok ? 'Tags copied.' : 'Could not copy automatically. The tags are selected, so press Ctrl+C or Cmd+C.';
  }

  function startOver(state) {
    writeForm(state);
    $('headHtml').value = '';
    $('import-status').textContent = '';
    $('copy-status').textContent = COPY_HINT;
    render();
  }

  writeForm(load());
  $('meta-form').addEventListener('input', (e) => {
    if (e.target.id === 'headHtml') return;
    $('copy-status').textContent = COPY_HINT;
    render();
  });
  $('meta-form').addEventListener('submit', (e) => e.preventDefault());
  $('import').addEventListener('click', importHead);
  $('copy').addEventListener('click', copyTags);
  $('reset').addEventListener('click', () => startOver(DEFAULTS));
  $('clear').addEventListener('click', () => startOver({ ...EMPTY, twitterCard: 'summary_large_image' }));
  render();
})();
