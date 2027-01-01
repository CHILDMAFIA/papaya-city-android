import type { Hud as HudState, Game } from "../game/engine";
import { cn } from "../utils/cn";

function arc(cx: number, cy: number, r: number, a0: number, a1: number) {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M ${x0} ${y0} A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1}`;
}

function Speedo({ hud }: { hud: HudState }) {
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
  const f = Math.min(1, hud.rpm / 8200);
  const red = hud.rpm > 7400;
  return (
    <div className="relative h-40 w-40 sm:h-52 sm:w-52">
      <svg viewBox="0 0 200 200" className="h-full w-full drop-shadow-[0_4px_20px_rgba(0,0,0,0.6)]">
        <circle cx="100" cy="100" r="94" fill="rgba(6,7,12,0.62)" stroke="rgba(255,255,255,0.08)" />
        <path d={arc(100, 100, 82, a0, a1)} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="9" />
        <path d={arc(100, 100, 82, a0 + (a1 - a0) * 0.88, a1)} fill="none" stroke="rgba(239,68,68,0.45)" strokeWidth="9" />
        <path d={arc(100, 100, 82, a0, a0 + Math.max(0.01, (a1 - a0) * f))} fill="none" stroke={red ? "#ef4444" : "#ff7a00"} strokeWidth="9" />
        {Array.from({ length: 9 }, (_, i) => {
          const a = a0 + ((a1 - a0) * i) / 8.2;
          return (
            <text key={i} x={100 + Math.cos(a) * 66} y={103 + Math.sin(a) * 66} textAnchor="middle" fontSize="9" fill="rgba(255,255,255,0.45)" fontWeight="700">
              {i}
            </text>
          );
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-white">
        <div className="text-4xl font-black italic tabular-nums sm:text-5xl">{hud.speed}</div>
        <div className="text-[10px] font-bold tracking-[0.35em] text-white/45">KM/H</div>
        <div className="mt-1 rounded bg-white/10 px-2.5 text-lg font-black text-orange-400 sm:mt-2">{hud.gear}</div>
      </div>
    </div>
  );
}

function TouchButton({ label, onPress, className }: { label: string; onPress: (v: boolean) => void; className?: string }) {
  return (
    <button
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onPress(true);
      }}
      onPointerUp={() => onPress(false)}
      onPointerCancel={() => onPress(false)}
      onContextMenu={(e) => e.preventDefault()}
      className={cn("pointer-events-auto h-16 w-16 touch-none select-none rounded-full border border-white/20 bg-black/45 text-lg font-black text-white backdrop-blur active:bg-orange-500/70", className)}
    >
      {label}
    </button>
  );
}

export function Hud({ hud, game, minimapRef, touch }: { hud: HudState; game: Game; minimapRef: (c: HTMLCanvasElement | null) => void; touch: boolean }) {
  const urgent = hud.timer < 10;
  return (
    <div className="pointer-events-none absolute inset-0 select-none text-white">
      {!hud.photo && (
        <>
          <div className="absolute left-3 top-3 rounded-xl border border-white/10 bg-black/45 px-4 py-2 backdrop-blur">
            <div className="text-[10px] font-bold tracking-[0.3em] text-white/45">SCORE</div>
            <div className="text-2xl font-black italic tabular-nums">{hud.score.toLocaleString()}</div>
            <div className="flex items-center gap-3 text-xs font-bold">
              <span className={cn(urgent ? "animate-pulse text-red-400" : "text-cyan-300")}>⏱ {Math.ceil(hud.timer)}s</span>
              {hud.combo > 1 && <span className="text-orange-400">COMBO x{hud.combo}</span>}
            </div>
          </div>

          <div className="absolute left-1/2 top-3 flex -translate-x-1/2 flex-col items-center max-sm:top-24">
            <svg width="38" height="38" viewBox="-20 -20 40 40" style={{ transform: `rotate(${hud.targetAngle}rad)` }} className="drop-shadow-[0_0_8px_#22d3ee]">
              <path d="M0 -17 L13 12 L0 5 L-13 12 Z" fill="#22d3ee" />
            </svg>
            <div className="rounded-full bg-black/50 px-3 py-0.5 text-xs font-bold tabular-nums text-cyan-200">{Math.round(hud.targetDist)} m</div>
          </div>

          <div className={cn("absolute", touch ? "right-2 top-16 origin-top-right scale-75" : "bottom-3 right-3")}>
            <Speedo hud={hud} />
          </div>

          <div className={cn("absolute", touch ? "left-3 top-28" : "bottom-3 left-3")}>
            <canvas
              ref={minimapRef}
              width={320}
              height={320}
              className={cn("rounded-full border border-white/15 shadow-2xl", touch ? "h-24 w-24" : "h-40 w-40 sm:h-48 sm:w-48")}
            />
          </div>
        </>
      )}

      {hud.message && !hud.photo && (
        <div key={hud.message.id} className={cn("absolute left-1/2 w-full -translate-x-1/2 animate-[pop_0.35s_ease-out] px-4 text-center", touch ? "top-[32%]" : "top-[22%]")}>
          <div className="text-2xl font-black italic tracking-wide text-white [text-shadow:0_0_18px_rgba(255,122,0,0.9)] sm:text-4xl">{hud.message.title}</div>
          {hud.message.sub && <div className="mt-1 text-sm font-semibold text-white/85 [text-shadow:0_1px_6px_#000]">{hud.message.sub}</div>}
        </div>
      )}

      {!touch && !hud.photo && (
        <div className="absolute bottom-2 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded-full bg-black/40 px-4 py-1 text-[11px] text-white/60 backdrop-blur lg:block">
          WASD / arrows drive · SPACE drift · C camera · B look back · H horn · R reset · P photo · G graphics · M mute · ESC pause · {hud.camera} · {hud.fps} fps
        </div>
      )}
      {hud.photo && <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/40 px-4 py-1 text-xs text-white/60">Photo mode · C to change angle · P to exit</div>}

      {touch && (
        <>
          <div className="absolute bottom-5 left-4 flex gap-3">
            <TouchButton label="◀" onPress={(v) => (game.input.left = v)} />
            <TouchButton label="▶" onPress={(v) => (game.input.right = v)} />
          </div>
          <div className="absolute bottom-5 right-4 flex items-end gap-3">
            <TouchButton label="⤾" onPress={(v) => (game.input.hand = v)} className="h-12 w-12" />
            <TouchButton label="▼" onPress={(v) => (game.input.brake = v)} />
            <TouchButton label="▲" onPress={(v) => (game.input.gas = v)} className="h-20 w-20" />
          </div>
        </>
      )}
    </div>
  );
}
