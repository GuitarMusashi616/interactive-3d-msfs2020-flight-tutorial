import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AIRCRAFT_IDS } from './src/aircraft/ids';

/**
 * Serves the local `assets-local/` folder at `/assets-local/` in dev and preview.
 */
function localAssets(): Plugin {
  const root = path.resolve(import.meta.dirname, 'assets-local');
  const hosted = process.env.VITE_HOSTED === '1';
  const manifests = Object.fromEntries(AIRCRAFT_IDS.map((id) => {
    const dir = path.join(root, id);
    if (!hosted) return [id, []];
    const entries = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((name) => fs.statSync(path.join(dir, name)).isFile() && name !== 'manifest.json')
      .map((name) => {
        const data = fs.readFileSync(path.join(dir, name));
        return { path: name.split(path.sep).join('/'), size: data.length,
          hash: createHash('sha256').update(data).digest('hex') };
      });
    for (const file of ['meta.json', 'cockpit.gltf', 'cockpit.bin'])
      if (!entries.some((entry) => entry.path === file)) throw new Error(`Missing ${id}/${file}`);
    return [id, entries];
  }));
  const types: Record<string, string> = {
    '.gltf': 'model/gltf+json',
    '.bin': 'application/octet-stream',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.json': 'application/json',
    '.txt': 'text/plain; charset=utf-8',
  };
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    if (!req.url?.startsWith('/assets-local/')) return next();
    const rel = decodeURIComponent(req.url.slice('/assets-local/'.length).split('?')[0]);
    const file = path.resolve(root, rel);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.statusCode = 404;
      res.end('Not found: run `npm run setup-assets` first.');
      return;
    }
    res.setHeader('Content-Type', types[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
  };
  return {
    name: 'local-aircraft-assets',
    config: () => ({ define: { __AIRCRAFT_FILES__: JSON.stringify(manifests) } }),
    writeBundle(options) {
      if (!hosted || !options.dir) return;
      for (const [id, entries] of Object.entries(manifests)) {
        const dest = path.join(options.dir, 'assets-local', id);
        fs.cpSync(path.join(root, id), dest, { recursive: true });
        fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(entries.map((entry) => entry.path)));
      }
    },
    configureServer: (server) => void server.middlewares.use(handler),
    configurePreviewServer: (server) => void server.middlewares.use(handler),
  };
}

export default defineConfig({
  plugins: [react(), localAssets()],
  server: { port: 5173 },
  build: { chunkSizeWarningLimit: 2000 },
});
