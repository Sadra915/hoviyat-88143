import assert from 'node:assert/strict';

const rawUrl = process.env.HOVIYAT_PAGES_URL;
assert.ok(rawUrl, 'HOVIYAT_PAGES_URL must be provided by the Pages deployment output');

const pageUrl = new URL(rawUrl);
pageUrl.searchParams.set('_hoviyat_pages_probe', String(Date.now()));

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const attr = (tag, name) => {
  const match = [...tag.matchAll(/([A-Za-z_:][A-Za-z0-9_:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
    .find(item => item[1].toLowerCase() === name.toLowerCase());
  return match?.[2] ?? match?.[3] ?? match?.[4];
};

const fetchCheckedAsset = async (url, label, minimumBytes = 100) => {
  const response = await fetch(url, {
    cache: 'no-store',
    redirect: 'follow',
    signal: AbortSignal.timeout(10000)
  });
  const body = await response.arrayBuffer();
  assert.ok(response.ok, label + ' returned HTTP ' + response.status + ': ' + url.href);
  assert.ok(body.byteLength >= minimumBytes, label + ' is empty or truncated: ' + url.href);
  return {url: response.url, bytes: body.byteLength};
};

let lastFailure = 'No HTTP request completed';
for (let attempt = 1; attempt <= 20; attempt++) {
  try {
    const pageResponse = await fetch(pageUrl, {
      cache: 'no-store',
      redirect: 'follow',
      signal: AbortSignal.timeout(10000)
    });
    const html = await pageResponse.text();

    if (!pageResponse.ok) {
      lastFailure = 'Pages returned HTTP ' + pageResponse.status + ' at ' + pageResponse.url;
    } else if (!/<html[\s>]/i.test(html)) {
      lastFailure = 'Pages response is not an HTML document';
    } else if (/There isn't a GitHub Pages site here/i.test(html)) {
      lastFailure = 'GitHub Pages served its default missing-site page';
    } else if (!html.includes('<title>هویت</title>')) {
      lastFailure = 'The served HTML is not the HOVIYAT Telegram Web K document';
    } else {
      const scriptTags = [...html.matchAll(/<script\b[^>]*>/gi)].map(match => match[0]);
      const entryTag = scriptTags.find(tag =>
        (attr(tag, 'type') || '').toLowerCase() === 'module' &&
        attr(tag, 'src') &&
        /^index-[A-Za-z0-9_-]+\.js$/i.test(new URL(attr(tag, 'src'), pageResponse.url).pathname.split('/').pop())
      );

      if (!entryTag) {
        lastFailure = 'The served HTML does not reference the main Vite index-[hash].js entry; a legacy or partial page is active';
      } else {
        const entryUrl = new URL(attr(entryTag, 'src'), pageResponse.url);
        assert.equal(entryUrl.origin, pageUrl.origin, 'Vite entrypoint must stay on the deployed Pages origin');
        assert.ok(entryUrl.pathname.startsWith(pageUrl.pathname), 'Vite entrypoint must stay inside the repository Pages base path');
        const entry = await fetchCheckedAsset(entryUrl, 'HOVIYAT main JavaScript entry', 10000);
        const entryResponse = await fetch(entryUrl, {
          cache: 'no-store',
          redirect: 'follow',
          signal: AbortSignal.timeout(10000)
        });
        assert.ok(entryResponse.ok, 'Main JavaScript re-fetch failed with HTTP '+entryResponse.status);
        const entrySource = await entryResponse.text();

        const linkTags = [...html.matchAll(/<link\b[^>]*>/gi)].map(match => match[0]);
        const cssFromHtml = linkTags
          .map(tag => attr(tag, 'href'))
          .filter(value => value && /\.css(?:[?#]|$)/i.test(value));
        const cssFromEntry = [...entrySource.matchAll(/["']([^"']+\.css(?:\?[^"']*)?)["']/gi)]
          .map(match => match[1]);
        const cssReferences = [...new Set([...cssFromHtml, ...cssFromEntry])];
        let stylesheetUrl = null;
        let css = '';
        let lastCssFailure = 'No CSS reference was found in the Vite HTML or entry bundle.';
        for (const reference of cssReferences) {
          try {
            const candidateUrl = new URL(reference, pageResponse.url);
            if (candidateUrl.origin !== pageUrl.origin || !candidateUrl.pathname.startsWith(pageUrl.pathname)) continue;
            const candidateResponse = await fetch(candidateUrl, {
              cache: 'no-store',
              redirect: 'follow',
              signal: AbortSignal.timeout(10000)
            });
            const candidateCss = await candidateResponse.text();
            if (!candidateResponse.ok || !/text\/css/i.test(candidateResponse.headers.get('content-type') || '')) {
              lastCssFailure = 'CSS candidate failed: '+candidateResponse.status+' '+candidateUrl.href;
              continue;
            }
            if (!/font-family\s*:\s*["']?tgico["']?/i.test(candidateCss)) {
              lastCssFailure = 'CSS candidate has no tgico icon-font declaration: '+candidateUrl.href;
              continue;
            }
            stylesheetUrl = candidateUrl;
            css = candidateCss;
            break;
          } catch (error) {
            lastCssFailure = error instanceof Error ? error.message : String(error);
          }
        }
        assert.ok(stylesheetUrl, 'Published Web K CSS could not be verified. '+lastCssFailure);
        const keyframes = [...css.matchAll(/@keyframes\b/gi)].length;
        const animationRules = [...css.matchAll(/animation(?:-name)?\s*:/gi)].length;
        assert.ok(keyframes > 0 && animationRules >= 5, 'Published CSS animation rules are missing or incomplete: '+JSON.stringify({keyframes,animationRules}));

        const iconFonts = [];
        for (const extension of ['ttf', 'woff', 'svg']) {
          const match = css.match(new RegExp('url\\(([^)]*tgico\\.' + extension + '[^)]*)\\)', 'i'));
          assert.ok(match, 'The published stylesheet does not reference tgico.' + extension);
          const reference = match[1].trim().replace(/^["']|["']$/g, '');
          const fontUrl = new URL(reference, stylesheetUrl);
          assert.equal(fontUrl.origin, pageUrl.origin, 'Icon fonts must stay on the HOVIYAT Pages origin');
          iconFonts.push(await fetchCheckedAsset(fontUrl, 'HOVIYAT icon font ' + extension, 1000));
        }

        console.log('HOVIYAT_PAGES_SMOKE_TEST_PASS');
        console.log('Page: ' + pageResponse.url);
        console.log('Main entry: ' + entry.url + ' (' + entry.bytes + ' bytes)');
        console.log('Stylesheet: ' + stylesheetUrl.pathname + ' (' + css.length + ' characters)');
        console.log('CSS motion: ' + keyframes + ' keyframes / ' + animationRules + ' animation declarations');
        console.log('Icon fonts: ' + JSON.stringify(iconFonts));
        process.exit(0);
      }
    }
  } catch (error) {
    lastFailure = error instanceof Error ? error.message : String(error);
  }

  console.warn('Pages smoke test attempt ' + attempt + '/20: ' + lastFailure);
  if (attempt < 20) await delay(3000);
}

throw new Error('HOVIYAT_PAGES_SMOKE_TEST_FAILED: ' + lastFailure);
