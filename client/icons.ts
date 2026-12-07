import type { ScarfColor } from '../shared/types.ts';

export const ICON_YULE_FIR = `
<svg width="20" height="20" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
  <rect x="7" y="1" width="2" height="2" fill="#C8293B"/>
  <rect x="6" y="3" width="4" height="2" fill="#124B34"/>
  <rect x="4" y="5" width="8" height="2" fill="#124B34"/>
  <rect x="5" y="7" width="6" height="1" fill="#195E42"/>
  <rect x="3" y="8" width="10" height="2" fill="#124B34"/>
  <rect x="2" y="10" width="12" height="2" fill="#195E42"/>
  <rect x="6" y="12" width="4" height="3" fill="#5A4634"/>
  <rect x="4" y="6" width="1" height="1" fill="#E5B23A"/>
  <rect x="10" y="9" width="1" height="1" fill="#C8293B"/>
  <rect x="6" y="10" width="1" height="1" fill="#FAF9F5"/>
</svg>`;

export const ICON_SNOWFLAKE = `
<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
  <path d="M8 2v12M2.8 5l10.4 6M13.2 5L2.8 11M6.4 3.4L8 4.8l1.6-1.4M6.4 12.6L8 11.2l1.6 1.4"/>
</svg>`;

export const ICON_COPY = `
<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
  <rect x="5.5" y="5.5" width="7.5" height="8" rx="1"/>
  <path d="M3 10.5V3.5a1 1 0 0 1 1-1h6"/>
</svg>`;

export const ICON_SCISSORS = `
<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
  <circle cx="4.3" cy="5.2" r="1.8"/>
  <circle cx="4.3" cy="10.8" r="1.8"/>
  <path d="M5.8 6.3L13.5 11.2M5.8 9.7L13.5 4.8"/>
</svg>`;

export const ICON_REFRESH = `
<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
  <path d="M13 6.2A5.2 5.2 0 0 0 3.7 4.9M3 9.8a5.2 5.2 0 0 0 9.3 1.3"/>
  <path d="M13 3.2v3h-3M3 12.8v-3h3"/>
</svg>`;

const SCARF_HEX: Record<ScarfColor, string> = {
  holly: '#C8293B',
  spruce: '#124B34',
  ochre: '#C98F24',
  frost: '#4E7E94',
};

const COAT_PALETTE = ['#2A3B34', '#4B5650', '#634838', '#334857', '#534048'];
const SKIN_PALETTE = ['#F0D5BC', '#E4BE9C', '#D1A07C', '#B5805B'];

export function renderVillagerSpriteSvg(
  avatarSeed: number,
  scarfColor: ScarfColor,
  sizePx = 28,
): string {
  const coat = COAT_PALETTE[Math.abs(avatarSeed) % COAT_PALETTE.length];
  const skin = SKIN_PALETTE[Math.abs(avatarSeed >> 2) % SKIN_PALETTE.length];
  const scarf = SCARF_HEX[scarfColor] ?? SCARF_HEX.holly;
  const pom = scarfColor === 'holly' ? '#FAF9F5' : '#E5B23A';

  return `
  <svg width="${sizePx}" height="${sizePx}" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
    <rect x="5" y="1" width="2" height="1" fill="${pom}"/>
    <rect x="4" y="2" width="4" height="2" fill="${scarf}"/>
    <rect x="4" y="4" width="4" height="2" fill="${skin}"/>
    <rect x="4" y="4" width="1" height="1" fill="#18221D"/>
    <rect x="7" y="4" width="1" height="1" fill="#18221D"/>
    <rect x="3" y="6" width="6" height="1" fill="${scarf}"/>
    <rect x="7" y="7" width="1" height="2" fill="${scarf}"/>
    <rect x="3" y="7" width="6" height="3" fill="${coat}"/>
    <rect x="4" y="10" width="1" height="2" fill="#18221D"/>
    <rect x="7" y="10" width="1" height="2" fill="#18221D"/>
  </svg>`;
}
