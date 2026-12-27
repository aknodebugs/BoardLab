// Symbole der Layout-Leisten im Stil von icons.tsx: 24er Raster, 1,7 px Strich, Farbe vom Text
import type { ReactNode } from 'react'

const G: Record<string, ReactNode> = {
  select: <path d="M6 4l12 7-5.2 1.6L10 18z" />,
  route: <><circle cx="5" cy="18" r="2" /><circle cx="19" cy="6" r="2" /><path d="M7 18h4l4-4V8.5L17 6" /></>,
  via: <><circle cx="12" cy="12" r="7.5" /><circle cx="12" cy="12" r="3" /></>,
  pour: <><path d="M4 7l7-3 9 4-1 9-8 3-7-4z" /><path d="M8 15l7-7M12 17l5-5" /></>,
  outline: <><path d="M6 6h12v12H6z" /><path d="M4.5 4.5h3v3h-3zM16.5 4.5h3v3h-3zM16.5 16.500h3v3h-3zM4.5 16.500h3v3h-3z" /></>,
  sketch: <><path d="M4 20l1-4L16 5l3 3L8 19z" /><path d="M14 7l3 3" /></>,
  text: <path d="M5 7V5h14v2M12 5v14M9 19h6" />,
  part: <><rect x="7" y="5" width="10" height="14" rx="1.5" /><path d="M4 8h3M4 12h3M4 16h3M17 8h3M17 12h3M17 16h3" /></>,
  del: <path d="M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5" />,
  undo: <path d="M9 6L4.5 10.5 9 15M5 10.500h9a5 5 0 0 1 0 10h-3" />,
  redo: <path d="M15 6l4.5 4.500L15 15M19 10.500h-9a5 5 0 0 0 0 10h3" />,
  fit: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  zin: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.500M8 11h6M11 8v6" /></>,
  zout: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.500M8 11h6" /></>,
  turn: <><path d="M19 12a7 7 0 1 1-2.5-5.4" /><path d="M20 3.500V8h-4.5" /></>,
  flip: <><path d="M12 3v18" strokeDasharray="2.5 2.5" /><path d="M9 7l-5 10h5zM15 7l5 10h-5z" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  eyeoff: <><path d="M4 4l16 16M9.5 6A9.5 9.5 0 0 1 12 5.500c6 0 9.5 6.5 9.5 6.500a16 16 0 0 1-3 3.700M6.3 7.600A15.5 15.5 0 0 0 2.5 12S6 18.5 12 18.500a9.6 9.6 0 0 0 4-.9" /></>,
  layers: <><path d="M12 4l9 4.5-9 4.5-9-4.500z" /><path d="M3.5 12.500L12 17l8.5-4.500M3.5 16.500L12 21l8.5-4.5" /></>,
  split: <><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M12 5v14" /></>,
  props: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  nets: <><circle cx="5" cy="6" r="2" /><circle cx="19" cy="6" r="2" /><circle cx="12" cy="18" r="2" /><path d="M7 6h10M6 8l5 8M18 8l-5 8" /></>,
  fold: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M16 9.500L13.5 12l2.5 2.5" /></>,
  open: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M13.5 9.500L16 12l-2.5 2.5" /></>
}
export type GlyphName = keyof typeof G
export const Glyph = ({ name }: { name: GlyphName }) => <svg className="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{G[name]}</svg>
