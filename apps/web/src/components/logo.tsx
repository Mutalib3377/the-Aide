import { useId } from "react";

/*
 * The Aide mark: an A whose crossbar is a tick, for "handled". White legs, mint tick, on forest green.
 * Below 48px the strokes get heavier so it still reads (down to a 16px browser tab).
 */
export const MARK = {
  legs: "M27 77 L50 23 L73 77",
  tick: "M35.4 57.5 L45 66 L61.8 50.6",
  top: "#23854f",
  bottom: "#0c4a2d",
  mint: "#9ff0bd",
};

export function markSvg(size: number, id = "aide") {
  const k = size < 48 ? 1.3 : 1;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><defs><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${MARK.top}"/><stop offset="1" stop-color="${MARK.bottom}"/></linearGradient><linearGradient id="${id}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="100" height="100" rx="23" fill="url(#${id}g)"/><rect width="100" height="100" rx="23" fill="url(#${id}h)"/><path d="${MARK.legs}" fill="none" stroke="#fff" stroke-width="${9.5 * k}" stroke-linecap="round" stroke-linejoin="round"/><path d="${MARK.tick}" fill="none" stroke="${MARK.mint}" stroke-width="${9 * k}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export function Logo({ size = 34, className = "" }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  const k = size < 48 ? 1.3 : 1;
  return (
    <span className={`logo ${className}`} style={{ width: size, height: size, borderRadius: size * 0.23 }} aria-hidden>
      <svg width={size} height={size} viewBox="0 0 100 100">
        <defs>
          <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={MARK.top} /><stop offset="1" stopColor={MARK.bottom} /></linearGradient>
          <linearGradient id={`${id}h`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".16" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /></linearGradient>
        </defs>
        <rect width="100" height="100" rx="23" fill={`url(#${id}g)`} />
        <rect width="100" height="100" rx="23" fill={`url(#${id}h)`} />
        <path d={MARK.legs} fill="none" stroke="#fff" strokeWidth={9.5 * k} strokeLinecap="round" strokeLinejoin="round" />
        <path d={MARK.tick} fill="none" stroke={MARK.mint} strokeWidth={9 * k} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
