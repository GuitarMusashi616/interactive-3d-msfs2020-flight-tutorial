import { PRESETS, TIERS, TEXTURE_SETS, tierOf, useGraphics, type GraphicsSettings, type Tier } from '../graphics';
import { textureSets } from '../localModels';
import { useConfig } from '../config';

const TIER_NAMES: Record<Tier, string> = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };

/** One setting: a select whose first entry follows the preset. */
function Choice<K extends keyof GraphicsSettings>({ label, k, options, format }: {
  label: string;
  k: K;
  options: GraphicsSettings[K][];
  format: (v: GraphicsSettings[K]) => string;
}) {
  const g = useGraphics();
  const preset = PRESETS[g.tier ?? g.autoTier][k];
  const value = g.overrides[k];
  return (
    <label>
      <span className="muted small">{label}</span>
      <select
        value={value === undefined ? '' : String(value)}
        onChange={(e) => g.set(k, e.target.value === '' ? undefined : options.find((o) => String(o) === e.target.value))}
      >
        <option value="">Preset ({format(preset)})</option>
        {options.map((o) => (
          <option key={String(o)} value={String(o)}>
            {format(o)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Graphics: the tier (or the one detected for this GPU) and the individual settings. Applied at once. */
export function GraphicsSection({ title = true }: { title?: boolean }) {
  const g = useGraphics();
  const aircraft = useConfig((s) => s.flight.aircraft);
  const sets = textureSets(aircraft);
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  return (
    <section>
      {title && <h3>Graphics</h3>}
      <div className="route-grid">
        <label>
          <span className="muted small">Quality</span>
          <select value={g.tier ?? ''} onChange={(e) => g.setTier((e.target.value || null) as Tier | null)}>
            <option value="">Auto ({TIER_NAMES[g.autoTier]})</option>
            {TIERS.map((t) => (
              <option key={t} value={t}>
                {TIER_NAMES[t]}
              </option>
            ))}
          </select>
        </label>
        <Choice label="Textures (reloads the cockpit)" k="textureSet" options={TEXTURE_SETS}
          format={(v) => `${v}${sets.includes(v) ? '' : ' (not installed)'}`} />
        <Choice label="Resolution" k="renderScale" options={[0.5, 0.75, 1]} format={pct} />
        <Choice label="Highest pixel ratio" k="maxDpr" options={[1, 1.5, 1.75, 2, 3]} format={(v) => `${v}×`} />
        <Choice label="Anti-aliasing" k="msaa" options={[0, 2, 4, 8]} format={(v) => (v ? `${v}× MSAA` : 'Off')} />
        <Choice label="Display screens" k="displayScale" options={[0.5, 0.75, 1, 1.5, 2]} format={pct} />
        <Choice label="Reflections" k="envMapSize" options={[64, 128, 256, 512]} format={(v) => `${v} px`} />
        <Choice label="Clouds" k="cloudSlices" options={[0, 5, 10, 14]} format={(v) => (v ? `${v} layers` : 'Off')} />
        <Choice label="Airports drawn up to" k="drawDistanceKm" options={[30, 70, 120]} format={(v) => `${v} km`} />
      </div>
      <p className="muted small">
        {tierOf(g) !== (g.tier ?? g.autoTier) ? `Forced to ${TIER_NAMES[tierOf(g)]} by the page address. ` : ''}
        Auto picks the tier from this graphics card ({g.gpu.renderer}); the resolution is lowered within it while the
        frame rate is low, only as far as that helps.{' '}
        {Object.keys(g.overrides).length > 0 && (
          <button className="link" onClick={g.resetOverrides}>
            Back to the preset
          </button>
        )}
      </p>
    </section>
  );
}
