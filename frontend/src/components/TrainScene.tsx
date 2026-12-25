/*
 * A train pulling in to an elevated platform where one person is waiting under the heat lamp.
 * Drawn wide and cropped from the sides, so phones see the platform and desktops the whole street.
 */
const c = {
  ink: '#15181D',
  far: '#8CC0D7',
  near: '#5D9AB6',
  steel: '#EDF2F4',
  shade: '#C3CED4',
  lamp: '#FFC933',
  red: '#C2281A',
}

const CARS = [-118, 118, 354, 590, 826]
const COLUMNS = [40, 200, 360, 520, 680, 840, 1000, 1160, 1320, 1480]
/** Low apartment buildings: x, roof height, width. */
const FLATS: [number, number, number][] = [
  [0, 200, 96], [104, 176, 84], [196, 214, 120], [420, 190, 92], [520, 208, 110], [880, 196, 88],
  [1130, 184, 90], [1226, 206, 120], [1400, 178, 86], [1494, 200, 110],
] // prettier-ignore

function Skyline() {
  return (
    <g fill={c.far}>
      {/* Stepped tower with two masts */}
      <path d="M640 360V120h22V74h20V44h44v30h20v46h22v240Z" />
      <path d="M690 46V6h5v40ZM713 46V14h5v32Z" />
      {/* Tapered tower */}
      <path d="M1048 360V300L1068 70h56l20 230v60Z" />
      <path d="M1079 72V30h5v42ZM1108 72V38h5v34Z" />
      {/* Slanted roof */}
      <path d="M800 360V130l58-38v268Z" />
      {/* Twin round towers */}
      <path d="M934 360V136q17-12 34 0v224ZM980 360V136q17-12 34 0v224Z" />
      <path d="M300 360V126h52v234ZM366 360V158h64v202ZM560 360V146h58v214ZM1190 360V132h60v228ZM1290 360V160h74v200ZM140 360V150h50v210Z" />
    </g>
  )
}

function Car({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <path d="M22 262h44v10H22ZM162 262h44v10h-44Z" fill={c.ink} />
      <path d="M0 184q0-8 8-8h212q8 0 8 8v80H0Z" fill={c.steel} />
      <path d="M0 240h228v7H0Z" fill={c.red} />
      <path d="M0 252h228v12H0Z" fill={c.shade} />
      {[12, 98, 188].map((w) => (
        <path key={w} d={`M${w} 194h28v28H${w}Z`} fill={c.lamp} />
      ))}
      {[50, 138].map((d) => (
        <g key={d}>
          <path d={`M${d} 188h38v72H${d}Z`} fill={c.shade} />
          <path d={`M${d + 4} 194h13v34h-13ZM${d + 21} 194h13v34h-13Z`} fill={c.ink} />
        </g>
      ))}
    </g>
  )
}

export function TrainScene({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 1600 360"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <Skyline />
      {FLATS.map(([x, y, w]) => (
        <g key={x}>
          <path d={`M${x} 360V${y}h${w}v${360 - y}Z`} fill={c.near} />
          <path d={`M${x - 4} ${y - 6}h${w + 8}v8h${-w - 8}Z`} fill={c.near} />
        </g>
      ))}
      {/* Rooftop water tank */}
      <path
        d="M1440 178v-26M1470 178v-26M1434 152v-30l21-14 21 14v30Z"
        stroke={c.near}
        strokeWidth="4"
        fill={c.near}
      />

      <g className="train-arrives">
        {CARS.map((x) => (
          <Car key={x} x={x} />
        ))}
        <circle cx="1048" cy="232" r="4" fill={c.lamp} />
      </g>

      {/* Platform, canopy and lamp */}
      <path d="M1080 256h520v16h-520Z" fill={c.ink} />
      <path d="M1180 256V150h8v106ZM1420 256V150h8v106Z" fill={c.ink} />
      <path d="M1090 140h420v10h-420Z" fill={c.ink} />
      <path d="M1106 164h46l16 92h-78Z" fill={c.lamp} opacity="0.75" />
      <path d="M1127 150h4v8h15v6h-34v-6h15Z" fill={c.ink} />
      {/* The person going home, bag on shoulder */}
      <g fill={c.ink}>
        <circle cx="1129" cy="197" r="7" />
        <path d="M1119 208q10-6 20 0l2 24h-4l-1 24h-6l-1-20-1 20h-6l-1-24h-4Z" />
        <path d="M1139 224h11v14h-11Z" />
      </g>
      <path d="M1248 182h112v26h-112Z" fill={c.ink} />
      <path d="M1258 193h70v4h-70Z" fill="#fff" />
      <circle cx="1342" cy="195" r="6" fill={c.lamp} />

      {/* Elevated structure */}
      <g fill={c.ink}>
        <path d="M0 272h1600v14H0Z" />
        {COLUMNS.map((x) => (
          <path key={x} d={`M${x} 360v-46l-26-28h14l18 19h8l18-19h14l-26 28v46Z`} />
        ))}
      </g>
    </svg>
  )
}
