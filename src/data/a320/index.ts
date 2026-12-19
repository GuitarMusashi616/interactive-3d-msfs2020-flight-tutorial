/** This aircraft's lesson data, as one chunk loaded when the aircraft is chosen (see schema.ts). */
import controls from './controls.json';

export { controls };
export const procedures: Record<string, unknown> = import.meta.glob('./procedures/*.json', { eager: true, import: 'default' });
