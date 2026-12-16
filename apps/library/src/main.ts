import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { filesystem } from './filesystem.ts';
import { createLibrary } from './server.ts';

const serve = createLibrary(filesystem('/data'));
const server = createServer(async (req, res) => {
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  try {
    const headers = new Headers();
    for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
    const response = await serve(new Request('http://localhost' + req.url, {
      method: req.method!, headers, signal: controller.signal,
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) await pipeline(response.body, res, { signal: controller.signal });
    else res.end();
  } catch (cause) {
    if (controller.signal.aborted) return;
    console.error(cause);
    if (res.headersSent) res.destroy();
    else res.writeHead(500).end();
  }
});
server.listen(8080);
process.once('SIGTERM', () => server.close());
