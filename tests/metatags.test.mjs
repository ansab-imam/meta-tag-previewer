import test from 'node:test';
import assert from 'node:assert/strict';

// metatags.js is a classic script that registers itself on globalThis.
await import('../metatags.js');
const {
  decodeEntities, parseHead, textWidth, truncateTitle, truncateDescription, absoluteUrl, resolveImage,
  displayDomain, breadcrumb, resolvePreviews, check, checkImageSize, generateTags,
} = globalThis.MetaTags;

const good = {
  title: 'Website Design for Restaurants | Northwind Studio',
  description: 'Simple, fast websites for restaurants and cafés.',
  url: 'https://northwind.example.com/services',
  siteName: 'Northwind Studio',
  ogType: 'website',
  image: 'https://northwind.example.com/share.png',
  imageAlt: 'A restaurant website',
  twitterCard: 'summary_large_image',
};
const codes = (input) => check(input).map((c) => c.code);

// ------------------------------------------------------------------ parser

test('reads a typical head', () => {
  const { fields, missing } = parseHead(`<!doctype html><html><head>
    <meta charset="utf-8">
    <title>
      Home |  Northwind
    </title>
    <meta name="description" content="Design studio.">
    <link rel="canonical" href="https://northwind.example.com/">
    <meta property="og:title" content="Northwind, shared">
    <meta property="og:description" content="Design studio.">
    <meta property="og:url" content="https://northwind.example.com/">
    <meta property="og:image" content="https://northwind.example.com/a.png">
    <meta name="twitter:card" content="summary_large_image">
  </head><body></body></html>`);
  assert.equal(fields.title, 'Home | Northwind');
  assert.equal(fields.description, 'Design studio.');
  assert.equal(fields.url, 'https://northwind.example.com/');
  assert.equal(fields.ogTitle, 'Northwind, shared');
  assert.equal(fields.ogDescription, '', 'same as the description, so not an override');
  assert.equal(fields.image, 'https://northwind.example.com/a.png');
  assert.equal(fields.twitterCard, 'summary_large_image');
  assert.deepEqual(missing, []);
});

test('attribute order, quote style, case and spacing do not matter', () => {
  const variants = [
    '<meta property="og:title" content="Hello there">',
    '<meta content="Hello there" property="og:title">',
    "<meta content='Hello there' property='og:title' />",
    '<META CONTENT = "Hello there"\n  PROPERTY = og:title>',
    '<meta data-x content="Hello there" name="og:title"/>',
    '<meta property="OG:Title"content="Hello there">',
  ];
  variants.forEach((html) => assert.equal(parseHead(html).fields.title, 'Hello there', html));
  assert.equal(parseHead('<meta name=twitter:card content=summary>').fields.twitterCard, 'summary');
});

test('the other quote character and > are allowed inside a value', () => {
  assert.equal(parseHead(`<meta name="description" content="It's a > b">`).fields.description, "It's a > b");
  assert.equal(parseHead(`<meta name='description' content='The "best" one'>`).fields.description, 'The "best" one');
});

test('decodes entities once', () => {
  assert.equal(parseHead('<title>Fish &amp; Chips &#8211; Caf&eacute; &#x1F41F;</title>').fields.title, 'Fish & Chips – Café 🐟');
  assert.equal(parseHead('<meta name="description" content="&quot;Hi&quot; &#39;there&#39;">').fields.description, '"Hi" \'there\'');
  assert.equal(decodeEntities('&amp;lt;b&amp;gt;'), '&lt;b&gt;');
  assert.equal(decodeEntities('Sam&#146;s'), 'Sam’s');
  assert.equal(decodeEntities('&yuml;&nbsp;&AElig;'), 'ÿ\u00a0Æ');
});

test('leaves unknown entities alone and replaces impossible ones', () => {
  assert.equal(decodeEntities('a & b &unknown; ?a=1&copy=2'), 'a & b &unknown; ?a=1&copy=2');
  assert.equal(decodeEntities('&#0;&#xD800;&#x110000;'), '\ufffd\ufffd\ufffd');
});

