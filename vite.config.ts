import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AIRCRAFT_IDS } from './src/aircraft/ids';

/**
 * Texture sets (assets-local/<id>/tex-<set>/, made by setup-assets) that are published on
 * the hosted site. The others (tex-4k) are only built locally: they are in .gitignore.
 */
const HOSTED_TEXTURE_SETS = ['1k', '2k'];

/**
 * Serves the local `assets-local/` folder at `/assets-local/` in dev and preview.
 */
function localAssets(): Plugin {
  const root = path.resolve(import.meta.dirname, 'assets-local');
  const hosted = process.env.VITE_HOSTED === '1';
  const useCatalog = hosted || !AIRCRAFT_IDS.every(id => fs.existsSync(path.join(root, id, 'meta.json')));
  const catalog = useCatalog && !process.env.PREPARE_ASSETS && fs.existsSync('aircraft-catalog.json')
    ? JSON.parse(fs.readFileSync('aircraft-catalog.json', 'utf8')) : undefined;
  if (catalog) {
    for (const id of AIRCRAFT_IDS) {
      if (!catalog.manifests[id]?.length || !catalog.textureSets[id]?.length)
        throw new Error(`Publish assets for ${id} first`);
    }
    if (!new URL(catalog.base).pathname.endsWith('/')) throw new Error('Invalid asset base');
  }
  /** Texture sets of each aircraft the app may use. */
  const textureSets = catalog?.textureSets ?? Object.fromEntries(AIRCRAFT_IDS.map((id) => {
    const dir = path.join(root, id);
    const sets = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^tex-\w+$/.test(f)).map((f) => f.slice(4)) : [];
    return [id, sets.filter((set) => !hosted || HOSTED_TEXTURE_SETS.includes(set))];
  }));
  const published = (id: string, name: string) => {
    const set = /(?:^|[\\/])tex-(\w+)[\\/]/.exec(name)?.[1];
    return !set || textureSets[id].includes(set);
  };
  const manifests: Record<string, {path: string; size: number; hash: string}[]> = catalog?.manifests ?? Object.fromEntries(AIRCRAFT_IDS.map((id) => {
    const dir = path.join(root, id);
    if (!hosted) return [id, []];
    const entries = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((name) => fs.statSync(path.join(dir, name)).isFile() && name !== 'manifest.json' && published(id, name))
      .map((name) => {
        const data = fs.readFileSync(path.join(dir, name));
        return { path: name.split(path.sep).join('/'), size: data.length,
          hash: createHash('sha256').update(data).digest('hex') };
      });
    for (const file of ['meta.json', 'cockpit.gltf', 'cockpit.bin'])
      if (!entries.some((entry) => entry.path === file)) throw new Error(`Missing ${id}/${file}`);
    return [id, entries];
  }));
  if (hosted && process.env.PREPARE_ASSETS) {
    fs.mkdirSync('.cache', { recursive: true });
    fs.writeFileSync('.cache/aircraft.json', JSON.stringify({ manifests, textureSets }));
  }
  const types: Record<string, string> = {
    '.gltf': 'model/gltf+json',
    '.bin': 'application/octet-stream',
    '.webp': 'image/webp',
    '.ktx2': 'image/ktx2',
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
    config: () => ({ define: { __R2_BASE__: JSON.stringify(catalog?.base ?? ''), __AIRCRAFT_FILES__: JSON.stringify(manifests), __TEXTURE_SETS__: JSON.stringify(textureSets) } }),
    writeBundle(options) {
      if (!hosted || catalog || process.env.PREPARE_ASSETS || !options.dir) return;
      for (const [id, entries] of Object.entries(manifests)) {
        const dest = path.join(options.dir, 'assets-local', id);
        fs.cpSync(path.join(root, id), dest, { recursive: true, filter: (src) => published(id, path.relative(path.join(root, id), src) + path.sep) });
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
