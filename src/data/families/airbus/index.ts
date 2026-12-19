/** The Airbus family's lesson data: control meanings and base procedures, extended by the A320 and A380 files. */
import controls from './controls.json';

export { controls };
export const procedures: Record<string, unknown> = import.meta.glob('./procedures/*.json', { eager: true, import: 'default' });
