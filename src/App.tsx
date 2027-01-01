import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_EFFECTS, PAINTS } from "./game/constants";
import { Game, type Hud as HudState, type Settings } from "./game/engine";
import { Hud } from "./ui/Hud";
import { DENSITIES, Field, GraphicsPanel, PaintPicker, QUALITIES, Segmented, TIMES } from "./ui/Controls";

const isTouch = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;

const initialSettings: Settings = {
  effects: DEFAULT_EFFECTS,
  time: "sunset",
  density: "heavy",
  quality: isTouch ? "low" : "medium",
  grade: "cinematic",
  paint: PAINTS[0].color,
};

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={label}
      aria-label={label}
      onClick={(e) => {
        onClick();
        e.currentTarget.blur();
      }}
      className="h-10 min-w-10 rounded-xl border border-white/10 bg-black/45 px-3 text-sm font-bold text-white backdrop-blur transition hover:bg-orange-500 hover:text-black"
    >
      {children}
    </button>
  );
}

export default function App() {
  const mount = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [settings, setSettings] = useState(initialSettings);
  const [loading, setLoading] = useState({ f: 0, label: "Starting engine", done: false });
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [panel, setPanel] = useState(false);
  const [muted, setMuted] = useState(false);
  const [hud, setHud] = useState<HudState | null>(null);

  useEffect(() => {
    let g: Game;
    try {
      g = new Game(mount.current!, initialSettings, setHud);
    } catch (e) {
      console.error(e);
      setError("This game needs WebGL 2. Please enable hardware acceleration or try another browser.");
      return;
    }
    gameRef.current = g;
    g.init((f, label) => setLoading({ f, label, done: f >= 1 }))
      .then(() => {
        setGame(g);
        (window as unknown as { __game: Game }).__game = g;
      })
      .catch((e: Error) => {
        if (e.message === "disposed") return;
        console.error(e);
        setError("The city failed to load: " + e.message);
      });
    return () => {
      g.dispose();
      gameRef.current = null;
    };
  }, []);

  useEffect(() => {
    gameRef.current?.setSettings(settings);
  }, [settings]);

  const minimapRef = useCallback((c: HTMLCanvasElement | null) => gameRef.current?.setMinimap(c), []);

  const paused = hud?.paused ?? false;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const g = gameRef.current;
      if (!g || !started) return;
      if (e.key === "Escape") g.setPaused(!paused);
      if (e.key.toLowerCase() === "g") setPanel((p) => !p);
    };
    const onHide = () => {
      if (document.hidden && started) gameRef.current?.setPaused(true);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [started, paused]);

  const drive = () => {
    game?.drive();
    setStarted(true);
    setPanel(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((s) => ({ ...s, [k]: v }));
  const paintName = PAINTS.find((p) => p.color === settings.paint)?.name;

  return (
    <div className="fixed inset-0 overflow-hidden bg-black font-sans">
      <div ref={mount} className="absolute inset-0" />

      {!loading.done && !error && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-[radial-gradient(ellipse_at_center,#1b1030,#050308_70%)] text-white">
          <div className="text-4xl font-black italic tracking-tight sm:text-6xl">
            PAPAYA <span className="text-orange-500">CITY</span>
          </div>
          <div className="mt-8 h-1.5 w-72 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-gradient-to-r from-orange-500 to-pink-500 transition-all" style={{ width: `${loading.f * 100}%` }} />
          </div>
          <div className="mt-3 text-xs font-bold uppercase tracking-[0.3em] text-white/45">{loading.label}…</div>
        </div>
      )}

      {error && <div className="absolute inset-0 z-50 flex items-center justify-center bg-black p-8 text-center text-white">{error}</div>}

      {game && !started && (
        <div className="pointer-events-none absolute inset-0 flex items-stretch bg-gradient-to-r from-black/85 via-black/30 to-transparent">
          <div className="pointer-events-auto flex w-full max-w-md flex-col gap-4 overflow-y-auto p-6 text-white sm:px-10 [@media(max-height:760px)]:gap-2 [@media(max-height:760px)]:py-3">
            <div className="mt-auto">
              <div className="text-[11px] font-bold uppercase tracking-[0.45em] text-orange-400">McLaren street driving</div>
              <h1 className="mt-1 text-5xl font-black italic leading-[0.9] tracking-tight sm:text-7xl [@media(max-height:760px)]:text-4xl">
                PAPAYA
                <br />
                <span className="bg-gradient-to-r from-orange-400 to-pink-500 bg-clip-text pr-2 text-transparent">CITY</span>
              </h1>
              <p className="mt-3 text-sm text-white/65 [@media(max-height:680px)]:hidden">Thread a McLaren through packed downtown traffic. Skim past cars for combos and race the clock between beacons.</p>
            </div>
            <Field label={`Paint — ${paintName}`}><PaintPicker value={settings.paint} onChange={(v) => set("paint", v)} /></Field>
            <Field label="Time of day"><Segmented value={settings.time} options={TIMES} onChange={(v) => set("time", v)} /></Field>
            <Field label="Traffic"><Segmented value={settings.density} options={DENSITIES} onChange={(v) => set("density", v)} /></Field>
            <Field label="Quality"><Segmented value={settings.quality} options={QUALITIES} onChange={(v) => set("quality", v)} /></Field>
            <button
              onClick={drive}
              className="shrink-0 rounded-2xl bg-gradient-to-r from-orange-500 to-orange-400 py-4 [@media(max-height:760px)]:py-2.5 text-xl font-black italic uppercase tracking-widest text-black shadow-[0_0_40px_rgba(255,122,0,0.45)] transition hover:scale-[1.02] hover:shadow-[0_0_60px_rgba(255,122,0,0.7)]"
            >
              Drive ▶
            </button>
            <div className="mb-auto flex items-center justify-between text-[11px] text-white/45">
              <span>{isTouch ? "On-screen pedals · ⤾ to drift" : "WASD / arrows · Space to drift · C camera"}</span>
              <button onClick={() => setPanel((p) => !p)} className="font-bold uppercase tracking-widest text-orange-300 hover:text-orange-200">
                All effects ⚙
              </button>
            </div>
          </div>
        </div>
      )}

      {game && started && hud && <Hud hud={hud} game={game} minimapRef={minimapRef} touch={isTouch} />}

      {game && started && hud && (
        <div className="absolute right-3 top-3 z-20 flex gap-2">
          <IconButton label="Camera (C)" onClick={() => game.cycleCamera()}>🎥</IconButton>
          <IconButton label="Photo mode (P)" onClick={() => game.togglePhoto()}>📷</IconButton>
          <IconButton label="Graphics (G)" onClick={() => setPanel((p) => !p)}>⚙</IconButton>
          <IconButton label="Mute (M)" onClick={() => setMuted(game.toggleMute())}>{muted ? "🔇" : "🔊"}</IconButton>
          <IconButton label="Pause (Esc)" onClick={() => game.setPaused(!paused)}>{paused ? "▶" : "⏸"}</IconButton>
        </div>
      )}

      {game && started && paused && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/55 text-white backdrop-blur-sm">
          <div className="text-4xl font-black italic tracking-widest">PAUSED</div>
          <button onClick={() => game.setPaused(false)} className="w-56 rounded-xl bg-orange-500 py-3 font-black uppercase tracking-widest text-black">Resume</button>
          <button onClick={() => { game.resetCar(); game.setPaused(false); }} className="w-56 rounded-xl bg-white/10 py-3 font-bold uppercase tracking-widest hover:bg-white/20">Reset car</button>
          <button onClick={() => { game.drive(); }} className="w-56 rounded-xl bg-white/10 py-3 font-bold uppercase tracking-widest hover:bg-white/20">Restart run</button>
        </div>
      )}

      {panel && game && <GraphicsPanel settings={settings} onChange={setSettings} onClose={() => setPanel(false)} />}
    </div>
  );
}
