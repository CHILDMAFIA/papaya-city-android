import type { ReactNode } from "react";
import { PAINTS, type Effects, type Grade, type Quality, type TimeOfDay, type TrafficDensity } from "../game/constants";
import type { Settings } from "../game/engine";
import { cn } from "../utils/cn";

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1 rounded-lg bg-white/5 p-1">
      {options.map(([v, label]) => (
        <button
          key={v}
          onClick={(e) => {
            onChange(v);
            e.currentTarget.blur();
          }}
          className={cn(
            "flex-1 rounded-md px-2 py-1.5 text-xs font-semibold uppercase tracking-wider transition",
            value === v ? "bg-orange-500 text-black" : "text-white/60 hover:bg-white/10 hover:text-white",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.25em] text-white/40">{label}</div>
      {children}
    </div>
  );
}

export function PaintPicker({ value, onChange }: { value: number; onChange: (c: number) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {PAINTS.map((p) => (
        <button
          key={p.name}
          title={p.name}
          aria-label={p.name}
          onClick={(e) => {
            onChange(p.color);
            e.currentTarget.blur();
          }}
          className={cn(
            "h-7 w-7 rounded-full border border-white/20 transition hover:scale-110",
            value === p.color && "ring-2 ring-white ring-offset-2 ring-offset-black",
          )}
          style={{ background: `radial-gradient(circle at 32% 28%, #ffffffaa, #${p.color.toString(16).padStart(6, "0")} 38%, #000 130%)` }}
        />
      ))}
    </div>
  );
}

export const TIMES: [TimeOfDay, string][] = [["sunset", "Sunset"], ["night", "Neon Night"], ["day", "Day"]];
export const DENSITIES: [TrafficDensity, string][] = [["light", "Light"], ["heavy", "Heavy"], ["gridlock", "Gridlock"]];
export const QUALITIES: [Quality, string][] = [["low", "Low"], ["medium", "Medium"], ["high", "Ultra"]];
const GRADES: [Grade, string][] = [["cinematic", "Film"], ["tealOrange", "Teal"], ["vivid", "Vivid"], ["noir", "Noir"], ["natural", "Raw"]];

const FX: [keyof Effects, string][] = [
  ["clearCoat", "Clear coat"],
  ["reflections", "Planar reflections"],
  ["bloom", "Neon bloom"],
  ["godRays", "God rays"],
  ["motionBlur", "Motion blur"],
  ["displacement", "Displacement map"],
  ["ao", "Ambient occlusion"],
  ["hdri", "HDRI sky"],
  ["roughnessMap", "Roughness map"],
  ["particles", "Particle system"],
  ["volumetricFog", "Volumetric fog"],
  ["dof", "Depth of field"],
  ["colorGrading", "Color grading"],
  ["rain", "Rain storm"],
];

export function GraphicsPanel({ settings, onChange, onClose }: { settings: Settings; onChange: (s: Settings) => void; onClose: () => void }) {
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });
  return (
    <div className="pointer-events-auto absolute right-3 top-16 z-30 max-h-[calc(100%-5rem)] w-80 max-w-[calc(100%-1.5rem)] space-y-4 overflow-y-auto rounded-2xl border border-white/10 bg-black/80 p-4 text-white shadow-2xl backdrop-blur-xl">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-black uppercase tracking-[0.2em]">Graphics &amp; World</h2>
        <button onClick={onClose} className="rounded px-2 text-white/50 hover:text-white" aria-label="Close">✕</button>
      </div>
      <Field label="Time of day"><Segmented value={settings.time} options={TIMES} onChange={(v) => set("time", v)} /></Field>
      <Field label="Traffic"><Segmented value={settings.density} options={DENSITIES} onChange={(v) => set("density", v)} /></Field>
      <Field label="Quality"><Segmented value={settings.quality} options={QUALITIES} onChange={(v) => set("quality", v)} /></Field>
      <Field label="Color grade"><Segmented value={settings.grade} options={GRADES} onChange={(v) => set("grade", v)} /></Field>
      <Field label="Paint"><PaintPicker value={settings.paint} onChange={(v) => set("paint", v)} /></Field>
      <Field label="Effects">
        <div className="grid grid-cols-1 gap-1">
          {FX.map(([key, label]) => (
            <button
              key={key}
              role="switch"
              aria-checked={settings.effects[key]}
              onClick={(e) => {
                set("effects", { ...settings.effects, [key]: !settings.effects[key] });
                e.currentTarget.blur();
              }}
              className="flex items-center justify-between rounded-lg px-2 py-1.5 text-sm text-white/80 hover:bg-white/5"
            >
              <span>{label}</span>
              <span className={cn("relative h-4 w-8 rounded-full transition", settings.effects[key] ? "bg-orange-500" : "bg-white/15")}>
                <span className={cn("absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all", settings.effects[key] ? "left-[18px]" : "left-0.5")} />
              </span>
            </button>
          ))}
        </div>
      </Field>
    </div>
  );
}
