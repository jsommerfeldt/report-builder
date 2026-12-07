import React from 'react';

const paths = {
  edit: 'M4 16.5 15.8 4.7a2 2 0 0 1 2.9 0l.6.6a2 2 0 0 1 0 2.9L7.5 20H4z M14.4 6.1l3.5 3.5',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 14h10l1-14 M10 10v7 M14 10v7',
  more: 'M5 12h.3 M12 12h.3 M19 12h.3',
  back: 'M19 12H5 M11 6l-6 6 6 6',
  undo: 'M9 5 4 10l5 5 M4 10h10a6 6 0 0 1 6 6v3',
  redo: 'm15 5 5 5-5 5 m5-5H10a6 6 0 0 0-6 6v3',
  home: 'M3 10.5 12 3l9 7.5 M5 9v11h5v-6h4v6h5V9',
  search: 'M20 20l-4.4-4.4 M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0',
  folder: 'M3 7a2 2 0 012-2h5l2 2h7a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  plus: 'M12 5v14 M5 12h14', close: 'M6 6l12 12 M18 6L6 18',
  chevron: 'M8 10l4 4 4-4', arrow: 'M9 5l7 7-7 7', check: 'M5 12l4 4L19 6',
  sort: 'M8 9l4-4 4 4 M8 15l4 4 4-4',
  save: 'M6 4h12a1 1 0 011 1v15l-7-4-7 4V5a1 1 0 011-1z',
  sales: 'M4 19h16 M6 15v-4 M12 15V5 M18 15V8',
  measure: 'M18 7V4H5l8 8-8 8h13v-3',
  schema: 'M9 3h6v5H9z M3 16h6v5H3z M15 16h6v5h-6z M12 8v4 M6 16v-4h12v4',
  customer: 'M15.5 8a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0 M4.5 20v-1a7.5 7.5 0 0115 0v1',
  product: 'M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z M3.5 7.5l8.5 4.7 8.5-4.7 M12 12.2V21 M7.7 5.3l8.5 4.5',
  trip: 'M3 6h12v11H3z M15 10h3l3 4v3h-6 M8 19a2 2 0 1 0-4 0 2 2 0 0 0 4 0 M20 19a2 2 0 1 0-4 0 2 2 0 0 0 4 0',
  warehouse: 'M3 21V9l9-6 9 6v12H3z M7 21V11h10v10 M7 15h10 M7 18h10',
  grid: 'M4 5h16v14H4z M4 10h16 M10 5v14',
  columns: 'M3 5h4v14H3z M10 5h4v14h-4z M17 5h4v14h-4z',
  group: 'M4 4h6v6H4z M14 4h6v6h-6z M9 15h6v5H9z M7 10v2h10v-2 M12 12v3',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9.5 9a2.5 2.5 0 1 1 4.3 1.7c-1 1-1.8 1.2-1.8 2.8m0 3h.01',
  settings: 'M10 3h4l.5 2.5 2 1.2 2.4-.8 2 3.4L19 11v2l1.9 1.7-2 3.4-2.4-.8-2 1.2L14 21h-4l-.5-2.5-2-1.2-2.4.8-2-3.4L5 13v-2L3.1 9.3l2-3.4 2.4.8 2-1.2z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  collapse: 'M4 5v14m16-7H8m4-4-4 4 4 4',
  play: 'M7 4.5v15l12-7.5z', layers: 'M3 8l9-5 9 5-9 5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  stop: 'M6 6h12v12H6z',
  device: 'M3 5h18v12H3z M8 21h8 M12 17v4',
  date: 'M4 7h16v13H4z M4 11h16 M8 4v5 M16 4v5',
  document: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
  fields: 'M4 6h16 M4 12h16 M4 18h16 M8 4v4 M15 10v4 M10 16v4',
  filter: 'M3 5h18l-7 8v5l-4 2v-7z',
  code: 'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 4l-4 16',
  grip: 'M9 6h.1 M15 6h.1 M9 12h.1 M15 12h.1 M9 18h.1 M15 18h.1',
  resize: 'M5 19 19 5 M11 19l8-8 M17 19l2-2',
  clock: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0 M12 7v5l3 2',
  lock: 'M6 11h12v9H6z M8 11V8a4 4 0 118 0v3',
  cart: 'M2 4h3l2 10h12l2-7H6 M10 19a1 1 0 1 1-2 0 1 1 0 0 1 2 0z M18 19a1 1 0 1 1-2 0 1 1 0 0 1 2 0z',
  calculator: 'M5 3h14v18H5z M8 7h8 M8 11h2m4 0h2m-8 3h2m4 0h2m-8 3h2m4 0h2',
  users: 'M13 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0 M2.5 20v-1a7 7 0 0 1 14 0v1 M16 4.2a3.5 3.5 0 0 1 0 6.6m3 3.7a6 6 0 0 1 2.5 4.5v1',
  pin: 'M19 9c0 5-7 11-7 11S5 14 5 9a7 7 0 1 1 14 0z M14 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  storefront: 'M4 10v10h16V10 M3 10l2-5h14l2 5 M3 10a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0 M9 20v-5h6v5',
  badge: 'M9 5V3h6v2m-12 0h18v15H3z M10 11.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M5.5 16.5a2.5 2.5 0 0 1 5 0 M14 10h4m-4 4h4',
  receipt: 'M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2z M8 9h8m-8 4h8m-8 4h4',
  clipboard: 'M8 5H5v16h14V5h-3 M8 4h2a2 2 0 0 1 4 0h2v4H8z M8 12h8m-8 4h8',
  tag: 'M3 4h8l10 10-7 7L3 10z M7.5 7.5h.01',
  boxes: 'M8 3h8v8H8z M12 3v3 M3 11h9v10H3zm9 0h9v10h-9z M7.5 11v3m9-3v3',
  building: 'M3 21h18M5 21V7h5m0 14V3h9v18 M13 7h3m-3 4h3m-3 4h3 M5 11h2m-2 4h2',
  route: 'M7 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M21 20a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M9 4h7a4 4 0 0 1 0 8H8a4 4 0 0 0 0 8h7',
  'calendar-range': 'M4 6h16v14H4z M4 10h16 M8 3v5m8-5v5 M8 15h8m-8-1v2m8-2v2',
};
export type IconName = keyof typeof paths;
export function entityIcon(id:string):IconName {
  return Object.prototype.hasOwnProperty.call(paths,id)?id as IconName:'grid';
}
export function Icon({name, size = 18}: {name: IconName; size?: number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={name === 'grip' || name === 'more' ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} /></svg>;
}
