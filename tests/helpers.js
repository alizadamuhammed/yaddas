'use strict';
// Test helpers: a static server for site/ and a fresh browser page with the app.
const http = require('http');
const fs = require('fs');
const path = require('path');

const SITE = path.join(__dirname, '..', 'site');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let file = path.join(SITE, decodeURIComponent(url.pathname));
    if (!file.startsWith(SITE)) { res.writeHead(403); return res.end(); }
    if (file.endsWith(path.sep)) file = path.join(file, 'index.html');
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(buf);
    });
  });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ server, base: `http://127.0.0.1:${server.address().port}/` })));
}

// A new browser context (empty storage), no service worker, so each test starts clean.
// `init` runs before the app's scripts (e.g. to put records into localStorage).
// `setup(ctx)` runs before the page opens (e.g. fakeGithub), its result is returned as `extra`.
async function openApp(browser, base, { init, arg, setup } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const extra = setup ? await setup(ctx) : undefined;
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (init) await page.addInitScript(init, arg);
  await page.goto(base);
  await page.waitForFunction(() => typeof render === 'function' && typeof runSync === 'function');
  return { ctx, page, errors, extra };
}

module.exports = { startServer, openApp, SITE };

// Fake GitHub contents API for data.json (and images/): enough for runSync().
async function fakeGithub(ctx, { items = [] } = {}) {
  const gh = { data: JSON.stringify({ version: 1, items }), sha: 's0', puts: [], files: new Map() };
  gh.items = () => JSON.parse(gh.data).items;
  await ctx.route('https://api.github.com/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const p = decodeURIComponent(url.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, ''));
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    const json = (status, body) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (p === '' || p === '/') return json(200, { private: true, permissions: { push: true } });
    if (p === '/contents/data.json') {
      if (req.method() === 'GET') return json(200, { encoding: 'base64', content: Buffer.from(gh.data).toString('base64'), sha: gh.sha });
      if (req.method() === 'PUT') {
        const body = JSON.parse(req.postData());
        if (gh.sha && body.sha !== gh.sha) return json(409, { message: 'conflict' });
        gh.data = Buffer.from(body.content, 'base64').toString('utf8');
        gh.sha = 's' + (gh.puts.length + 1);
        gh.puts.push(JSON.parse(gh.data));
        return json(200, { content: { sha: gh.sha } });
      }
    }
    if (p.startsWith('/contents/images/') && req.method() === 'PUT') {
      gh.imagePuts = (gh.imagePuts || 0) + 1;
      if (gh.failImage) return gh.failImage(route, json);
      gh.files.set(p, true);
      return json(201, { content: {} });
    }
    return json(404, { message: 'Not Found' });
  });
  return gh;
}

module.exports.fakeGithub = fakeGithub;
