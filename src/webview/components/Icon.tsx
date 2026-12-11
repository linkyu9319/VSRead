const paths = {
  book: 'M4 4h6a3 3 0 0 1 3 3v14a4 4 0 0 0-4-3H4V4Zm16 0h-4a3 3 0 0 0-3 3m0 14a4 4 0 0 1 4-3h3V4Z',
  plus: 'M12 5v14M5 12h14',
  left: 'm14 6-6 6 6 6', right: 'm10 6 6 6-6 6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  settings: 'M4 7h16M4 17h16M8 4v6m8 4v6',
  close: 'm6 6 12 12M18 6 6 18',
  shelf: 'M4 4v16h16M8 4v12m5-12v12m3-11 4 10',
  search: 'M15 15 21 21M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5',
  check: 'm5 12 4 4L19 6',
  globe: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0ZM3 12h18M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18Z',
  update: 'M20 7v5h-5M4 17v-5h5M5 8a7.5 7.5 0 0 1 12-3l3 7M4 12l3 7a7.5 7.5 0 0 0 12-3',
  focus: 'M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5',
  pin: 'M12 17v5M8 4h8l-1.5 5 2.5 3v2H7v-2l2.5-3L8 4Z',
  swap: 'M7 7h11m0 0-3-3m3 3-3 3M17 17H6m0 0 3 3m-3-3 3-3',
  download: 'M12 4v12m0 0-4-4m4 4 4-4M4 19h16',
  filter: 'M4 6h16M7 12h10M10 18h4',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  file: 'M6 3h8l4 4v14H6Zm8 0v5h4M9 13h6m-6 4h6',
  lineHeight: 'M6 4v16M3 7l3-3 3 3m-6 10 3 3 3-3m3-11h9m-9 6h9m-9 6h9',
  paragraphGap: 'M4 5h16M4 8h11M4 16h16M4 19h11m3-8h3m-3 2h3',
  margin: 'M8 4H4v16h4m8-16h4v16h-4M7 12h10m-8-2-2 2 2 2m6-4 2 2-2 2',
  pages: 'M3 4h7v16H3zm11 0h7v16h-7zM5 8h3m-3 4h3m8-4h3m-3 4h3',
  contrast: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0v18m3-14h2m-2 5h3m-3 5h2',
};
export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