test('ignores comments, scripts, styles and anything after the head', () => {
  const { fields } = parseHead(`<head>
    <!-- <title>Old</title> <meta name="description" content="old"> -->
    <script>const t = '<title>Script</title>';</script>
    <style>a::after { content: "<title>Style</title>"; }</style>
    <title>Real</title></head>
    <body><svg><title>Icon</title></svg><meta name="description" content="body"></body>`);
  assert.equal(fields.title, 'Real');
  assert.equal(fields.description, '');
});

test('the first non-empty duplicate wins', () => {
  const { fields } = parseHead('<meta property="og:image" content=""><meta property="og:image" content="https://a.example/1.png"><meta property="og:image" content="https://a.example/2.png">');
  assert.equal(fields.image, 'https://a.example/1.png');
});

test('keeps overrides only when they differ from what they fall back to', () => {
  const { fields } = parseHead(`<title>A</title><meta property="og:title" content="B">
    <meta name="twitter:title" content="B"><meta name="twitter:description" content="Only on X">`);
  assert.equal(fields.ogTitle, 'B');
  assert.equal(fields.twitterTitle, '');
  // With no other description on the page, it is used as the description itself.
  assert.equal(fields.description, 'Only on X');
  assert.equal(fields.twitterDescription, '');
  // Going back to the page title on X is a real difference when og:title is something else.
  assert.equal(parseHead('<title>A</title><meta property="og:title" content="B"><meta name="twitter:title" content="A">').fields.twitterTitle, 'A');
});

test('reports which main tags are missing', () => {
  const { found, missing } = parseHead('<title>A</title><meta name="viewport" content="width=device-width">');
  assert.deepEqual(found, ['title']);
  assert.deepEqual(missing, ['description', 'og:title', 'og:description', 'og:url', 'og:image', 'twitter:card']);
});

test('survives empty, plain-text and broken input', () => {
  ['', null, undefined, 'just text', '<', '<meta', '<meta content="never closed', '<title>No end', '<!-- no end', '5 < 6 <3'].forEach((html) => {
    assert.deepEqual(parseHead(html).found, [], String(html));
  });
  assert.equal(parseHead('<meta = "x" name="description" content="ok">').fields.description, 'ok');
});

// -------------------------------------------------------------- truncation

test('measures titles by width, not only by length', () => {
  assert.ok(Math.abs(textWidth('W'.repeat(10)) - 188.8) < 1e-9);
  assert.ok(Math.abs(textWidth('i'.repeat(10)) - 44.4) < 1e-9);
  assert.equal(textWidth('é'), textWidth('e'));
  assert.equal(textWidth(''), 0);
});

test('a title that fits is untouched', () => {
  const t = truncateTitle(good.title);
  assert.equal(t.truncated, false);
  assert.equal(t.text, good.title);
  assert.equal(t.cut, '');
});

test('a long title is cut at a word and shows what was lost', () => {
  const title = 'Website Design for Small Restaurants, Cafés and Food Trucks | Northwind Studio';
  const t = truncateTitle(title);
  assert.equal(t.truncated, true);
  assert.equal(t.length, 78);
  assert.equal(`${t.kept} ${t.cut}`, title);
  assert.equal(t.text, `${t.kept} ...`);
  assert.ok(textWidth(t.text) <= 600);
  const nextWord = t.cut.split(' ')[0];
  assert.ok(textWidth(`${t.kept} ${nextWord} ...`) > 600, 'no room for another word');
});

test('width boundary: the limit itself fits, one character more is cut', () => {
  const fits = '0'.repeat(53); // 53 x 11.12 = 589.36 px
  assert.equal(truncateTitle(fits).truncated, false);
  assert.equal(truncateTitle(`${fits}0`).truncated, true); // 600.48 px
  assert.equal(truncateTitle('00', textWidth('00')).truncated, false);
});

test('one very long word is cut inside the word', () => {
  const t = truncateTitle('a'.repeat(100));
  assert.ok(t.kept.length > 40 && t.kept.length < 60);
  assert.equal(t.kept + t.cut, 'a'.repeat(100));
});

