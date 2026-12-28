/** result/ の JSON を合算して表にする。使い方: tsx test/abr-accuracy/summarize.ts [31 ...] */
import fs from 'node:fs'
import path from 'node:path'
import { workDir } from './abr'
import type { Group, Result } from './verify'

const codes = process.argv.slice(2)
const dir = path.join(workDir, 'result')
const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .filter((f) => codes.length === 0 || codes.includes(f.slice(0, 2)))

const sum = new Map<string, Group>()
let seconds = 0
let rss = 0
let meters = 0
for (const file of files) {
  const r = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Result
  seconds += r.seconds
  rss = Math.max(rss, r.maxRssMb)
  meters = Math.max(meters, r.maxMatchedDistance)
  for (const [key, g] of Object.entries(r.groups)) {
    const [kind, tag, pointLevel] = key.split('|')
    const names =
      tag === '通常'
        ? [`${kind} 計`, `${kind} point.level=${pointLevel}`]
        : [`別集計 ${kind} ${tag}`]
    for (const name of names) {
      const s = sum.get(name) ?? { total: 0, matched: 0, fields: {} }
      s.total += g.total
      s.matched += g.matched
      for (const [f, n] of Object.entries(g.fields)) {
        s.fields[f] = (s.fields[f] ?? 0) + n
      }
      sum.set(name, s)
    }
  }
}
console.log('| 種類 | 件数 | 一致 | 一致率 | 項目ごとの不一致 |')
console.log('|---|---|---|---|---|')
for (const [name, g] of [...sum].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const rate = ((g.matched / g.total) * 100).toFixed(2)
  const fields = Object.entries(g.fields)
    .sort((a, b) => b[1] - a[1])
    .map(([f, n]) => `${f} ${n}`)
    .join('、')
  console.log(`| ${name} | ${g.total} | ${g.matched} | ${rate}% | ${fields} |`)
}
console.log(
  `\nファイル ${files.length}、処理時間の合計 ${seconds.toFixed(1)} 秒、` +
    `1 プロセスの最大 ${rss} MB、一致した点の最大の差 ${meters.toFixed(4)} m`,
)
