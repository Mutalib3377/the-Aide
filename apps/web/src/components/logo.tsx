import { useId } from "react";

/*
 * The Lunga mark: a bold L with a tick inside its corner, for "handled". White L, mint tick, on forest green.
 * Below 48px the strokes get a little heavier so it still reads (down to a 16px browser tab).
 */
export const MARK = {
  letter: "M33 22 V75 H71",
  tick: "M49 49 L57 57 L72 40",
  top: "#23854f",
  bottom: "#0c4a2d",
  mint: "#9ff0bd",
};

export function markSvg(size: number, id = "lunga") {
  const k = size < 48 ? 1.12 : 1;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><defs><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${MARK.top}"/><stop offset="1" stop-color="${MARK.bottom}"/></linearGradient><linearGradient id="${id}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="100" height="100" rx="23" fill="url(#${id}g)"/><rect width="100" height="100" rx="23" fill="url(#${id}h)"/><path d="${MARK.letter}" fill="none" stroke="#fff" stroke-width="${12.5 * k}" stroke-linecap="round" stroke-linejoin="round"/><path d="${MARK.tick}" fill="none" stroke="${MARK.mint}" stroke-width="${10.5 * k}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export function Logo({ size = 34, className = "" }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  const k = size < 48 ? 1.12 : 1;
  return (
    <span className={`logo ${className}`} style={{ width: size, height: size, borderRadius: size * 0.23 }} aria-hidden>
      <svg width={size} height={size} viewBox="0 0 100 100">
        <defs>
          <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={MARK.top} /><stop offset="1" stopColor={MARK.bottom} /></linearGradient>
          <linearGradient id={`${id}h`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".16" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /></linearGradient>
        </defs>
        <rect width="100" height="100" rx="23" fill={`url(#${id}g)`} />
        <rect width="100" height="100" rx="23" fill={`url(#${id}h)`} />
        <path d={MARK.letter} fill="none" stroke="#fff" strokeWidth={12.5 * k} strokeLinecap="round" strokeLinejoin="round" />
        <path d={MARK.tick} fill="none" stroke={MARK.mint} strokeWidth={10.5 * k} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
