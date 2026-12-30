import type { ReactNode } from 'react';

// 24 px line icons, 1.8 px strokes, drawn for this app.
const PATHS = {
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  back: <path d="M15 5l-7 7 7 7" />,
  next: <path d="M9 5l7 7-7 7" />,
  down: <path d="M5 9l7 7 7-7" />,
  check: <path d="M5 12.5 10 17.5 19.5 7" />,
  pin: <><path d="M12 21.5C7 16 5 13 5 9.8a7 7 0 0 1 14 0C19 13 17 16 12 21.5Z" /><circle cx="12" cy="9.8" r="2.4" /></>,
  clock: <><circle cx="12" cy="12" r="8.6" /><path d="M12 7.4V12l3.2 2" /></>,
  walk: <><circle cx="13" cy="4.4" r="1.7" /><path d="M12.4 8.4 10 14l3.4 2.6.8 4.6M10 14l-3.2 6.6M12.4 8.4l-3.6 1.4-1.2 3.6M12.4 8.4l2 3.4 3.4 1" /></>,
  people: <><circle cx="9" cy="8.4" r="3.2" /><path d="M3 19.4c.4-3.8 2.7-5.8 6-5.8s5.6 2 6 5.8" /><path d="M15.4 5.6a3.1 3.1 0 0 1 0 5.7M17.4 14c2.1.7 3.4 2.5 3.7 5.4" /></>,
  user: <><circle cx="12" cy="8.2" r="3.7" /><path d="M4.6 20c.6-4.2 3.3-6.4 7.4-6.4s6.8 2.2 7.4 6.4" /></>,
  wallet: <><rect x="3.4" y="6.4" width="17.2" height="13" rx="2.6" /><path d="M3.8 10h16.4M15.6 14.8h1.8" /></>,
  chair: <path d="M7 3.6v9.2h10V3.6M7 12.8 5.6 20.6M17 12.8l1.4 7.8M7 8h10" />,
  search: <><circle cx="10.8" cy="10.8" r="6.4" /><path d="m15.6 15.6 4.8 4.8" /></>,
  sliders: <path d="M4 7.4h9M17 7.4h3M4 16.6h3M11 16.6h9M15 5.2v4.4M9 14.4v4.4" />,
  list: <path d="M8.4 6.4H20M8.4 12H20M8.4 17.6H20M4.2 6.4h.1M4.2 12h.1M4.2 17.6h.1" />,
  bookmark: <path d="M6.6 3.8h10.8v16.4L12 16.1l-5.4 4.1V3.8Z" />,
  map: <path d="M9 4.6 3.6 6.8v12.6L9 17.2l6 2.2 5.4-2.2V4.6L15 6.8 9 4.6ZM9 4.6v12.6M15 6.8v12.6" />,
  table: <><circle cx="12" cy="12" r="5" /><path d="M9.4 3.4h5.2M9.4 20.6h5.2M3.4 9.4v5.2M20.6 9.4v5.2" /></>,
  ticket: <path d="M4 7.4h16v3a1.9 1.9 0 0 0 0 3.6v2.6H4V14a1.9 1.9 0 0 0 0-3.6v-3ZM14 7.4v9.2" />,
  star: <path d="m12 3.8 2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16.7l-5.1 2.8L8 13.8l-4.3-4 5.8-.7L12 3.8Z" />,
  heart: <path d="M12 20.2C5.6 15.8 3.4 12.6 3.4 9.2a4.5 4.5 0 0 1 8.6-2 4.5 4.5 0 0 1 8.6 2c0 3.4-2.2 6.6-8.6 11Z" />,
  sound: <path d="M4 9.6v4.8h3.4l4.4 3.8V5.8L7.4 9.6H4ZM15.4 9a4.2 4.2 0 0 1 0 6M18 6.4a8 8 0 0 1 0 11.2" />,
  quiet: <path d="M4 9.6v4.8h3.4l4.4 3.8V5.8L7.4 9.6H4ZM16 9.6l4.8 4.8M20.8 9.6 16 14.4" />,
  window: <><rect x="4.4" y="3.8" width="15.2" height="16.4" rx="1.4" /><path d="M12 3.8v16.4M4.4 12h15.2" /></>,
  steps: <><circle cx="10.4" cy="4.4" r="1.7" /><path d="M10.4 8v5.4h4.8l2.6 5.2M10.4 10.4h4.2M8 11.4a5 5 0 1 0 6.4 6.8" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6" /></>,
  rotate: <path d="M19.4 12a7.4 7.4 0 1 1-2.2-5.3L19.6 9M19.6 4.4V9H15" />,
  trash: <path d="M4.6 6.8h14.8M9.4 6.8V4.4h5.2v2.4M6.4 6.8l.9 12.8h9.4l.9-12.8M10.2 10.4v5.8M13.8 10.4v5.8" />,
  copy: <><rect x="8.6" y="8.6" width="11.4" height="11.4" rx="2" /><path d="M15.4 5.6V4H4v11.4h1.6" /></>,
  undo: <path d="M8.4 5.4 4 9.8l4.4 4.4M4.4 9.8h9.4a5 5 0 0 1 0 10H9" />,
  redo: <path d="m15.6 5.4 4.4 4.4-4.4 4.4M19.6 9.8h-9.4a5 5 0 0 0 0 10H15" />,
  card: <><rect x="3" y="5.6" width="18" height="12.8" rx="2.4" /><path d="M3 10h18M6.6 14.8h4" /></>,
  bell: <path d="M6.2 16.6V11a5.8 5.8 0 0 1 11.6 0v5.6l1.6 1.8H4.6l1.6-1.8ZM10 21h4" />,
  leaf: <path d="M5 19C4 9.6 9.6 4.6 19.6 4.6 20 14.6 14.6 20 7.6 17.6M5 19c2.4-4.4 5-7 9-9" />,
  plate: <><circle cx="12" cy="12" r="8.6" /><circle cx="12" cy="12" r="4.8" /></>,
  glass: <path d="M6 4.2h12l-1 6.6a5 5 0 0 1-10 0L6 4.2ZM12 15.8v4.6M8.4 20.4h7.2M6.6 8.6h10.8" />,
  gift: <path d="M4 10.4h16v9.8H4v-9.8ZM3.2 6.8h17.6v3.6H3.2V6.8ZM12 6.8v13.4M12 6.8C9 6.8 7.2 5.8 7.6 4.2S11 3.4 12 6.8ZM12 6.8c3 0 4.8-1 4.4-2.6S13 3.4 12 6.8Z" />,
  chart: <path d="M4.4 19.6h15.2M7 16.4v-5M12 16.4V6.2M17 16.4v-7.6" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 3.4v2.4M12 18.2v2.4M3.4 12h2.4M18.2 12h2.4M5.9 5.9l1.7 1.7M16.4 16.4l1.7 1.7M5.9 18.1l1.7-1.7M16.4 7.6l1.7-1.7" /></>,
  edit: <path d="M4.6 19.4l.9-4L15.9 5a2.2 2.2 0 0 1 3.1 3.1L8.6 18.5l-4 .9ZM14 6.9 17.1 10" />,
  phone: <path d="M8 3.8 5 4.8c-.6 7.8 6.4 14.8 14.2 14.2l1-3-4.4-2.4-1.8 1.6c-2-1-3.6-2.6-4.6-4.6L11 8.8 8 3.8Z" />,
  lock: <><rect x="5" y="10.6" width="14" height="9.6" rx="2" /><path d="M8 10.6V8a4 4 0 0 1 8 0v2.6" /></>,
  globe: <><circle cx="12" cy="12" r="8.6" /><path d="M3.4 12h17.2M12 3.4c5 5 5 12.2 0 17.2-5-5-5-12.2 0-17.2Z" /></>,
  car: <path d="M4 16.6v-4l1.8-5.2h12.4L20 12.6v4M4 12.6h16M4 16.6h16v2.6h-2.6v-2.6M6.6 16.6v2.6H4v-2.6M7.2 14.6h1.2M15.6 14.6h1.2" />,
  bike: <><circle cx="5.8" cy="15.6" r="3.6" /><circle cx="18.2" cy="15.6" r="3.6" /><path d="M5.8 15.6 9 8.4h6.2l3 7.2M9.8 10.4 13 15.6h-3.4M9 8.4 8.2 6.2H6.4M15.2 8.4l-.8-2.6h2.4" /></>,
  dice: <><rect x="4.2" y="4.2" width="15.6" height="15.6" rx="3.6" /><path d="M8.6 8.6h.1M15.4 8.6h.1M12 12h.1M8.6 15.4h.1M15.4 15.4h.1" strokeWidth="2.6" /></>,
  calendar: <><rect x="4" y="5.6" width="16" height="14" rx="2.4" /><path d="M4 10.2h16M8.4 3.6v3.6M15.6 3.6v3.6" /></>,
  camera: <><path d="M4 8.2h3.4L9 5.8h6l1.6 2.4H20v10.6H4V8.2Z" /><circle cx="12" cy="13.2" r="3.3" /></>,
  link: <path d="M10 14a3.6 3.6 0 0 0 5.2.2l3-3a3.7 3.7 0 0 0-5.2-5.2l-1.2 1.2M14 10a3.6 3.6 0 0 0-5.2-.2l-3 3A3.7 3.7 0 0 0 11 18l1.2-1.2" />,
  share: <path d="M12 14.6V3.4M8.2 7 12 3.2 15.8 7M8.4 10.4H5.6v10.2h12.8V10.4h-2.8" />,
  print: <path d="M7.4 8.4V3.8h9.2v4.6M7.4 16.4H4.4v-8h15.2v8h-3M7.4 13.4h9.2v6.8H7.4v-6.8Z" />,
  eye: <><path d="M2.8 12C5.2 7.6 8.4 5.4 12 5.4s6.8 2.2 9.2 6.6c-2.4 4.4-5.6 6.6-9.2 6.6S5.2 16.4 2.8 12Z" /><circle cx="12" cy="12" r="3" /></>,
  no_signal: <><path d="M3 3l18 18M8.6 16.3a5 5 0 0 1 6.8 0M5.2 12.7a10 10 0 0 1 4.6-2.6M18.8 12.7a10 10 0 0 0-3.2-2.1M2 9a15 15 0 0 1 4.3-2.8M22 9A15 15 0 0 0 10.6 5.1" /><path d="M12 20h.01" /></>,
  compass: <><circle cx="12" cy="12" r="8.6" /><path d="m15.4 8.6-2 4.8-4.8 2 2-4.8 4.8-2Z" /></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, fill }: { name: IconName; size?: number; fill?: boolean }) {
  return (
    <svg className="icon" data-icon={name} width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
