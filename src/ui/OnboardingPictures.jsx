import React from 'react'

// Pictures for two tour cards (mockup approved by Tim 2026-12-01:
// https://claude.ai/artifact/4zjnUAhJLAoYWLXNjS26YP). Inline SVG on the app's
// colour variables, so light and dark both work; the moving parts are the
// .obp-* classes in app.css, which stand still under Reduce motion.

const PEAR = 'var(--pear)'
const DARK = 'var(--pear-dark)'
const SOFT = 'var(--pear-soft)'
const PANEL = 'var(--panel)'
const HEAD = 'var(--head)'
const LINE = 'var(--line)'
const STRONG = 'var(--line-strong)'
const MUTED = 'var(--muted)'
const ERROR = 'var(--error)'

const label = { fill: MUTED, fontSize: 11, fontFamily: 'inherit' }

function Grid ({ x, y, w, h, cols, rows }) {
  const lines = []
  for (let r = 1; r <= rows; r++) lines.push(<line key={'r' + r} x1={x} y1={y + (h * r) / (rows + 1)} x2={x + w} y2={y + (h * r) / (rows + 1)} />)
  for (let c = 1; c < cols; c++) lines.push(<line key={'c' + c} x1={x + (w * c) / cols} y1={y} x2={x + (w * c) / cols} y2={y + h} />)
  return <g style={{ stroke: LINE }} strokeWidth='1'>{lines}</g>
}

// "Changes go device to device": a laptop and a phone edit the same sheet.
export function SyncPicture () {
  return (
    <svg className='obp' viewBox='0 0 400 190' role='img' aria-label='A laptop and a phone edit the same spreadsheet, and each change goes straight from one to the other, with no cloud in between'>
      <rect width='400' height='190' rx='14' style={{ fill: SOFT }} />
      <g opacity='.5'>
        <path d='M176 34 a14 14 0 0 1 26 -6 a11 11 0 0 1 20 8 a10 10 0 0 1 -2 20 h-42 a11 11 0 0 1 -2 -22 z' fill='none' style={{ stroke: MUTED }} strokeWidth='2' />
        <line x1='174' y1='30' x2='226' y2='62' style={{ stroke: ERROR }} strokeWidth='2.5' strokeLinecap='round' />
      </g>
      <rect x='24' y='70' width='128' height='82' rx='6' style={{ fill: PANEL, stroke: DARK }} strokeWidth='2' />
      <rect x='12' y='152' width='152' height='8' rx='3' style={{ fill: DARK }} />
      <rect x='32' y='78' width='112' height='12' style={{ fill: HEAD }} />
      <Grid x={32} y={78} w={112} h={68} cols={3} rows={3} />
      <rect x='62' y='94' width='32' height='12' style={{ fill: PEAR }} opacity='.25' />
      <rect className='obp-b' x='98' y='110' width='44' height='12' style={{ fill: PEAR }} />
      <rect className='obp-a' x='62' y='94' width='32' height='12' style={{ fill: PEAR }} />
      <rect x='296' y='56' width='70' height='116' rx='12' style={{ fill: PANEL, stroke: DARK }} strokeWidth='2' />
      <rect x='304' y='74' width='54' height='12' style={{ fill: HEAD }} />
      <Grid x={304} y={74} w={54} h={78} cols={3} rows={4} />
      <rect className='obp-a' x='326' y='90' width='15' height='12' style={{ fill: PEAR }} />
      <rect className='obp-b' x='343' y='106' width='15' height='12' style={{ fill: PEAR }} />
      <line x1='156' y1='112' x2='292' y2='112' style={{ stroke: STRONG }} strokeWidth='2' strokeDasharray='3 6' />
      <circle className='obp-go' cx='148' cy='112' r='6' style={{ fill: PEAR }} />
      <circle className='obp-back' cx='300' cy='112' r='6' style={{ fill: PEAR }} />
      <text x='88' y='178' textAnchor='middle' style={label}>You</text>
      <text x='331' y='186' textAnchor='middle' style={label}>Someone else</text>
    </svg>
  )
}

// "Seeders keep files moving": you go offline, the seeder passes the change on.
export function SeederPicture () {
  return (
    <svg className='obp' viewBox='0 0 400 190' role='img' aria-label="Your laptop goes to sleep after sending a change; a seeder that stays on keeps a locked copy and passes the change to someone else's phone later">
      <rect width='400' height='190' rx='14' style={{ fill: SOFT }} />
      <rect x='18' y='78' width='96' height='62' rx='5' style={{ fill: HEAD, stroke: MUTED }} strokeWidth='2' />
      <rect x='8' y='140' width='116' height='7' rx='3' style={{ fill: MUTED }} />
      <path d='M72 98 a10 10 0 1 1 -8 -13 a8 8 0 0 0 8 13 z' style={{ fill: MUTED }} />
      <text className='obp-z' x='98' y='74' style={{ fill: MUTED, fontSize: 12, fontWeight: 700, fontFamily: 'inherit' }}>z</text>
      <text x='66' y='170' textAnchor='middle' style={label}>You, offline</text>
      <rect x='160' y='64' width='80' height='80' rx='10' style={{ fill: PANEL, stroke: DARK }} strokeWidth='2' />
      {[86, 104, 122].map((y) => <line key={y} x1='170' y1={y} x2='230' y2={y} style={{ stroke: LINE }} strokeWidth='2' />)}
      <circle className='obp-led' cx='224' cy='76' r='3.5' style={{ fill: PEAR }} />
      <rect x='188' y='94' width='24' height='18' rx='3' style={{ fill: DARK }} />
      <path d='M193 94 v-5 a7 7 0 0 1 14 0 v5' fill='none' style={{ stroke: DARK }} strokeWidth='2.5' />
      <circle cx='200' cy='103' r='2.5' style={{ fill: PANEL }} />
      <text x='200' y='166' textAnchor='middle' style={label}>Seeder, always on</text>
      <rect x='304' y='54' width='62' height='102' rx='11' style={{ fill: PANEL, stroke: DARK }} strokeWidth='2' />
      <rect x='314' y='74' width='42' height='6' rx='3' style={{ fill: PEAR }} opacity='.5' />
      <rect x='314' y='86' width='30' height='6' rx='3' style={{ fill: PEAR }} opacity='.3' />
      <rect x='314' y='98' width='38' height='6' rx='3' style={{ fill: PEAR }} />
      <text x='335' y='176' textAnchor='middle' style={label}>Them, later</text>
      <line x1='118' y1='104' x2='156' y2='104' style={{ stroke: STRONG }} strokeWidth='2' strokeDasharray='3 6' />
      <line x1='244' y1='104' x2='300' y2='104' style={{ stroke: STRONG }} strokeWidth='2' strokeDasharray='3 6' />
      <rect className='obp-in' x='56' y='98' width='14' height='12' rx='2' style={{ fill: PEAR }} />
      <rect className='obp-out' x='196' y='98' width='14' height='12' rx='2' style={{ fill: PEAR }} />
    </svg>
  )
}
