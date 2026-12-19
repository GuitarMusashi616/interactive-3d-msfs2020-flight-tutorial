/**
 * Instrument library: what every display drawing shares. The drawing code must not use images, gradients
 * or Path2D objects: the display scheduler compares the drawing calls to skip unchanged pictures.
 */
export type G = CanvasRenderingContext2D;
export const FONT = '"Roboto Mono", "DejaVu Sans Mono", Consolas, "Courier New", monospace';
export const COL = { G: '#35ff4a', C: '#2fe0ff', M: '#ff4dff', W: '#ffffff', Y: '#ffe94d', A: '#ffb020', D: '#7d8590' };
export const rad = (d: number) => (d * Math.PI) / 180;

export function text(g: G, t: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = 'left', weight = 600) {
  g.font = `${weight} ${size}px ${FONT}`;
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillText(t, x, y);
}

export function box(g: G, x: number, y: number, w: number, h: number, stroke = '#fff', fill = '#000') {
  g.fillStyle = fill;
  g.fillRect(x, y, w, h);
  g.strokeStyle = stroke;
  g.lineWidth = 2;
  g.strokeRect(x, y, w, h);
}

