/**
 * This aircraft's lesson data, as one chunk loaded when the aircraft is chosen (see schema.ts). Its files
 * are overlays on the Airbus family's (src/data/overlay.ts), a chunk shared with the other Airbus types.
 */
import { resolveLessonData } from '../overlay';
import controls from './controls.json';
import * as airbus from '../families/airbus';

export const lessons = resolveLessonData(
  { controls, procedures: import.meta.glob('./procedures/*.json', { eager: true, import: 'default' }) },
  { airbus },
);
