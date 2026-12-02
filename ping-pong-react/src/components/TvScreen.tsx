import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type {
  CapotsScene,
  CapotTally,
  FormScene,
  RaceLine,
  RaceScene,
  ResultLine,
  ResultsScene,
  RivalryScene,
  RivalSide,
  TvScene,
} from '../lib/tvScenes'
import type { Org } from '../lib/org'
import Brand from './Brand'
import './tv.css'

const STAGE_WIDTH = 1920
const STAGE_HEIGHT = 1080

const fitStage = () =>
  Math.min(window.innerWidth / STAGE_WIDTH, window.innerHeight / STAGE_HEIGHT)

function useStageScale(): number {
  const [scale, setScale] = useState(fitStage)
  useEffect(() => {
    const onResize = () => setScale(fitStage())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return scale
}

const TvOrg = createContext<Org | null>(null)

const TvBrand = () => <Brand org={useContext(TvOrg)} />

function Clock({ now }: { now: Date }) {
  const [hours, minutes] = now
    .toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    .split(':')
  return (
    <span className="tvs-clock">
      {hours}
      <span className="tvs-tick">:</span>
      {minutes}
    </span>
  )
}

function Table({ children, rally }: { children: ReactNode; rally?: string }) {
  return (
    <div className="tvs-table-frame">
      <div className="tvs-table">
        <div className="tvs-table-line" aria-hidden="true" />
        <div className="tvs-table-net" aria-hidden="true" />
        <div className="tvs-rally" style={rally ? { animationName: rally } : undefined} aria-hidden="true">
          <div className="tvs-ball-shadow" />
          <div className="tvs-ball tvs-hop" />
        </div>
        {children}
      </div>
    </div>
  )
}

function Ambient({ now }: { now: Date }) {
  return (
    <Table>
      <div className="tvs-ambient-logo"><TvBrand /></div>
      <div className="tvs-ambient-clock">
        <Clock now={now} />
      </div>
    </Table>
  )
}

function Progress() {
  return <div className="tvs-progress" aria-hidden="true" />
}

const RACE_NAMES_FIT = 30
const RALLY_LEADER_Y = 275
const RALLY_ROW_PITCH = 94

const raceMark = (rank: number, aheadRank: number) =>
  rank === aheadRank ? 'tvs-mark-leader' : rank === aheadRank + 1 ? 'tvs-mark-chaser' : ''

/** The table rally, landing beside the player behind at 20% and the one ahead at 60%. */
const duelRallyKeyframes = (aheadRank: number) => {
  const aheadY = RALLY_LEADER_Y + RALLY_ROW_PITCH * (aheadRank - 1)
  return `@keyframes tvs-rally-duel {
    0% { transform: translate(-60px, 520px); }
    20% { transform: translate(1780px, ${aheadY + RALLY_ROW_PITCH}px); }
    40% { transform: translate(640px, 880px); }
    60% { transform: translate(1780px, ${aheadY}px); }
    80% { transform: translate(520px, 40px); }
    100% { transform: translate(1900px, 620px); }
  }
  @media (prefers-reduced-motion: reduce) {
    .tvs-rally { transform: translate(1780px, ${aheadY + RALLY_ROW_PITCH}px); }
  }`
}

function RaceRow({ line, index, aheadRank }: { line: RaceLine; index: number; aheadRank: number }) {
  const { rank, name, rating, trend } = line
  const tone = trend < 0 ? 'tvs-trend-down' : 'tvs-trend-up'
  return (
    <div className="tvs-in tvs-race-line" style={{ animationDelay: `${0.8 + 0.15 * index}s` }}>
      <div className={`tvs-race-mark ${raceMark(rank, aheadRank)}`} aria-hidden="true" />
      <div className="tvs-race-row">
        <span className="tvs-race-rank">{rank}</span>
        <span className="tvs-race-name">{name}</span>
        <span className="tvs-race-rating">{rating}</span>
        <span className={`tvs-race-trend ${tone}`}>
          {trend !== 0 && `${trend < 0 ? '▼' : '▲'} ${Math.abs(trend)}`}
        </span>
      </div>
    </div>
  )
}

const gapSize = (gap: number) =>
  gap >= 100 ? ' tvs-race-gap-wide' : gap >= 10 ? ' tvs-race-gap-tens' : ''

function Race({ scene, now }: { scene: RaceScene; now: Date }) {
  const { season, daysLeft, aheadRank, ahead, behind, gap, stake, ladder } = scene
  const plural = gap >= 2
  const longNames = behind.length + ahead.length + (stake?.length ?? 0) > RACE_NAMES_FIT
  return (
    <Table rally="tvs-rally-duel">
      <style>{duelRallyKeyframes(aheadRank)}</style>
      <div className="tvs-race-story">
        <div className="tvs-in tvs-race-kicker">
          {season} · J-{daysLeft}
        </div>
        <div className="tvs-race-headline">
          <div className="tvs-in tvs-after-1">
            <div className={`tvs-pulse tvs-race-gap${gapSize(gap)}`}>
              <span className="tvs-race-gap-number">{gap}</span>
              <span className="tvs-race-gap-unit">{plural ? 'points' : 'point'}</span>
            </div>
          </div>
          <div className={`tvs-in tvs-after-2 tvs-race-names${longNames ? ' tvs-race-names-long' : ''}`}>
            {plural ? 'séparent' : 'sépare'} {behind} de {ahead}
            {stake && ` ${stake}`}.
          </div>
        </div>
        <div className="tvs-race-logo"><TvBrand /></div>
      </div>
      <div className="tvs-race-side">
        <div className="tvs-race-clock">
          <Clock now={now} />
        </div>
        <div className="tvs-race-ladder">
          {ladder.map((line, index) => (
            <RaceRow key={line.rank} line={line} index={index} aheadRank={aheadRank} />
          ))}
        </div>
      </div>
      <Progress />
    </Table>
  )
}

function Masthead({ now }: { now: Date }) {
  return (
    <div className="tvs-masthead">
      <span className="tvs-masthead-logo"><TvBrand /></span>
      <Clock now={now} />
    </div>
  )
}

const FORM_NAME_FITS = 18
const STAIR_STEPS = 5
const STEP_WIDTH = 212
const STEP_RISE = 150
const STAIR_LEFT = 860
const BALL_SIZE = 44
const STAGE_BALL_FLOOR = STAGE_HEIGHT - BALL_SIZE
const LANDING_PERCENT = 12
const LAST_BOUNCE_PERCENT = 80

const stepLeft = (position: number) => STAIR_LEFT + STEP_WIDTH * position
const stepHeight = (position: number) => STEP_RISE * (position + 1)
const ballAt = (position: number) => ({
  x: stepLeft(position) + (STEP_WIDTH - BALL_SIZE) / 2,
  y: STAGE_BALL_FLOOR - stepHeight(position),
})

const frame = (percent: number, x: number, y: number, easing: string) =>
  `${percent}% { transform: translate(${x}px, ${y}px); animation-timing-function: ${easing}; }`

/** The ball's path over however many steps were won; the board only drew five. */
function climbKeyframes(firstPosition: number): string {
  const positions = Array.from(
    { length: STAIR_STEPS - firstPosition },
    (_, i) => firstPosition + i,
  )
  const start = ballAt(firstPosition)
  const top = ballAt(STAIR_STEPS - 1)
  const landings = positions.slice(1).flatMap((position, i) => {
    const from = ballAt(position - 1)
    const to = ballAt(position)
    const landed = 8 + LANDING_PERCENT * (i + 1)
    return [
      frame(landed - 6, (from.x + to.x) / 2, from.y - 246, 'ease-in'),
      frame(landed, to.x, to.y, 'ease-out'),
    ]
  })
  const lastLanding = 8 + LANDING_PERCENT * (positions.length - 1)
  const bounces = Array.from(
    { length: Math.floor((LAST_BOUNCE_PERCENT - lastLanding) / LANDING_PERCENT) },
    (_, i) => lastLanding + LANDING_PERCENT * (i + 1),
  ).flatMap((landed) => [
    frame(landed - 6, top.x, top.y - 70, 'ease-in'),
    frame(landed, top.x, top.y, 'ease-out'),
  ])
  return `@keyframes tvs-climb {
    ${frame(0, start.x, -80, 'ease-in')}
    ${frame(8, start.x, start.y, 'ease-out')}
    ${landings.join(' ')}
    ${bounces.join(' ')}
    ${frame(88, 1960, 200, 'ease-in')}
    96%, 100% { transform: translate(2000px, 1150px); }
  }`
}

function Stair({ beaten }: { beaten: string[] }) {
  const firstPosition = STAIR_STEPS - beaten.length
  return (
    <>
      <style>{climbKeyframes(firstPosition)}</style>
      {beaten.map((name, i) => (
        <div
          key={i}
          className={`tvs-step tvs-step-${firstPosition + i}`}
          style={{ left: stepLeft(firstPosition + i), height: stepHeight(firstPosition + i) }}
        >
          <div className="tvs-step-lit" style={{ animationDelay: `${2.4 * i}s` }} aria-hidden="true" />
          <div className="tvs-step-name">{name}</div>
        </div>
      ))}
      <div className="tvs-climb" aria-hidden="true" />
    </>
  )
}

function Form({ scene, now }: { scene: FormScene; now: Date }) {
  const { name, streak, period, beaten, risers, upset } = scene
  return (
    <div className="tvs-form">
      <Stair beaten={beaten} />
      <div className="tvs-in tvs-kicker tvs-form-kicker">En forme{period && ` · ${period}`}</div>
      <Masthead now={now} />
      <div className="tvs-form-story">
        <div className="tvs-in tvs-after-1 tvs-form-streak">
          <span className="tvs-form-count">{streak}</span>
          <span className="tvs-form-unit">
            victoires
            <br />
            de suite
          </span>
        </div>
        <div className={`tvs-in tvs-after-2 tvs-form-name${name.length > FORM_NAME_FITS ? ' tvs-form-name-long' : ''}`}>
          pour {name}.
        </div>
        {risers.length > 0 && (
          <div className="tvs-in tvs-after-3 tvs-form-fact">
            <div className="tvs-form-label">Plus fortes hausses</div>
            <div className="tvs-form-line">
              {risers.map(({ name, delta }) => `${name} ▲ ${delta}`).join(' · ')}
            </div>
          </div>
        )}
        {upset && (
          <div className="tvs-in tvs-after-4 tvs-form-fact">
            <div className="tvs-form-label">Exploit de la semaine</div>
            <div className="tvs-form-line">
              {upset.winner} bat {upset.loser} <span className="tvs-form-gain">+{upset.gain}</span>
            </div>
          </div>
        )}
      </div>
      <Progress />
    </div>
  )
}

const FEED_ROWS = 5

function Feed({ lines }: { lines: ResultLine[] }) {
  const rows = Array.from({ length: 2 * FEED_ROWS }, (_, i) => lines[i % lines.length])
  return (
    <div className="tvs-feed-window">
      <div className="tvs-feed">
        {rows.map(({ winner, loser, score, when, capot }, i) => (
          <div key={i} className="tvs-feed-row">
            <span className="tvs-feed-name">{winner}</span>
            <span className={`tvs-feed-score${capot ? ' tvs-feed-capot' : ''}`}>{score}</span>
            <span className="tvs-feed-name tvs-feed-loser">{loser}</span>
            <span className="tvs-feed-when">{when}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function Results({ scene, now }: { scene: ResultsScene; now: Date }) {
  const { headline, stamped, feed } = scene
  const { winner, loser, score } = headline
  return (
    <div className="tvs-results">
      <div className="tvs-in tvs-kicker tvs-results-kicker">Derniers résultats</div>
      <Masthead now={now} />
      <div className={`tvs-results-story${stamped ? ' tvs-shake' : ''}`}>
        <div className="tvs-in tvs-after-1 tvs-results-score">{score}</div>
        {stamped && <div className="tvs-in tvs-after-2 tvs-results-title">Balla di capot</div>}
        <div className={`tvs-in tvs-after-3 ${stamped ? 'tvs-results-names' : 'tvs-results-title'}`}>
          {winner} sur {loser}.
        </div>
        {stamped && (
          <div className="tvs-stamp-tilt">
            <div className="tvs-stamp">CAPOT</div>
          </div>
        )}
      </div>
      <Feed lines={feed} />
      <Progress />
    </div>
  )
}

const RIVAL_NAME_FITS = 10

function Rival({ side, className }: { side: RivalSide; className: string }) {
  const { name, wins } = side
  return (
    <div className={`tvs-in ${className}`}>
      <div className={`tvs-rival-name${name.length > RIVAL_NAME_FITS ? ' tvs-rival-name-long' : ''}`}>{name}</div>
      <div className="tvs-rival-wins">{wins}</div>
    </div>
  )
}

function Rivalry({ scene, now }: { scene: RivalryScene; now: Date }) {
  const { total, left, right, share, records } = scene
  return (
    <div className="tvs-rivalry">
      <div className="tvs-tug" style={{ transform: `translateX(${STAGE_WIDTH * (share - 1)}px)` }} aria-hidden="true">
        <div className="tvs-tug-block" />
      </div>
      <div className="tvs-in tvs-kicker">La rivalité · {total} matchs</div>
      <Masthead now={now} />
      <Rival side={left} className="tvs-after-1 tvs-rival-left" />
      <Rival side={right} className="tvs-after-2 tvs-rival-right" />
      <div className="tvs-records">
        <div className="tvs-ticker">
          {[...records, ...records].map((record, i) => (
            <span key={i} className="tvs-record">
              <span className="tvs-record-label">Record</span> {record}
            </span>
          ))}
        </div>
      </div>
      <Progress />
    </div>
  )
}

const STAMP_FIRST_PERCENT = 11
const STAMP_EVERY_PERCENT = 12

const stampAt = (stamp: number) => STAMP_FIRST_PERCENT + STAMP_EVERY_PERCENT * (stamp - 1)

const shown = (from: number | null, until: number | null) =>
  [
    from === null ? '' : `0%, ${from - 0.1}% { opacity: 0; }`,
    `${from ?? 0}%, ${until === null ? 100 : until - 0.1}% { opacity: 1; }`,
    until === null ? '' : `${until}%, 100% { opacity: 0; }`,
  ].join(' ')

const jolt = (at: number, strength: number) =>
  `${at + 0.2}% { transform: translate(${-8 * strength}px, ${5 * strength}px); }
    ${at + 0.8}% { transform: translate(${6 * strength}px, ${-4 * strength}px); }
    ${at + 1.4}% { transform: translate(0, 0); }`

/** One stamp, one count step and one jolt per capot on the wall; the last one hits harder. */
function capotKeyframes(stamps: number): string {
  const steps = Array.from({ length: stamps + 1 }, (_, step) => step)
  const landings = steps.slice(1).map(stampAt)
  return `${landings
    .map(
      (at, i) => `@keyframes tvs-capot-stamp-${i + 1} {
        0%, ${at - 2}% { opacity: 0; transform: scale(2.4); }
        ${at}% { opacity: 1; transform: scale(0.94); }
        ${at + 1}%, 92% { opacity: 1; transform: scale(1); }
        98%, 100% { opacity: 0; transform: scale(1); }
      }`,
    )
    .join(' ')}
  ${steps
    .map((step) => `@keyframes tvs-capot-step-${step} { ${shown(step === 0 ? null : stampAt(step), step === stamps ? null : stampAt(step + 1))} }`)
    .join(' ')}
  @keyframes tvs-capot-shake {
    0% { transform: translate(0, 0); }
    ${landings.map((at, i) => jolt(at, i === stamps - 1 ? 1.25 : 1)).join(' ')}
    100% { transform: translate(0, 0); }
  }`
}

const countSize = (count: number) =>
  count >= 100 ? ' tvs-capot-count-wide' : count >= 10 ? ' tvs-capot-count-tens' : ''

function CapotTallyLine({ label, tally, verb, className }: { label: string; tally: CapotTally; verb: [string, string]; className: string }) {
  const { name, count } = tally
  return (
    <div className={`tvs-in ${className} tvs-capot-tally`}>
      <div className="tvs-capot-label">{label}</div>
      <div className="tvs-capot-tally-line">
        {name} <span className="tvs-capot-red">· {count} {count >= 2 ? verb[1] : verb[0]}</span>
      </div>
    </div>
  )
}

function Capots({ scene, now }: { scene: CapotsScene; now: Date }) {
  const { count, latest, inflicter, victim } = scene
  const from = count - latest.length
  return (
    <div className="tvs-capots">
      <style>{capotKeyframes(latest.length)}</style>
      <div className="tvs-in tvs-kicker tvs-capot-red">Le mur des capots</div>
      <Masthead now={now} />
      <div className="tvs-in tvs-after-1 tvs-capot-season">
        <div className={`tvs-capot-count${countSize(count)}`}>
          {Array.from({ length: latest.length + 1 }, (_, step) => (
            <span
              key={step}
              className={`tvs-capot-step${step === latest.length ? ' tvs-capot-step-last' : ''}`}
              style={{ animationName: `tvs-capot-step-${step}` }}
            >
              {from + step}
            </span>
          ))}
        </div>
        <div className="tvs-capot-unit">
          {count >= 2 ? 'capots' : 'capot'}
          <br />
          cette saison
        </div>
      </div>
      <CapotTallyLine label="Le bourreau" tally={inflicter} verb={['infligé', 'infligés']} className="tvs-after-2 tvs-capot-inflicter" />
      <CapotTallyLine label="La victime" tally={victim} verb={['subi', 'subis']} className="tvs-after-3 tvs-capot-victim" />
      <div className="tvs-capot-wall">
        {latest.map(({ winner, loser, score, when }, i) => (
          <div key={i} className="tvs-in tvs-capot-row" style={{ animationDelay: `${0.4 + 0.1 * i}s` }}>
            <span className="tvs-capot-score">{score}</span>
            <div className="tvs-capot-names">
              <div className="tvs-capot-winner">{winner}</div>
              <div className="tvs-capot-meta">
                sur {loser}
                {when && ` · ${when}`}
              </div>
            </div>
            <div className="tvs-capot-stamp-tilt">
              <div className="tvs-capot-stamp" style={{ animationName: `tvs-capot-stamp-${i + 1}` }}>
                CAPOT
              </div>
            </div>
          </div>
        ))}
      </div>
      <Progress />
    </div>
  )
}

function Scene({ scene, now }: Omit<Props, 'org'>) {
  if (scene?.kind === 'race') return <Race scene={scene} now={now} />
  if (scene?.kind === 'form') return <Form scene={scene} now={now} />
  if (scene?.kind === 'results') return <Results scene={scene} now={now} />
  if (scene?.kind === 'rivalry') return <Rivalry scene={scene} now={now} />
  if (scene?.kind === 'capots') return <Capots scene={scene} now={now} />
  return <Ambient now={now} />
}

interface Props {
  scene: TvScene | null
  now: Date
  org: Org | null
}

/** The 1920×1080 stage, scaled to whatever screen it lands on. */
export default function TvScreen({ scene, now, org }: Props) {
  const scale = useStageScale()
  return (
    <div className="tvs-root">
      <div className="tvs-stage" style={{ transform: `scale(${scale})` }}>
        <TvOrg.Provider value={org}>
          <Scene scene={scene} now={now} />
        </TvOrg.Provider>
      </div>
    </div>
  )
}
