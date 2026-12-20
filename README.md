# Meta Tag Previewer

A small, dependency-free web app that shows how a page will look in a Google result and when its link is shared on X, LinkedIn, Facebook and WhatsApp. Type a title, description, URL and share image, or paste the `<head>` of an existing page, and it flags the problems and writes a clean block of meta tags to paste back in. It is aimed at website owners, marketers and developers who want to check a page before they publish or share it. Everything runs in the browser; nothing is sent anywhere. The one exception is optional: if you tick "Load the image in the previews", your browser fetches that image from the site that hosts it.

## Screenshot

![Screenshot](docs/screenshot.jpg)

## Features

- Previews for a Google result, X post (large or small card), LinkedIn post, Facebook post and WhatsApp message
- Reads an existing page: paste its HTML and it picks out the title, description, canonical link, `og:*` and `twitter:*` tags, then lists the main ones that are missing
- Measures the title in pixels, not only characters, and shows exactly which words Google is likely to cut
- Checks for long or missing titles and descriptions, a missing share image, addresses that are not complete, a missing `twitter:card`, SVG or `http://` images and missing alt text
- Optional image loading, which also checks the size and shape of the share image
- Optional separate titles, descriptions and image for social sites and for X
- Ready-to-paste meta tags, correctly escaped, with a copy button
- Partial image addresses such as `/share.png` are turned into full ones using the page URL
- Settings saved in your browser (localStorage), plus Reset and Clear all buttons
- Responsive down to 375px, keyboard accessible, no frameworks, no build step

## How to use

Open `index.html` directly in a browser. That's it.

If you prefer serving it locally (for example so the clipboard API is available in every browser), run:

```bash
npx serve .
```

and open the URL it prints.

Then:

1. Type the details of your page, or paste its HTML source and click **Read tags**.
2. Work through the list under **Checks**. The previews update as you type.
3. Click **Copy tags** and paste the block inside the `<head>` of your page, replacing the old tags.

## Worked example

The app opens with this title for a made-up design studio:

> Website Design for Small Restaurants, Cafés and Food Trucks | Northwind Studio

It is 78 characters and about 725 px wide, and Google has room for about 600 px. The preview shows:

> Website Design for Small Restaurants, Cafés and Food Trucks | ...

and lists "Northwind Studio" as the part that is cut. Shorten the title to `Restaurant Website Design | Northwind Studio` and it drops to 44 characters and about 412 px, and the list changes to "No problems found."

Pasting an existing page works the same way. Try this one:

```html
<head>
  <title>Fish &amp; Chips &#8211; Menu</title>
  <meta content='Fresh "daily"' name='description'>
  <meta property=og:image content=/share.png>
  <link rel=canonical href=https://example.com/menu>
</head>
```

The app reports "Read 4 tags. Not on the page: og:title, og:description, og:url, twitter:card.", points out that the image address is not complete, and generates:

```html
<title>Fish &amp; Chips – Menu</title>
<meta name="description" content="Fresh &quot;daily&quot;">
<link rel="canonical" href="https://example.com/menu">
<meta property="og:type" content="website">
<meta property="og:title" content="Fish &amp; Chips – Menu">
<meta property="og:description" content="Fresh &quot;daily&quot;">
<meta property="og:url" content="https://example.com/menu">
<meta property="og:image" content="https://example.com/share.png">
```

Choose an X card type to add the missing `twitter:card` line.

## How close are the previews?

They are approximations. Google does not publish a fixed title length: it cuts by width, varies by device and sometimes rewrites titles altogether. The 600 px limit and the 160 character description limit are widely used rules of thumb, and the width is estimated from Arial letter widths. Sharing sites also change their layouts from time to time, and they cache old previews, so a change to your tags may take a while to show.

X uses the `og:` tags when its own are missing, so `twitter:title`, `twitter:description` and `twitter:image` are only written when you give X something different.

## Run tests

Requires Node.js 20 or newer. There are no dependencies to install.

```bash
npm test
```

Tests use Node's built-in `node:test` runner and cover the HTML reader (attribute order, quote styles, entities, comments, scripts, duplicates and broken input), title and description truncation, address handling, every check, the social fallbacks, and tag generation with escaping, including reading generated tags back in.

## Project structure

```
.
├── index.html                Page markup
├── styles.css                Styles
├── app.js                    UI wiring, previews, clipboard, localStorage
├── metatags.js               Pure parser, checks and tag generator (no DOM)
├── tests/
│   └── metatags.test.mjs     Unit tests
├── docs/
│   └── screenshot.jpg        Screenshot used in this README
├── package.json
├── LICENSE
└── README.md
```

`metatags.js` is a plain script that registers `globalThis.MetaTags`. That lets the page load it with a normal `<script>` tag (so it works from `file://`, where ES modules are blocked) while the tests load the same file with `import`.

## License

MIT © 2026 Socialist Fox. See [LICENSE](LICENSE).
