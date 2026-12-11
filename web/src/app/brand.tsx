"use client";

import {createContext, useContext} from "react";

/** Product name and the business using it. The business name and colours are edited in the admin panel. */
export const PRODUCT = "Kestrel";
export type Brand = {name: string; tagline: string; mark: string; color: string; accent: string};
export const defaultBrand: Brand = {name: "", tagline: "", mark: "", color: "#b8336a", accent: "#7a4fd0"};
export const BrandContext = createContext<Brand>(defaultBrand);
export const useBrand = () => useContext(BrandContext);

export function businessName(b: Brand) {
  return b.name.trim() || "Kestrel";
}

function channels(hex: string) {
  const h = hex.replace("#", "");
  if (h.length !== 6) return null;
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
}
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t)).map(v => v.toString(16).padStart(2, "0")).join("");
const white = [255, 255, 255], black = [0, 0, 0];

/** Theme variables derived from the chosen primary colour. */
export function themeStyle(b: Brand): React.CSSProperties {
  const c = channels(b.color) || channels(defaultBrand.color)!;
  return {
    "--berry": `#${mix(c, c, 0)}`, "--berry-ink": `#${mix(c, black, 0.22)}`, "--berry-light": `#${mix(c, white, 0.18)}`,
    "--berry-wash": `#${mix(c, white, 0.9)}`, "--berry-line": `#${mix(c, white, 0.78)}`, "--berry-focus": `#${mix(c, white, 0.4)}`,
    "--accent": b.accent || defaultBrand.accent,
  } as React.CSSProperties;
}
