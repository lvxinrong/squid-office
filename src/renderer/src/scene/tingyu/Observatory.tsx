import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Ink } from "../../components/Ink";
import type { Controls } from "./studio";
import type { Lens } from "./lens";
import { conditions, type Visit } from "../tavern/visit";
import { W, H } from "./space";

type Props = {
  visit?: Visit;
  controls: Controls | null;
  now: Date;
  quiet: boolean;
  onWatch: (on: boolean) => void;
};

export function Observatory({ visit, controls, now, quiet, onWatch }: Props) {
  const [hint, show] = useState(false);
  const [lens, setLens] = useState<Lens>("hall");
  const [rain, setRain] = useState(false);
  const [still, reduce] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const exit = useRef<HTMLButtonElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const [view, setView] = useState({ season: -1, zoom: 100 });

  const down = !!visit?.down;
  useLayoutEffect(() => {
    if (visit) { visit.now = now; visit.rain = rain; visit.still = still; }
  }, [visit, now, rain, still]);
  useLayoutEffect(() => { if (!down) controls?.climate(rain, still); }, [down, rain, still, controls]);
  useEffect(() => {
    if (!controls || quiet || down) return;
    const stage = entry.current!.parentElement!;
    const sync = () => {
      if (document.hidden || !stage.clientWidth || !stage.clientHeight) return;
      const { season: { active: season }, scale } = controls.read();
      const zoom = Math.round(100 * scale / Math.min(stage.clientWidth / W, stage.clientHeight / H));
      setView(old => old.season === season && old.zoom === zoom ? old : { season, zoom });
    };
    // Wheel events and Pixi resize change the actual scale independently of the preset.
    const frame = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(sync); };
    let raf = requestAnimationFrame(sync);
    const observer = new ResizeObserver(frame);
    observer.observe(stage);
    stage.addEventListener("wheel", frame);
    stage.addEventListener("click", frame);
    const clock = window.setInterval(sync, 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(clock);
      observer.disconnect();
      stage.removeEventListener("wheel", frame);
      stage.removeEventListener("click", frame);
    };
  }, [controls, quiet, down]);

  useLayoutEffect(() => {
    if (!quiet) {
      if (restore.current?.isConnected && document.hasFocus()) restore.current.focus({ preventScroll: true });
      restore.current = null;
      return;
    }
    controls?.watch(true);
    let timer = 0;
    const wake = () => {
      show(true);
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!exit.current?.matches(":focus-visible")) show(false);
      }, 2400);
    };
    function key(e: KeyboardEvent) {
      if (e.isComposing || document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") { e.preventDefault(); onWatch(false); }
      if (e.key === "Tab") {
        e.preventDefault();
        wake();
        requestAnimationFrame(() => exit.current?.focus({ preventScroll: true }));
      }
    }
    wake();
    window.addEventListener("keydown", key);
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      controls?.watch(false);
    };
  }, [quiet, controls, onWatch]);

  function choose(k: Lens) { controls?.view(k); setLens(k); }
  const sky = conditions(now, rain);
  const season = visit ? sky.season : view.season;
  const snow = season === 3;
  const clock = now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  return <>
    <button className="ty-location glass weather" aria-label="显示设置" title="天气与动态设置"
      onClick={() => dialog.current?.showModal()}>
      <strong>{down ? "半潜酒馆" : "听雨轩"}</strong><span className="hair" />
      <span id="weather"><Ink name={rain ? "rain" : snow ? "snow" : visit ? sky.night ? "moon" : "sun" : "leaf"} size={17} />
        {season < 0 ? "准备场景…" : "春夏秋冬"[season] + " · " + (rain ? "庭雨" : snow ? "落雪" : "晴朗")}
        <Ink name="down" size={13} /></span>
      <time id="clock">{clock}</time>
    </button>
    <button ref={entry} aria-label="静静观看" id="watch" className="glass" disabled={!controls}
      onPointerDown={() => { restore.current = document.activeElement instanceof HTMLTextAreaElement ? document.activeElement : null; }}
      onClick={() => { restore.current ??= entry.current; onWatch(true); }}>
      <Ink name="eye" />静静观看
    </button>
    <div className="ty-lens glass camera" role="group" aria-label="观察镜头">
      {(["hall", "station", "detail"] as const).map((k, i) =>
        <button key={k} disabled={!controls} aria-pressed={lens === k} onClick={() => choose(k)}>
          <Ink name={k === "hall" ? "fit" : k === "station" ? "desk" : "search"} size={17} />
          {["全景", "工位", "特写"][i]}
        </button>)}
      <i className="hair" />
      <button className="square" aria-label="缩小" disabled={!controls} onClick={() => controls?.zoom(.8)}><Ink name="minus" /></button>
      <button id="reset" aria-label="复位" title="回到全景" onClick={() => choose("hall")}>{view.zoom}%</button>
      <button className="square" aria-label="放大" disabled={!controls} onClick={() => controls?.zoom(1.25)}><Ink name="plus" /></button>
    </div>
    {quiet && hint && <button className="ty-exit glass" ref={exit} id="resume" onClick={() => onWatch(false)}>退出静静观看 <kbd>Esc</kbd></button>}
    <dialog ref={dialog} aria-label="显示设置">
      <form method="dialog" className="docbar"><h2>显示设置</h2><button aria-label="关闭"><Ink name="cross" /></button></form>
      <div className="content">
        <label>庭院落雨<input type="checkbox" checked={rain} onChange={e => setRain(e.target.checked)} /></label>
        <label>减少动态效果<input type="checkbox" checked={still} onChange={e => reduce(e.target.checked)} /></label>
        <p>听雨轩随电脑日期与时钟切换四季和昼夜。冬季默认落雪，可改为庭雨。不使用定位。</p>
        <p>{down ? "按 Esc 回听雨轩。静观时先按 Esc 退出静观。" : "滚轮缩放，拖动移镜，点击员工切换对话。点百分比回到全景。"}</p>
      </div>
    </dialog>
  </>;
}
