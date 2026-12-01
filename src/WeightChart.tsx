import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { dateLabel, numberLabel, timeLabel, type Snapshot } from './telemetry'

const gramsLabel = (value: number) => `${numberLabel(value)} g`

export default function WeightChart({ weights, intervalMs }: { weights: Snapshot['history']['weights']; intervalMs: number }) {
  const sorted = [...weights].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const points: { time: number; grams: number | null }[] = []
  for (const point of sorted) {
    const time = Date.parse(point.at)
    const last = points.at(-1)
    if (last && time - last.time > intervalMs) points.push({ time: last.time + 1, grams: null })
    points.push({ time, grams: point.grams })
  }

  return <div className="weight-chart">
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={points} title="Grafik berat dalam gram" margin={{ top: 14, right: 18, bottom: 4, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--color-line)" />
        <XAxis dataKey="time" type="number" domain={['dataMin', 'dataMax']} tickFormatter={(time: number) => timeLabel(new Date(time).toISOString())} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} />
        <YAxis width={56} tickFormatter={gramsLabel} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} />
        <Tooltip labelFormatter={(time) => dateLabel(new Date(Number(time)).toISOString())} formatter={(value) => [gramsLabel(Number(value)), 'Berat']} />
        <Line type="linear" dataKey="grams" stroke="var(--color-trace)" strokeWidth={2.5} isAnimationActive={false} connectNulls={false} dot={{ r: weights.length <= 30 ? 3 : 1.5, fill: 'var(--color-trace)' }} />
      </LineChart>
    </ResponsiveContainer>
  </div>
}
