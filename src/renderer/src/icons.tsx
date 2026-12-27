// Einheitliche Symbole: 24er Raster, 1,7 px Strich, runde Enden. Farbe folgt dem Text (currentColor).
import type { ReactNode } from 'react'

const P: Record<string, ReactNode> = {
  open: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  save: <><path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M7 3v5h8V3M7 21v-7h10v7" /></>,
  saveas: <><path d="M5 3h11l3 3v6M5 3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7" /><path d="M7 3v5h8V3M18 15v6M15 18h6" /></>,
  shelf: <><path d="M4 9h16v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /><path d="M3 4h18v5H3zM10 13h4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  demo: <><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" /></>,
  library: <><path d="M5 4h4v16H5zM11 4h4v16h-4z" /><path d="M17.5 5.5l3.2 1-4 13.2-3.2-1z" /></>,
  calc: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 12h2M12 12h2M16 12h0M8 16h2M12 16h2M16 16h0" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8M12 17h0" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M5.3 18.7l1.5-1.5M17.2 6.8l1.5-1.5" /></>,
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />,
  auto: <><circle cx="12" cy="12" r="9" /><path d="M12 3v18a9 9 0 0 0 0-18z" className="solid" /></>,
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h0" /></>,
  warn: <><path d="M12 3.5l9.5 16.5h-19z" /><path d="M12 10v4.5M12 17.3h0" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  assistant: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />,
  chevL: <path d="M15 6l-6 6 6 6" />,
  chevR: <path d="M9 6l6 6-6 6" />
}
export type IconName = keyof typeof P

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return <svg className={className ? 'ico ' + className : 'ico'} viewBox="0 0 24 24" aria-hidden="true" focusable="false">{P[name]}</svg>
}
