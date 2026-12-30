import { readFile, mkdir, writeFile } from 'node:fs/promises';

// A dependency-free Cloudflare Worker bundle. Local development uses the same API.
const publicFiles = ['index.html', 'styles.css', 'app.js', 'favicon.svg', 'map.js'];
const contentTypes = ['text/html; charset=utf-8', 'text/css; charset=utf-8', 'text/javascript; charset=utf-8', 'image/svg+xml', 'text/javascript; charset=utf-8'];
const assets = {};
for (const [index, file] of publicFiles.entries()) assets[`/${file}`] = { content: await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8'), type: contentTypes[index] };
assets['/'] = assets['/index.html'];
const demo = await readFile(new URL('../server/demo.mjs', import.meta.url), 'utf8');
const planner = await readFile(new URL('../server/planner.mjs', import.meta.url), 'utf8');
const api = (await readFile(new URL('../server/api.mjs', import.meta.url), 'utf8')).replace(/^import .*from '\.\/[^']+\.mjs';\r?\n/gm, '');
const source = `${demo}\n${planner}\n${api}\nconst assets = ${JSON.stringify(assets)};\nexport default { async fetch(request, env) { const url = new URL(request.url); if (url.pathname.startsWith('/api/')) return handleApi(request, env); const asset = assets[url.pathname]; if (!asset) return new Response('Not found', {status:404}); return new Response(asset.content, {headers:{'Content-Type':asset.type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}}); } };\n`;
await mkdir(new URL('../dist/server/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/server/index.js', import.meta.url), source);
console.log('Built dist/server/index.js (frontend + API worker)');
