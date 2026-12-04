import { useEffect, useRef, useState } from "react";
import brand from "@agent-hud/ui/assets/synapse-128.png";
import "./launch-intro.css";

const paths = [
  { x: 118, y: 118, d: "M118 118 C171 99 230 173 320 200" },
  { x: 506, y: 97, d: "M506 97 C484 157 397 145 320 200" },
  { x: 537, y: 268, d: "M537 268 C460 305 416 205 320 200" },
  { x: 162, y: 310, d: "M162 310 C216 283 229 218 320 200" },
];

export function LaunchIntro({
  playing,
  onClose,
}: {
  playing: boolean;
  onClose: () => void;
}) {
  const [skipping, setSkipping] = useState(false);
  const [reduced] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const skip = useRef<HTMLButtonElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const dismiss = () => {
    if (!surface.current || surface.current.dataset.skipping === "true") return;
    surface.current.style.setProperty(
      "--launch-skip-from",
      getComputedStyle(surface.current).opacity,
    );
    setSkipping(true);
  };

  useEffect(() => {
    if (!playing) return;
    const previous = document.activeElement;
    skip.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" && event.code !== "Space") return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [playing]);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(onClose, skipping ? 215 : reduced ? 390 : 2010);
    return () => clearTimeout(timer);
  }, [playing, skipping, reduced, onClose]);

  return (
    <div
      ref={surface}
      className="launch-intro"
      data-playing={playing}
      data-skipping={skipping}
      role="dialog"
      aria-modal="true"
      aria-label="思脉星轨 · 四端汇流"
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onClick={() => {
        if (playing) dismiss();
      }}
    >
      <div className="launch-art" aria-hidden="true">
        <svg className="launch-orbits" viewBox="0 0 640 400" fill="none">
          <g className="launch-guides">
            <ellipse
              cx="320"
              cy="200"
              rx="243"
              ry="132"
              transform="rotate(-13 320 200)"
            />
            <ellipse
              cx="320"
              cy="200"
              rx="212"
              ry="103"
              transform="rotate(20 320 200)"
            />
            <ellipse
              cx="320"
              cy="200"
              rx="151"
              ry="81"
              transform="rotate(-26 320 200)"
            />
            <circle cx="320" cy="200" r="65" />
            <path d="M320 43v14m0 286v14M63 200h14m486 0h14M191 75l7 7m244 236 7 7M136 265l8-3m354-119 8-3" />
          </g>
          {paths.map(({ x, y, d }) => (
            <g className="launch-channel" key={d}>
              <path className="launch-arc" d={d} pathLength="1" />
              <circle className="launch-star-halo" cx={x} cy={y} r="9" />
              <circle className="launch-star" cx={x} cy={y} r="3" />
            </g>
          ))}
        </svg>
        <div className="launch-emblem">
          <img src={brand} alt="" width="72" height="72" />
        </div>
        <div className="launch-wordmark">
          <strong>
            Synapse <span>· 思脉</span>
          </strong>
          <p>四端智能体协作与运行中枢</p>
        </div>
      </div>
      <button
        type="button"
        className="launch-skip"
        ref={skip}
        disabled={!playing}
      >
        点击或按 Esc 跳过
      </button>
    </div>
  );
}
