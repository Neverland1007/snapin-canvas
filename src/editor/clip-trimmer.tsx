/**
 * @author: @dorianbaffier
 * @description: Clip Trimmer
 * @version: 1.0.0
 * @date: 2026-10-16
 * @license: MIT
 * @website: https://kokonutui.com
 * @github: https://github.com/kokonut-labs/kokonutui
 */

import React, {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
} from "react";
import { createRoot } from "react-dom/client";

const FRAMES = 10;
const SNAP_PX = 5;
type Part = "start" | "end" | "range" | "seek";
type ClipRange = { start: number; end: number };
const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

const formatClock = (s: number) => {
  const tenths = Math.round(s * 10);
  const whole = Math.floor(tenths / 10);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}.${tenths % 10}`;
};

function Filmstrip({ src, duration }: { src: string; duration: number }) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!duration) return;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const cells = Array.from(strip.current!.querySelectorAll("canvas"));
    let index = 0;
    const sample = () => {
      video.currentTime = (duration * (index + 0.5)) / cells.length;
    };
    video.onloadedmetadata = sample;
    video.onseeked = () => {
      const cell = cells[index],
        ctx = cell.getContext("2d");
      if (!ctx || !video.videoWidth || !video.videoHeight) return;
      const scale = Math.max(
        cell.width / video.videoWidth,
        cell.height / video.videoHeight,
      );
      const w = video.videoWidth * scale,
        h = video.videoHeight * scale;
      ctx.drawImage(video, (cell.width - w) / 2, (cell.height - h) / 2, w, h);
      if (++index < cells.length) sample();
      else {
        video.onloadedmetadata = null;
        video.onseeked = null;
        video.removeAttribute("src");
        video.load();
      }
    };
    video.src = src;
    return () => {
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.removeAttribute("src");
      video.load();
    };
  }, [src, duration]);
  return (
    <div className="clip-frames" aria-hidden ref={strip}>
      {Array.from({ length: FRAMES }, (_, i) => (
        <canvas key={i} width={128} height={100} />
      ))}
    </div>
  );
}

type ClipOptions = {
  file: { url: string };
  saveClip: (start: number, end: number) => Promise<void>;
  dialog: HTMLDialogElement;
};
function ClipTrimmer({ file, saveClip, dialog }: ClipOptions) {
  const video = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [range, setRange] = useState<ClipRange>({ start: 0, end: 0 });
  const [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState(""),
    [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const minLength = Math.min(0.05, duration);
  const [active, setActive] = useState<Part | null>(null);
  const [snapped, setSnapped] = useState<number | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef(range);
  const timeRef = useRef(time);
  const drag = useRef<{
    part: Part;
    x: number;
    from: ClipRange;
    moved: boolean;
  } | null>(null);

  rangeRef.current = range;

  const seek = (t: number) => {
    const next = clamp(t, rangeRef.current.start, rangeRef.current.end);
    timeRef.current = next;
    setTime(next);
    video.current!.currentTime = next;
  };
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const player = video.current!;
      const { start, end } = rangeRef.current;
      if (
        !player.seeking &&
        (player.currentTime >= end || player.currentTime < start)
      )
        player.currentTime = start;
      timeRef.current = player.currentTime;
      setTime(player.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  const pxPerSecond = () =>
    (stripRef.current?.getBoundingClientRect().width ?? 1) / duration;

  const secondsAt = (clientX: number) => {
    const rect = stripRef.current?.getBoundingClientRect();
    if (!rect) {
      return 0;
    }
    return clamp(((clientX - rect.left) / rect.width) * duration, 0, duration);
  };

  // A handle near a whole second pulls onto it, like a magnet.
  const snap = (t: number) => {
    const whole = Math.round(t);
    if (Math.abs(whole - t) * pxPerSecond() < SNAP_PX) {
      setSnapped(whole);
      return whole;
    }
    setSnapped(null);
    return t;
  };

  const moveHandle = (part: "start" | "end", t: number) => {
    const { start, end } = rangeRef.current;
    const next =
      part === "start"
        ? { start: clamp(snap(t), 0, end - minLength), end }
        : { start, end: clamp(snap(t), start + minLength, duration) };
    rangeRef.current = next;
    setRange(next);
    // The preview shows the frame you're cutting at.
    const at = part === "start" ? next.start : next.end;
    seek(at);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (
      !duration ||
      saving ||
      failed ||
      !event.isPrimary ||
      event.button !== 0 ||
      drag.current
    ) {
      return;
    }
    const target = event.target as HTMLElement;
    const part = (target.closest("[data-part]")?.getAttribute("data-part") ??
      "seek") as Part;
    setStatus("");
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { part, x: event.clientX, from: range, moved: false };
    setActive(part);
    if (part === "start" || part === "end") {
      video.current!.pause();
    } else if (part === "seek") {
      seek(secondsAt(event.clientX));
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !event.isPrimary) {
      return;
    }
    const dx = event.clientX - d.x;
    if (Math.abs(dx) > 3) {
      d.moved = true;
    }
    if (d.part === "start" || d.part === "end") {
      moveHandle(d.part, d.from[d.part] + dx / pxPerSecond());
    } else if (d.part === "range" && d.moved) {
      const length = d.from.end - d.from.start;
      const start = clamp(
        d.from.start + dx / pxPerSecond(),
        0,
        duration - length,
      );
      const next = { start, end: start + length };
      rangeRef.current = next;
      setRange(next);
      seek(timeRef.current);
    } else if (d.part === "seek") {
      seek(secondsAt(event.clientX));
    }
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !event.isPrimary) {
      return;
    }
    // A tap inside the kept range moves the playhead.
    if (d.part === "range" && !d.moved) {
      seek(secondsAt(event.clientX));
    }
    if (d.part === "start" || d.part === "end") {
      seek(rangeRef.current.start);
    }
    drag.current = null;
    setActive(null);
    setSnapped(null);
  };

  const handleKeyDown =
    (part: "start" | "end") => (event: KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? 1 : 0.1;
      const moves: Record<string, number> = {
        ArrowLeft: -step,
        ArrowDown: -step,
        ArrowRight: step,
        ArrowUp: step,
        Home: -duration,
        End: duration,
      };
      const move = moves[event.key];
      if (move === undefined) {
        return;
      }
      if (saving || failed || !duration) return;
      event.preventDefault();
      video.current!.pause();
      const { start, end } = rangeRef.current;
      const from = part === "start" ? start : end;
      const t = Math.round((from + move) * 10) / 10;
      const next =
        part === "start"
          ? { start: clamp(t, 0, end - minLength), end }
          : { start, end: clamp(t, start + minLength, duration) };
      rangeRef.current = next;
      setRange(next);
      seek(part === "start" ? next.start : next.end);
    };

  const play = () =>
    video.current!.play().catch(() => setStatus("无法播放此视频"));
  const togglePlay = () => {
    if (playing) {
      video.current!.pause();
      return;
    }
    if (time >= range.end - 0.015 || time < range.start) seek(range.start);
    void play();
  };
  const pct = (n: number) => (duration ? (100 * n) / duration : 0);
  const usable = duration > 0 && !failed && !saving;
  const tickStep = Math.max(
    1,
    10 ** Math.floor(Math.log10(Math.max(1, duration / 12))),
  );
  const step =
    duration / tickStep > 40
      ? 5 * tickStep
      : duration / tickStep > 20
        ? 2 * tickStep
        : tickStep;
  const ticks = Array.from(
    { length: Math.floor(duration / step) + 1 },
    (_, i) => i * step,
  );
  const save = async () => {
    if (!usable) return;
    video.current!.pause();
    setSaving(true);
    setStatus("正在导出 MP4…");
    const close = dialog.querySelector<HTMLButtonElement>("header button")!;
    close.disabled = true;
    try {
      await saveClip(range.start, range.end);
      dialog.close();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "保存失败，请重试");
    } finally {
      close.disabled = false;
      setSaving(false);
    }
  };
  useEffect(() => {
    const cancel = (e: Event) => {
      if (saving) e.preventDefault();
    };
    dialog.addEventListener("cancel", cancel);
    return () => dialog.removeEventListener("cancel", cancel);
  }, [dialog, saving]);
  return (
    <>
      <div className="clip-screen">
        <video
          ref={video}
          playsInline
          preload="auto"
          src={file.url}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) {
              setDuration(d);
              setRange({ start: 0, end: d });
            } else {
              setFailed(true);
              setStatus("无法读取视频时长");
            }
          }}
          onError={() => {
            setFailed(true);
            setStatus("无法读取视频");
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            if (duration && !saving) {
              seek(rangeRef.current.start);
              void play();
            }
          }}
        />
        <span className="clip-clock">{formatClock(time)}</span>
        <button
          className="clip-play"
          type="button"
          disabled={!usable}
          onClick={togglePlay}
          aria-label={playing ? "暂停" : "循环预览选区"}
          title={playing ? "暂停" : "循环预览选区"}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              d={playing ? "M5 3h4v14H5z M12 3h4v14h-4z" : "M5 3 17 10 5 17Z"}
            />
          </svg>
        </button>
      </div>
      <div className="clip-timeline">
        <div
          className="clip-strip"
          ref={stripRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
        >
          <Filmstrip src={file.url} duration={duration} />
          <i
            className="clip-dim left"
            style={{ width: pct(range.start) + "%" }}
          />
          <i
            className="clip-dim right"
            style={{ width: 100 - pct(range.end) + "%" }}
          />
          <div
            data-part="range"
            className="clip-selection"
            style={{
              left: pct(range.start) + "%",
              width: pct(range.end - range.start) + "%",
            }}
          >
            {(["start", "end"] as const).map((part) => (
              <div
                key={part}
                className="clip-grip"
                data-part={part}
                role="slider"
                tabIndex={usable ? 0 : -1}
                aria-disabled={!usable}
                aria-label={part === "start" ? "截取起点" : "截取终点"}
                aria-valuemin={part === "start" ? 0 : range.start + minLength}
                aria-valuemax={
                  part === "end" ? duration : range.end - minLength
                }
                aria-valuenow={range[part]}
                aria-valuetext={formatClock(range[part])}
                onKeyDown={handleKeyDown(part)}
              >
                <i />
                {active === part && <output>{formatClock(range[part])}</output>}
              </div>
            ))}
          </div>
          {active !== "start" && active !== "end" && (
            <i className="clip-needle" style={{ left: pct(time) + "%" }} />
          )}
        </div>
        <div className="clip-ruler" aria-hidden>
          {ticks.map((t, i) => (
            <span
              key={t}
              className={
                (i % 5 === 0 ? "major " : "") + (snapped === t ? "snap" : "")
              }
              style={{ left: pct(t) + "%" }}
            >
              {i % 5 === 0 && (t < 60 ? t + "s" : formatClock(t).slice(0, -2))}
            </span>
          ))}
        </div>
      </div>
      <div className="clip-footer">
        <div className="clip-summary">
          <strong>
            {duration
              ? (range.end - range.start).toFixed(1) + " 秒"
              : "读取中…"}
          </strong>
          {duration > 0 && " / " + duration.toFixed(1) + " 秒"}
        </div>
        <button
          className="clip-reset"
          disabled={!usable || (range.start === 0 && range.end === duration)}
          onClick={() => {
            video.current!.pause();
            setRange({ start: 0, end: duration });
          }}
        >
          重置
        </button>
        <button className="clip-save" disabled={!usable} onClick={save}>
          保存片段
        </button>
      </div>
      {status && (
        <div className="clip-status" role="status">
          {status}
        </div>
      )}
    </>
  );
}
export function mountClipTrimmer(host: HTMLElement, options: ClipOptions) {
  const root = createRoot(host);
  root.render(<ClipTrimmer {...options} />);
  return () => root.unmount();
}
