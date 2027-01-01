type Shape = string | readonly [number, number, number];

/** The icons the UI draws, by name. */
export const glyphs = {
  partition: ['M2 2h12v12H2zM7 2v12m0-7h7'],
  solver: ['M12 2.5H4l4.5 5.5L4 13.5h8'],
  fault: ['M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z'],
  // A flag planted where a run's deviations are measured from.
  reference: ['M4.5 14.5v-13h8l-2.5 3 2.5 3h-8'],
  delta: ['M8 2.5 13.5 13h-11z'],
  percent: ['M12.5 3.5l-9 9', [5, 5, 1.5], [11, 11, 1.5]],
  // Bars either side of a value: how far it goes either way.
  absolute: ['M3.5 2.5v11M12.5 2.5v11M6 5.5l4 5M10 5.5l-4 5'],
  'line-open': [[3, 10, 1.5], [13, 10, 1.5], 'M4.5 10 11 4M1 10h.5M14.5 10h.5'],
  'line-close': [[3, 10, 1.5], [13, 10, 1.5], 'M4.5 10h7M1 10h.5M14.5 10h.5'],
  check: ['m3 8 3.5 3.5L13 4'],
  timer: [[8, 9, 5.5], 'M6.5 1.5h3M8 1.5v2M12 5l1.5-1.5M8 9V6'],
  missing: [[8, 8, 5.5], 'M5.5 8h5'],
  stop: ['M4 4h8v8H4z'],
  play: ['M5 3l8 5-8 5z'],
  pause: ['M5 3v10M11 3v10'],
  live: ['M3.5 3l7.5 5-7.5 5zM13 3v10'],
  info: [[8, 8, 5.5], 'M8 7.5v3.5M8 5v.01'],
  // A pointer: how the views answer the mouse and keys.
  pointer: ['M4 2.5v10l2.75-2.5 1.75 4 1.75-.75-1.75-4H12.5z'],
  // A mortarboard: the tutorials, and what they teach.
  tutorial: ['M1.5 6.5 8 3.5l6.5 3L8 9.5z', 'M4.5 8.1v2.65c0 .95 1.55 1.75 3.5 1.75s3.5-.8 3.5-1.75V8.1', 'M14.5 6.5v3.25'],
  // Axes and a trace: a signal plotted over time.
  plot: ['M2.5 2.5v11h11', 'M4.75 9.5 7.25 6.5l2 2 4-4.5'],
  network: ['M4.6 9.8 7 5.7M9.4 5.6l2 3.2', [3.5, 11.5, 2], [8, 4, 2], [12.5, 10.5, 2]],
  columns: ['M2.5 2.5h11v11h-11zM6.25 2.5v11M10 2.5v11'],
  filter: ['M2 3h12L9.5 8.5V12l-3 1V8.5z'],
  visible: ['M1.5 8s2.3-4.5 6.5-4.5 6.5 4.5 6.5 4.5-2.3 4.5-6.5 4.5S1.5 8 1.5 8z', [8, 8, 1.75]],
  hidden: ['M2 2l12 12M5.9 3.9A6 6 0 0 1 8 3.5c4.2 0 6.5 4.5 6.5 4.5a13 13 0 0 1-1.8 2.3M10.1 12.1a6 6 0 0 1-2.1.4C3.8 12.5 1.5 8 1.5 8a13 13 0 0 1 1.8-2.3'],
  grip: ['M4 5.5h8M4 8h8M4 10.5h8'],
  // A triangle, a square and a circle: the models a case's elements are, and what the case sets of each.
  parameters: ['M8 2 11 7H5z', 'M2 9.5h4.5v4.5H2z', [11.75, 11.75, 2.25]],
  // A gauge: what each element holds at a time, as its state gives it or a run records it.
  state: ['M4.1 12.4A5.5 5.5 0 1 1 11.9 12.4', 'M8 8.5l2.5-2.5', [8, 8.5, 0.75]],
  warning: ['M8 2 14 13H2zM8 6v3M8 11v.01'],
  search: [[6.75, 6.75, 4.25], 'M9.9 9.9 13.5 13.5'],
  close: ['m4 4 8 8M12 4l-8 8'],
  add: ['M8 3v10M3 8h10'],
  remove: ['M3 8h10'],
  more: [[3, 8, 0.5], [8, 8, 0.5], [13, 8, 0.5]],
  file: ['M3.5 1.75h6l3 3v9.5h-9zM9.5 1.75v3h3'],
  library: ['M2.5 2.5v11M6 2.5v11M9.5 3l2.5-.5 2 10.5-2.5.5z'],
  book: ['M8 3.5Q5 1.5 1.5 2.75v10Q5 11.5 8 13.5q3-2 6.5-.75v-10Q11 1.5 8 3.5v10'],
  chevron: ['m5 6.5 3 3 3-3'],
  up: ['m5 9.5 3-3 3 3'],
  previous: ['m9.5 5-3 3 3 3'],
  next: ['m6.5 5 3 3-3 3'],
  sort: ['M4 2.5v11M1.5 11 4 13.5 6.5 11M9 4h5M9 8h3M9 12h1'],
  bus: ['M3 4h10v8H3z'],
  open: ['M2 7V3.5h4l1.5 2H14M2 7h12l-2 6H2z'],
  upload: ['M2.5 11v2.5h11V11M8 9.5v-7M5 5.5l3-3 3 3'],
  download: ['M2.5 11v2.5h11V11M8 2.5v7M5 6.5l3 3 3-3'],
  // A video frame: the same export glyph in navigation and preferences.
  export: ['M2 3.5h8.5v9H2zM10.5 6 14 4v8l-3.5-2'],
  undo: ['M5.5 4 2.5 7l3 3', 'M2.5 7h7a3.5 3.5 0 0 1 0 7H8'],
  // Corners around a box: fit the view to what it draws.
  fit: ['M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3M6 6h4v4H6z'],
  // The workspace with a panel docked along one side.
  'dock-bottom': ['M2.5 2.5h11v11h-11zM2.5 9.5h11M5.5 11.5h5'],
  'dock-right': ['M2.5 2.5h11v11h-11zM9.5 2.5v11M11.5 5.5v5'],
  settings: ['M6.5 1.5h3l.4 1.8 1.2.7 1.8-.5 1.5 2.6-1.4 1.3v1.2l1.4 1.3-1.5 2.6-1.8-.5-1.2.7-.4 1.8h-3l-.4-1.8-1.2-.7-1.8.5-1.5-2.6L3 8.6V7.4L1.6 6.1l1.5-2.6 1.8.5 1.2-.7z', [8, 8, 2.25]],
  theme: [[8, 8, 5.5], 'M8 2.5v11M8 5h4.6M8 8h5.5M8 11h4.6'],
  // Two links of a chain: a column mapped to what a network mark draws.
  mapping: ['M8 4.5 9.25 3.25a2.5 2.5 0 0 1 3.5 3.5L11.5 8', 'M8 11.5 6.75 12.75a2.5 2.5 0 0 1-3.5-3.5L4.5 8', 'M6 10l4-4'],
  github: ['M10 14.67v-2.67a3.2 3.2 0 0 0-.67-2.33c2 0 4-1.33 4-3.67 .05-.83-.18-1.65-.67-2.33 .19-.77 .19-1.57 0-2.33 0 0-.67 0-2 1-1.76-.33-3.57-.33-5.33 0C4 1.33 3.33 1.33 3.33 1.33c-.2 .77-.2 1.57 0 2.33A3.6 3.6 0 0 0 2.67 6c0 2.33 2 3.67 4 3.67-.26 .33-.45 .7-.57 1.1-.11 .4-.15 .82-.1 1.23v2.67', 'M6 12c-3.01 1.33-3.33-1.33-4.67-1.33'],
  // A ramp over its ticks: how a mapping spans its values.
  scale: ['M2.5 3.5h11v5h-11zM6.17 3.5v5M9.83 3.5v5', 'M2.5 11v2.5M8 11v2.5M13.5 11v2.5'],
  // A painter's palette: what colors the lines.
  palette: ['M8 2a6 6 0 1 0 0 12c1 0 1.5-.7 1.5-1.4 0-.9-.7-1.2-.7-2 0-.7.6-1.1 1.3-1.1h1.6A2.3 2.3 0 0 0 14 7.2C14 4.3 11.3 2 8 2z', [5, 8.25, 0.75], [6.5, 5.25, 0.75], [10, 5.25, 0.75]],
  range: ['M2 3.5v9M14 3.5v9M4.5 8h7', 'm6.5 6-2 2 2 2M9.5 6l2 2-2 2'],
} as const satisfies Record<string, readonly Shape[]>;
export type IconName = keyof typeof glyphs;
