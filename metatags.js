// Pure meta tag logic, shared by the browser and the tests: <head> parser,
// title truncation, checks and tag generation.
// Written as a plain script that attaches to globalThis (no import/export) so it
// loads via a classic <script> tag on file:// and can still be imported by Node.
(function (root) {
  'use strict';

  const LIMITS = {
    titleChars: 60,
    titlePx: 600, // approximate width of a desktop Google result title
    titleFontPx: 20,
    descriptionSafe: 155,
    descriptionMax: 160,
    imageWidth: 1200,
    imageHeight: 630,
  };

  const FIELDS = [
    'title', 'description', 'url', 'siteName', 'ogType', 'image', 'imageAlt', 'twitterCard',
    'ogTitle', 'ogDescription', 'twitterTitle', 'twitterDescription', 'twitterImage',
  ];

  function clean(value) {
    return value === null || value === undefined ? '' : String(value).replace(/\s+/g, ' ').trim();
  }

  // ---------------------------------------------------------------- entities

  // Named entities for U+00A0 to U+00FF, in code point order.
  const LATIN1 = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr '
    + 'deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest '
    + 'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml '
    + 'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig '
    + 'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml '
    + 'eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');
  const NAMED = new Map([
    ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"],
    ['ndash', '–'], ['mdash', '—'], ['lsquo', '‘'], ['rsquo', '’'], ['sbquo', '‚'],
    ['ldquo', '“'], ['rdquo', '”'], ['bdquo', '„'], ['bull', '•'], ['hellip', '…'],
    ['lsaquo', '‹'], ['rsaquo', '›'], ['euro', '€'], ['trade', '™'],
    ['OElig', 'Œ'], ['oelig', 'œ'], ['Scaron', 'Š'], ['scaron', 'š'],
    ...LATIN1.map((name, i) => [name, String.fromCharCode(0xa0 + i)]),
  ]);

  // Browsers read &#128; to &#159; as Windows-1252, so old pages with &#146; still show an apostrophe.
  const CP1252 = {
    128: 0x20ac, 130: 0x201a, 131: 0x0192, 132: 0x201e, 133: 0x2026, 134: 0x2020, 135: 0x2021, 136: 0x02c6,
    137: 0x2030, 138: 0x0160, 139: 0x2039, 140: 0x0152, 142: 0x017d, 145: 0x2018, 146: 0x2019, 147: 0x201c,
    148: 0x201d, 149: 0x2022, 150: 0x2013, 151: 0x2014, 152: 0x02dc, 153: 0x2122, 154: 0x0161, 155: 0x203a,
    156: 0x0153, 158: 0x017e, 159: 0x0178,
  };

  function fromCodePoint(code) {
    const c = CP1252[code] || code;
    if (!c || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) return '\ufffd';
    return String.fromCodePoint(c);
  }

  // One pass only, so "&amp;lt;" becomes "&lt;" and not "<". Unknown entities are left as typed.
  function decodeEntities(value) {
    return String(value).replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));/gi, (match, hex, dec, name) => {
      if (hex) return fromCodePoint(parseInt(hex, 16));
      if (dec) return fromCodePoint(parseInt(dec, 10));
      return NAMED.has(name) ? NAMED.get(name) : match;
    });
  }

  function escapeText(value) {
    return clean(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // Output always uses double quotes, so apostrophes can stay readable.
  function escapeAttribute(value) {
    return escapeText(value).replace(/"/g, '&quot;');
  }

  // ------------------------------------------------------------- <head> parser

  // Reads attributes starting just after the tag name. Returns null if the tag never closes.
  function readAttributes(html, start) {
    const attrs = new Map();
    let i = start;
    while (i < html.length) {
      while (i < html.length && /[\s/]/.test(html[i])) i++;
      if (i >= html.length) return null;
      if (html[i] === '>') return { attrs, end: i + 1 };

      const nameStart = i;
      i++; // a stray "=" counts as part of the name, as in the HTML spec
      while (i < html.length && !/[\s/>=]/.test(html[i])) i++;
      const name = html.slice(nameStart, i).toLowerCase();

      let j = i;
      while (j < html.length && /\s/.test(html[j])) j++;
      let value = '';
      if (html[j] === '=') {
        j++;
        while (j < html.length && /\s/.test(html[j])) j++;
        const quote = html[j];
        if (quote === '"' || quote === "'") {
          const close = html.indexOf(quote, j + 1);
          if (close === -1) return null;
          value = html.slice(j + 1, close);
          i = close + 1;
        } else {
          const valueStart = j;
          while (j < html.length && !/[\s>]/.test(html[j])) j++;
          value = html.slice(valueStart, j);
          i = j;
        }
      }
      if (!attrs.has(name)) attrs.set(name, decodeEntities(value));
    }
    return null;
  }

  function findClosingTag(html, name, from) {
    const re = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
    re.lastIndex = from;
    const m = re.exec(html);
    return m ? m.index : -1;
  }

  // Walks the pasted HTML and collects the title, meta tags and canonical link.
  // Comments, scripts and styles are skipped, and reading stops at </head> or <body>.
  // When a tag is repeated, the first one with a value wins.
  function readHead(source) {
    const html = String(source === null || source === undefined ? '' : source);
    const meta = new Map();
    let title = '';
    let canonical = '';
    let i = 0;

    while ((i = html.indexOf('<', i)) !== -1) {
      if (html.startsWith('<!--', i)) {
        const end = html.indexOf('-->', i + 4);
        if (end === -1) break;
        i = end + 3;
        continue;
      }
      const m = /^<(\/?)([a-z][^\s/>]*)/i.exec(html.slice(i, i + 80));
      if (!m) { i++; continue; }
      const name = m[2].toLowerCase();
      if ((m[1] && name === 'head') || (!m[1] && name === 'body')) break;
      const tag = readAttributes(html, i + m[0].length);
      if (!tag) { i += m[0].length; continue; }
      i = tag.end;
      if (m[1]) continue;

      if (['script', 'style', 'noscript', 'template'].includes(name)) {
        const close = findClosingTag(html, name, i);
        if (close === -1) break;
        i = close;
      } else if (name === 'title') {
        const close = findClosingTag(html, name, i);
        if (close === -1) break;
        if (!title) title = clean(decodeEntities(html.slice(i, close)));
        i = close;
      } else if (name === 'meta') {
        const content = clean(tag.attrs.get('content'));
        // Open Graph should use property= and Twitter name=, but sites mix them up, so accept both.
        [tag.attrs.get('property'), tag.attrs.get('name')].forEach((raw) => {
          const key = clean(raw).toLowerCase();
          if (key && content && !meta.has(key)) meta.set(key, content);
        });
      } else if (name === 'link') {
        const rel = clean(tag.attrs.get('rel')).toLowerCase().split(' ');
        if (rel.includes('canonical') && !canonical) canonical = clean(tag.attrs.get('href'));
      }
    }
    return { title, canonical, meta };
  }

  const EXPECTED = ['title', 'description', 'og:title', 'og:description', 'og:url', 'og:image', 'twitter:card'];

  // Turns pasted <head> HTML into form values, plus a list of what was and was not there.
  function parseHead(source) {
    const { title, canonical, meta } = readHead(source);
    const get = (...keys) => keys.map((k) => meta.get(k)).find(Boolean) || '';

    const found = [];
    if (title) found.push('title');
    if (canonical) found.push('canonical');
    meta.forEach((_, key) => {
      if (key === 'description' || key.startsWith('og:') || key.startsWith('twitter:')) found.push(key);
    });

    const fields = {
      title: title || get('og:title', 'twitter:title'),
      description: get('description', 'og:description', 'twitter:description'),
      url: canonical || get('og:url', 'twitter:url'),
      siteName: get('og:site_name'),
      ogType: get('og:type'),
      image: get('og:image', 'og:image:url', 'og:image:secure_url'),
      imageAlt: get('og:image:alt', 'twitter:image:alt'),
      twitterCard: get('twitter:card').toLowerCase(),
      ogTitle: get('og:title'),
      ogDescription: get('og:description'),
      twitterTitle: get('twitter:title'),
      twitterDescription: get('twitter:description'),
      twitterImage: get('twitter:image', 'twitter:image:src'),
    };
    // Overrides are only worth showing when they really differ from what they fall back to.
    if (fields.twitterTitle === (fields.ogTitle || fields.title)) fields.twitterTitle = '';
    if (fields.twitterDescription === (fields.ogDescription || fields.description)) fields.twitterDescription = '';
    if (fields.twitterImage === fields.image) fields.twitterImage = '';
    if (fields.ogTitle === fields.title) fields.ogTitle = '';
    if (fields.ogDescription === fields.description) fields.ogDescription = '';

    return { fields, found, missing: EXPECTED.filter((key) => !found.includes(key)) };
  }

  // --------------------------------------------------------------- truncation

  // Arial advance widths in 1/1000 em for the printable ASCII range (space to ~).
  const ASCII_WIDTHS = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
  ];
  const OTHER_WIDTHS = {
    '–': 556, '—': 1000, '…': 1000, '‘': 222, '’': 222, '“': 333, '”': 333, '•': 350, '·': 333,
    '™': 1000, '®': 737, '©': 737, '«': 556, '»': 556, '‹': 333, '›': 333, '€': 556, '£': 556,
  };
  const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;

  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;

  // Splits into what a reader sees as characters, so an emoji or accented letter counts once.
  function graphemes(value) {
    return segmenter ? Array.from(segmenter.segment(value), (s) => s.segment) : Array.from(value);
  }

  function charWidth(char) {
    if (OTHER_WIDTHS[char]) return OTHER_WIDTHS[char];
    const base = char.normalize('NFD').codePointAt(0);
    if (base >= 32 && base <= 126) return ASCII_WIDTHS[base - 32];
    return WIDE.test(char) ? 1000 : 600;
  }

  // Estimated width in pixels when set in Arial at the size of a Google result title.
  function textWidth(value) {
    return graphemes(clean(value)).reduce((sum, c) => sum + charWidth(c), 0) * LIMITS.titleFontPx / 1000;
  }

  function cutAt(chars, fits) {
    let count = 0;
    while (count < chars.length && fits(count + 1)) count++;
    const hard = count;
    // Back up to the last full word, unless the text is one very long word.
    if (chars[count] !== ' ') {
      while (count > 0 && chars[count - 1] !== ' ') count--;
      if (count === 0) count = hard;
    }
    const kept = chars.slice(0, count).join('').trimEnd();
    return { kept, cut: chars.join('').slice(kept.length).trimStart() };
  }

  function truncateTitle(value, maxPx = LIMITS.titlePx) {
    const text = clean(value);
    const chars = graphemes(text);
    const width = textWidth(text);
    const base = { length: chars.length, width };
    if (width <= maxPx) return { ...base, text, kept: text, cut: '', truncated: false };
    // Leave room for the " ..." that Google adds.
    const toUnits = 1000 / LIMITS.titleFontPx;
    const room = maxPx * toUnits - 4 * ASCII_WIDTHS[0];
    const totals = [0];
    chars.forEach((c, i) => totals.push(totals[i] + charWidth(c)));
    const { kept, cut } = cutAt(chars, (n) => totals[n] <= room);
    return { ...base, text: `${kept} ...`, kept, cut, truncated: true };
  }

  function truncateDescription(value, max = LIMITS.descriptionMax) {
    const text = clean(value);
    const chars = graphemes(text);
    if (chars.length <= max) return { text, kept: text, cut: '', truncated: false, length: chars.length };
    const { kept, cut } = cutAt(chars, (n) => n <= max - 4);
    return { text: `${kept} ...`, kept, cut, truncated: true, length: chars.length };
  }

  // --------------------------------------------------------------------- URLs

  // Returns a normalised http(s) URL, or '' if the value is not a full web address.
  function absoluteUrl(value) {
    const v = clean(value);
    if (!/^https?:\/\/[^/\s]/i.test(v)) return '';
    try { return new URL(v).href; } catch { return ''; }
  }

  // Works out the full address of a share image typed as "/img/a.png", "a.png" or "example.com/a.png".
  function resolveImage(value, pageUrl) {
    const v = clean(value);
    if (!v) return '';
    const direct = absoluteUrl(v);
    if (direct) return direct;
    if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return '';
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(v)) return absoluteUrl(`https://${v}`);
    const page = absoluteUrl(pageUrl);
    if (!page) return '';
    try { return absoluteUrl(new URL(v, page).href); } catch { return ''; }
  }

  function displayDomain(value) {
    const url = absoluteUrl(value);
    return url ? new URL(url).hostname.replace(/^www\./, '') : '';
  }

  // "https://example.com/services/design" becomes "https://example.com › services › design".
  function breadcrumb(value) {
    const url = absoluteUrl(value);
    if (!url) return '';
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    return [u.origin, ...parts].join(' › ');
  }

  // -------------------------------------------------------- previews and checks

  function normalise(input) {
    const s = {};
    FIELDS.forEach((key) => { s[key] = clean(input && input[key]); });
    return s;
  }

  // What each place ends up showing once the usual fallbacks are applied.
  function resolvePreviews(input) {
    const s = normalise(input);
    const image = resolveImage(s.image, s.url);
    const domain = displayDomain(s.url);
    const social = { title: s.ogTitle || s.title, description: s.ogDescription || s.description, image, domain };
    return {
      google: {
        title: truncateTitle(s.title),
        description: truncateDescription(s.description),
        siteName: s.siteName || domain,
        breadcrumb: breadcrumb(s.url),
      },
      social,
      x: {
        title: s.twitterTitle || social.title,
        description: s.twitterDescription || social.description,
        image: resolveImage(s.twitterImage, s.url) || image,
        domain,
        large: s.twitterCard === 'summary_large_image',
      },
    };
  }

  function checkImageUrl(value, pageUrl, label) {
    const direct = absoluteUrl(value);
    if (!direct) {
      const fixed = resolveImage(value, pageUrl);
      return [{
        level: 'error',
        code: 'image-not-absolute',
        message: `${label} is not a full address. Sharing sites need one that starts with https://. `
          + (fixed ? `The tags use ${fixed}` : 'It is left out of the tags until this is fixed.'),
      }];
    }
    const out = [];
    if (direct.startsWith('http:')) {
      out.push({ level: 'warning', code: 'image-http', message: `${label} uses http://. Use https:// so it is not blocked.` });
    }
    if (/\.svg$/i.test(new URL(direct).pathname)) {
      out.push({ level: 'warning', code: 'image-svg', message: `${label} is an SVG, which most sharing sites do not show. Use a JPG or PNG.` });
    }
    return out;
  }

  const CARDS = ['summary_large_image', 'summary', 'app', 'player'];

  function check(input) {
    const s = normalise(input);
    const out = [];
    const add = (level, code, message) => out.push({ level, code, message });

    const t = truncateTitle(s.title);
    if (!s.title) {
      add('error', 'title-missing', 'There is no page title. Google will make one up from the page.');
    } else if (t.truncated) {
      add('warning', 'title-long', `Title is ${t.length} characters and about ${Math.round(t.width)} px wide. Google has room for about ${LIMITS.titlePx} px, so it cuts after "${t.kept}".`);
    } else if (t.length > LIMITS.titleChars) {
      add('warning', 'title-chars', `Title is ${t.length} characters. It should just fit, but over ${LIMITS.titleChars} is risky.`);
    }

    const d = truncateDescription(s.description);
    if (!s.description) {
      add('warning', 'description-missing', 'There is no meta description. Google will pick text from the page instead.');
    } else if (d.truncated) {
      add('warning', 'description-long', `Description is ${d.length} characters. Google usually shows up to about ${LIMITS.descriptionMax}, so the end is likely to be cut: "${d.cut}".`);
    } else if (d.length > LIMITS.descriptionSafe) {
      add('info', 'description-near-limit', `Description is ${d.length} characters, right at the limit. Aim for ${LIMITS.descriptionSafe} or fewer to be safe.`);
    }

    if (!s.url) {
      add('warning', 'url-missing', 'There is no page URL, so the canonical link and og:url are left out.');
    } else if (!absoluteUrl(s.url)) {
      add('error', 'url-not-absolute', 'Page URL is not a full address. It must start with https://. The canonical link and og:url are left out until this is fixed.');
    } else if (absoluteUrl(s.url).startsWith('http:')) {
      add('info', 'url-http', 'Page URL uses http://. If the site works on https://, use that version.');
    }

    if (!s.image) {
      add('warning', 'image-missing', 'There is no share image (og:image). Links to this page will look plain when shared.');
    } else {
      out.push(...checkImageUrl(s.image, s.url, 'Share image URL'));
      if (!s.imageAlt) add('info', 'image-alt-missing', 'Share image has no alt text. Add a short description for people using screen readers.');
    }
    if (s.twitterImage) out.push(...checkImageUrl(s.twitterImage, s.url, 'X image URL'));

    if (!s.twitterCard) {
      add('warning', 'twitter-card-missing', 'twitter:card is missing, so X may show a small card or a plain link.');
    } else if (!CARDS.includes(s.twitterCard)) {
      add('error', 'twitter-card-unknown', `"${s.twitterCard}" is not a valid twitter:card value. Use summary_large_image or summary.`);
    }

    const rank = { error: 0, warning: 1, info: 2 };
    return out.sort((a, b) => rank[a.level] - rank[b.level]);
  }

  // Only possible once the browser has loaded the image.
  function checkImageSize(width, height) {
    if (!(width > 0 && height > 0)) return [];
    const { imageWidth: w, imageHeight: h } = LIMITS;
    if (width < w || height < h) {
      return [{ level: 'warning', code: 'image-small', message: `Share image is ${width} × ${height} px. Use at least ${w} × ${h} px so it stays sharp.` }];
    }
    if (Math.abs(width / height - w / h) > 0.1) {
      return [{ level: 'info', code: 'image-ratio', message: `Share image is ${width} × ${height} px. Large cards are close to the shape of ${w} × ${h}, so the edges will be cropped.` }];
    }
    return [];
  }

  // ----------------------------------------------------------- tag generation

  // Addresses that are not valid are left out rather than written into the page.
  function generateTags(input) {
    const s = normalise(input);
    const url = absoluteUrl(s.url);
    const image = resolveImage(s.image, s.url);
    const ogTitle = s.ogTitle || s.title;
    const ogDescription = s.ogDescription || s.description;
    const twitterImage = resolveImage(s.twitterImage, s.url);
    const lines = [];
    const tag = (attr, key, value) => { if (value) lines.push(`<meta ${attr}="${key}" content="${escapeAttribute(value)}">`); };

    if (s.title) lines.push(`<title>${escapeText(s.title)}</title>`);
    tag('name', 'description', s.description);
    if (url) lines.push(`<link rel="canonical" href="${escapeAttribute(url)}">`);

    if (ogTitle || ogDescription || url || image) tag('property', 'og:type', s.ogType || 'website');
    tag('property', 'og:site_name', s.siteName);
    tag('property', 'og:title', ogTitle);
    tag('property', 'og:description', ogDescription);
    tag('property', 'og:url', url);
    tag('property', 'og:image', image);
    if (image) tag('property', 'og:image:alt', s.imageAlt);

    // X reads the og: tags when these are absent, so they are only written when they differ.
    if (CARDS.includes(s.twitterCard)) tag('name', 'twitter:card', s.twitterCard);
    if (s.twitterTitle !== ogTitle) tag('name', 'twitter:title', s.twitterTitle);
    if (s.twitterDescription !== ogDescription) tag('name', 'twitter:description', s.twitterDescription);
    if (twitterImage !== image) tag('name', 'twitter:image', twitterImage);
    if (twitterImage || image) tag('name', 'twitter:image:alt', s.imageAlt);
    return lines.join('\n');
  }

  root.MetaTags = {
    LIMITS, FIELDS, decodeEntities, escapeText, escapeAttribute, parseHead, textWidth, truncateTitle,
    truncateDescription, absoluteUrl, resolveImage, displayDomain, breadcrumb, resolvePreviews, check,
    checkImageSize, generateTags,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
