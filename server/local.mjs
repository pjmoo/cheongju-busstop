import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { APP_REVISION, handleApi, isDemo } from './api.mjs';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
const port = Number(process.env.PORT || 3000);
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname.startsWith('/api/')) {
      const result = await handleApi(new Request(url, { method: req.method }), process.env);
      res.writeHead(result.status, Object.fromEntries(result.headers));
      return res.end(Buffer.from(await result.arrayBuffer()));
    }
    const files = { '/': 'index.html', '/index.html': 'index.html', '/styles.css': 'styles.css', '/app.js': 'app.js', '/map.js': 'map.js', '/favicon.svg': 'favicon.svg' };
    const file = files[url.pathname];
    if (!file) { res.writeHead(404); return res.end('Not found'); }
    const body = await readFile(path.join(root, file));
    res.writeHead(200, { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  } catch { res.writeHead(500); res.end('Server error'); }
});
server.on('error', error => {
  if (error.code === 'EADDRINUSE') console.error(`${port}번 포트를 사용하는 서버가 이미 실행 중입니다. 기존 서버 창에서 Ctrl+C로 종료한 후 start-preview.cmd를 다시 실행하세요.`);
  else console.error(`서버를 실행하지 못했습니다. 오류 코드: ${error.code || 'UNKNOWN'}`);
  process.exitCode = 1;
});
server.listen(port, '0.0.0.0', () => {
  console.log(`TAGO Cheongju bus: http://127.0.0.1:${port}`);
  console.log(`Server revision: ${APP_REVISION}`);
  console.log(`Project: ${fileURLToPath(new URL('../', import.meta.url))}`);
  console.log(isDemo(process.env) ? 'Data mode: Cheongju samples' : 'Data mode: live TAGO API');
  console.log(process.env.KAKAO_JS_KEY?.trim() ? 'Kakao map: key configured' : 'Kakao map: key missing');
  for (const entries of Object.values(networkInterfaces())) for (const info of entries || []) if (info.family === 'IPv4' && !info.internal) console.log(`Mobile (same Wi-Fi): http://${info.address}:${port}`);
});
