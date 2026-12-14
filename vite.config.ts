import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Serves the git-ignored `assets-local/` folder (converted MSFS assets, personal use only) at
 * `/assets-local/` in dev and preview. The assets are deliberately NOT copied into `dist/`.
 */
function localAssets(): Plugin {
  const root = path.resolve(import.meta.dirname, 'assets-local');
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
    name: 'local-msfs-assets',
    configureServer: (server) => void server.middlewares.use(handler),
    configurePreviewServer: (server) => void server.middlewares.use(handler),
  };
}

export default defineConfig({
  plugins: [react(), localAssets()],
  server: { port: 5173 },
  build: { chunkSizeWarningLimit: 2000 },
});
