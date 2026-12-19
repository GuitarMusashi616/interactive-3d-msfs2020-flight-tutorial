/**
 * Reads lesson data from disk the way src/data/<aircraft>/index.ts bundles it, and resolves the overlays
 * on the family files (src/data/overlay.ts, loaded directly by Node), for the CLI checks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLessonData } from '../src/data/overlay.ts';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(REPO, 'src/data');
const FAMILY_DIR = path.join(DATA_DIR, 'families');

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** controls.json and procedures (keyed `./procedures/<file>` as import.meta.glob does) of a data folder. */
export function readLessonFiles(dir) {
  const procDir = path.join(dir, 'procedures');
  const procedures = Object.fromEntries(
    fs.readdirSync(procDir).filter((f) => f.endsWith('.json')).sort().map((f) => [`./procedures/${f}`, readJson(path.join(procDir, f))]),
  );
  return { controls: readJson(path.join(dir, 'controls.json')), procedures };
}

/** Family name → its lesson files (src/data/families/<family>/). */
export function readFamilies() {
  if (!fs.existsSync(FAMILY_DIR)) return {};
  return Object.fromEntries(fs.readdirSync(FAMILY_DIR).sort().map((f) => [f, readLessonFiles(path.join(FAMILY_DIR, f))]));
}

/** The aircraft folders (those with a controls.json; families/ has none at its top). */
export const aircraftFolders = () => fs.readdirSync(DATA_DIR).filter((d) => fs.existsSync(path.join(DATA_DIR, d, 'controls.json'))).sort();

/** An aircraft's controls and procedures with overlays resolved: { controls, procedures, errors, lint }. */
export const resolvedLessonData = (aircraft, families = readFamilies()) => resolveLessonData(readLessonFiles(path.join(DATA_DIR, aircraft)), families);
