import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const types = new Map([
  ['html', 'text/html'], ['mjs','text/javascript'], ['css','text/css'],
  ['svg','image/svg+xml'], ['json','application/json'], ['png','image/png']
]);
const port = Number(process.env.PORT ?? '4173');
const host = '127.0.0.1';
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Use a valid PORT number.');

const server = createServer(async (req, res) => {
  if (!['GET','HEAD'].includes(req.method ?? '')) return res.writeHead(405).end();
  const path = req.url?.split('?')[0];
  const name = path === '/' ? 'index.html' : path?.match(/^\/([a-z0-9_-]+\.[a-z]+)$/)?.[1];
  const type = name && types.get(name.split('.')[1] ?? '');
  if (!name || !type) return res.writeHead(404).end();
  try {
    const bytes = await readFile(new URL('docs/' + name, import.meta.url));
    res.writeHead(200, { 'Content-Type':type, 'X-Content-Type-Options':'nosniff', 'Cache-Control':'no-store' });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(port, host, () => {
  const address = server.address();
  if (address && typeof address !== 'string') console.log('Open http://' + host + ':' + address.port + '/');
});