test('emoji count as one character and are never split', () => {
  const t = truncateTitle('👩‍🍳'.repeat(40));
  assert.equal(t.length, 40);
  assert.equal(t.kept.length % '👩‍🍳'.length, 0);
});

test('descriptions are cut after 160 characters', () => {
  const exact = `${'word '.repeat(31)}words`;
  assert.equal(exact.length, 160);
  assert.equal(truncateDescription(exact).truncated, false);
  const d = truncateDescription(`${exact} more`);
  assert.equal(d.truncated, true);
  assert.ok(d.text.length <= 160);
  assert.match(d.text, /word \.\.\.$/);
  assert.equal(`${d.kept} ${d.cut}`, `${exact} more`);
});

// -------------------------------------------------------------------- URLs

test('absoluteUrl only accepts full http(s) addresses', () => {
  assert.equal(absoluteUrl('https://example.com'), 'https://example.com/');
  ['', 'example.com', '/a.png', '//example.com/a.png', 'javascript:alert(1)', 'data:image/png;base64,AA', 'https://', 'https:///a', 'http://a b'].forEach((v) => {
    assert.equal(absoluteUrl(v), '', v);
  });
});

test('resolveImage completes partial addresses', () => {
  const page = 'https://example.com/blog/post';
  assert.equal(resolveImage('/img/a.png', page), 'https://example.com/img/a.png');
  assert.equal(resolveImage('a.png', page), 'https://example.com/blog/a.png');
  assert.equal(resolveImage('//cdn.example.com/a.png', page), 'https://cdn.example.com/a.png');
  assert.equal(resolveImage('cdn.example.com/a.png', page), 'https://cdn.example.com/a.png');
  assert.equal(resolveImage('/img/a.png', ''), '');
  assert.equal(resolveImage('data:image/png;base64,AA', page), '');
});

test('domain and breadcrumb', () => {
  assert.equal(displayDomain('https://www.example.com/a'), 'example.com');
  assert.equal(displayDomain('nope'), '');
  assert.equal(breadcrumb('https://example.com/services/caf%C3%A9/?a=1'), 'https://example.com › services › café');
  assert.equal(breadcrumb('https://example.com/100%'), 'https://example.com › 100%');
});

// ------------------------------------------------------------------ checks

test('a complete page has no problems', () => {
  assert.deepEqual(check(good), []);
});

test('flags an empty form', () => {
  assert.deepEqual(codes({}), ['title-missing', 'description-missing', 'url-missing', 'image-missing', 'twitter-card-missing']);
});

test('title warnings', () => {
  assert.deepEqual(codes({ ...good, title: 'W'.repeat(40) }), ['title-long'], 'short but too wide');
  assert.deepEqual(codes({ ...good, title: 'i'.repeat(61) }), ['title-chars'], 'over 60 characters but narrow');
  assert.deepEqual(codes({ ...good, title: 'i'.repeat(60) }), []);
});

test('description warnings', () => {
  assert.deepEqual(codes({ ...good, description: 'a'.repeat(155) }), []);
  assert.deepEqual(codes({ ...good, description: 'a'.repeat(156) }), ['description-near-limit']);
  assert.deepEqual(codes({ ...good, description: 'a'.repeat(161) }), ['description-long']);
});

test('image warnings', () => {
  assert.deepEqual(codes({ ...good, image: '' }), ['image-missing']);
  const relative = check({ ...good, image: '/share.png' });
  assert.deepEqual(relative.map((c) => c.code), ['image-not-absolute']);
  assert.match(relative[0].message, /https:\/\/northwind\.example\.com\/share\.png/);
  assert.match(check({ ...good, url: '', image: '/share.png' })[0].message, /left out/);
  assert.deepEqual(codes({ ...good, image: 'http://a.example/x.svg' }), ['image-http', 'image-svg']);
  assert.deepEqual(codes({ ...good, imageAlt: '' }), ['image-alt-missing']);
  assert.deepEqual(codes({ ...good, twitterImage: 'x.png' }), ['image-not-absolute']);
});

