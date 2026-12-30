import assert from 'node:assert/strict';

const rawUrl = process.env.HOVIYAT_PAGES_URL;
assert.ok(rawUrl, 'HOVIYAT_PAGES_URL must be provided by the Pages deployment output');

const pageUrl = new URL(rawUrl);
pageUrl.searchParams.set('_hoviyat_pages_probe', String(Date.now()));

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const attr = (tag, name) => {
  const match = [...tag.matchAll(/([A-Za-z_:][A-Za-z0-9_:.-]*)\s*=\s*"([^"]*)"/g)]
    .find(item => item[1].toLowerCase() === name.toLowerCase());
  return match?.[2];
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
    } else {
      const moduleTag = [...html.matchAll(/<script\b[^>]*>/gi)]
        .map(match => match[0])
        .find(tag => (attr(tag, 'type') || '').toLowerCase() === 'module' && attr(tag, 'src'));

      if (!moduleTag) {
        lastFailure = 'Published HTML has no Vite module entrypoint; a legacy or incomplete site may be active';
      } else {
        const entryUrl = new URL(attr(moduleTag, 'src'), pageResponse.url);
        const entryResponse = await fetch(entryUrl, {
          cache: 'no-store',
          redirect: 'follow',
          signal: AbortSignal.timeout(10000)
        });
        const entryBody = await entryResponse.text();

        if (!entryResponse.ok || !entryBody.trim()) {
          lastFailure = 'Vite entry bundle failed: HTTP ' + entryResponse.status + ' at ' + entryUrl.href;
        } else {
          assert.equal(entryUrl.origin, pageUrl.origin, 'Vite entrypoint must stay on the deployed Pages origin');
          assert.ok(entryUrl.pathname.startsWith(pageUrl.pathname), 'Vite entrypoint must stay inside the repository Pages base path');
          console.log('HOVIYAT_PAGES_SMOKE_TEST_PASS');
          console.log('Page: ' + pageResponse.url);
          console.log('Vite entry: ' + entryUrl.pathname);
          process.exit(0);
        }
      }
    }
  } catch (error) {
    lastFailure = error instanceof Error ? error.message : String(error);
  }

  console.warn('Pages smoke test attempt ' + attempt + '/20: ' + lastFailure);
  if (attempt < 20) await delay(3000);
}

throw new Error('HOVIYAT_PAGES_SMOKE_TEST_FAILED: ' + lastFailure);
