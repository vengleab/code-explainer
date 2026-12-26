const shapes = {
  code: 'm7 6-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  flow: 'M4 4h6v6H4zM14 14h6v6h-6zM7 10v5q0 2 2 2h5M10 7h5q2 0 2 2v5',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  table: 'M3 4h18v16H3zM3 9h18M3 14h18M10 9v11',
  moon: 'M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  split: 'M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM11 3v18',
  stack: 'M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM3 11h18',
  down: 'm6 9 6 6 6-6', play:'M6 4q0-1 1-.5l13 8q1 .5 0 1l-13 8Q6 21 6 20Z',
  pause:'M6 4h4v16H6zM14 4h4v16h-4z',
  prev: 'M5 5v14M19 5 8 12l11 7Z', next:'M19 5v14M5 5l11 7-11 7Z',
  restart:'M3 4v6h6M3 10a9 9 0 1 1 1 7',
  copy:'M9 8h10q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9Q8 8 9 8ZM15 5V4q0-2-2-2H4Q2 2 2 4v9q0 2 2 2h1',
  check:'m5 12 4 4L19 6', terminal:'m4 6 6 6-6 6m9 0h7',
  layers:'m2 7 10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  braces:'M9 3Q5 3 5 7v2q0 3-3 3 3 0 3 3v2q0 4 4 4m6-18q4 0 4 4v2q0 3 3 3-3 0-3 3v2q0 4-4 4',
  expand:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5', close:'M6 6l12 12M6 18 18 6',
  bulb:'M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9ZM10 21h4',
  keys:'M2 5h20v14H2zM5 9h.2m3.3 0h.2m3.3 0h.2m3.3 0h.2m3.3 0h.2M5 12h.2m3.3 0h.2m3.3 0h.2m3.3 0h.2m3.3 0h.2M9 15h6',
  repeat:'M4 10V8q0-3 3-3h13l-3-3m3 3-3 3M20 14v2q0 3-3 3H4l3 3m-3-3 3-3',
}
export default function Icon({name, size=18}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={['play','pause','prev','next'].includes(name) ? 'currentColor' : 'none'} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8"><path d={shapes[name]}/></svg>
}