test('URL and twitter:card warnings, most serious first', () => {
  assert.deepEqual(codes({ ...good, url: 'northwind.example.com' }), ['url-not-absolute']);
  assert.deepEqual(codes({ ...good, url: 'http://northwind.example.com' }), ['url-http']);
  assert.deepEqual(codes({ ...good, twitterCard: 'big' }), ['twitter-card-unknown']);
  assert.deepEqual(codes({ ...good, description: '', twitterCard: '', image: 'data:x' }), ['image-not-absolute', 'description-missing', 'twitter-card-missing']);
});

test('image size checks', () => {
  assert.deepEqual(checkImageSize(1200, 630), []);
  assert.equal(checkImageSize(600, 315)[0].code, 'image-small');
  assert.equal(checkImageSize(1500, 1500)[0].code, 'image-ratio');
  assert.deepEqual(checkImageSize(0, 0), []);
});

// ---------------------------------------------------- previews and generation

test('previews follow the usual fallbacks', () => {
  const plain = resolvePreviews(good);
  assert.equal(plain.social.title, good.title);
  assert.equal(plain.x.title, good.title);
  assert.equal(plain.x.large, true);
  const custom = resolvePreviews({ ...good, ogTitle: 'Social', twitterImage: '/x.png', twitterCard: 'summary' });
  assert.equal(custom.google.title.text, good.title);
  assert.equal(custom.x.title, 'Social');
  assert.equal(custom.x.image, 'https://northwind.example.com/x.png');
  assert.equal(custom.social.image, good.image);
  assert.equal(custom.x.large, false);
});

test('generates the full block in order', () => {
  assert.equal(generateTags(good), [
    '<title>Website Design for Restaurants | Northwind Studio</title>',
    '<meta name="description" content="Simple, fast websites for restaurants and cafés.">',
    '<link rel="canonical" href="https://northwind.example.com/services">',
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Northwind Studio">',
    '<meta property="og:title" content="Website Design for Restaurants | Northwind Studio">',
    '<meta property="og:description" content="Simple, fast websites for restaurants and cafés.">',
    '<meta property="og:url" content="https://northwind.example.com/services">',
    '<meta property="og:image" content="https://northwind.example.com/share.png">',
    '<meta property="og:image:alt" content="A restaurant website">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:image:alt" content="A restaurant website">',
  ].join('\n'));
});

test('escapes everything that could break out of a tag', () => {
  const html = generateTags({ title: '</title><script>alert(1)</script>', description: 'Fish & "Chips" <b>\nnow', url: 'https://example.com/?a=1&b="2"' });
  assert.ok(!html.includes('<script>'));
  assert.match(html, /<title>&lt;\/title&gt;&lt;script&gt;/);
  assert.match(html, /content="Fish &amp; &quot;Chips&quot; &lt;b&gt; now"/);
  assert.match(html, /href="https:\/\/example\.com\/\?a=1&amp;b=%222%22"/);
  assert.equal(generateTags({ title: 'AT&amp;T' }).split('\n')[0], '<title>AT&amp;amp;T</title>', 'typed text is taken literally');
});

test('leaves out empty fields, invalid addresses and unknown card types', () => {
  assert.equal(generateTags({}), '');
  const html = generateTags({ title: 'A', url: 'example.com', image: 'javascript:alert(1)', imageAlt: 'x', twitterCard: 'big' });
  ['canonical', 'og:url', 'og:image', 'twitter:'].forEach((s) => assert.ok(!html.includes(s), s));
});

test('a relative image is written as a full address', () => {
  assert.match(generateTags({ ...good, image: '/share.png' }), /og:image" content="https:\/\/northwind\.example\.com\/share\.png"/);
});

test('generated tags read back to the same values', () => {
  const input = {
    ...good, title: 'Tom\'s "Fish & Chips" <3', ogTitle: 'Social & more', ogDescription: 'Social text',
    twitterTitle: 'X title', twitterDescription: 'X "text"', twitterImage: 'https://northwind.example.com/x.png?a=1&b=2', ogType: 'article',
  };
  assert.deepEqual(parseHead(generateTags(input)).fields, input);
});
