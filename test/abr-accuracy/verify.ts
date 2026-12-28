/**
 * 検証データを out/api/ja で正規化し、期待値と比べて集計する。
 * 使い方: tsx test/abr-accuracy/verify.ts 31 [分割番号/分割数]
 * 分割は市区町村単位。結果は result/ に JSON と不一致の CSV で書く。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import Papa from 'papaparse'
import { config, normalize } from '../../src/main-node'
import { apiDir, workDir } from './abr'
import { distance } from './rules'

const TOLERANCE_M = 0.1

export type Group = {
  total: number
  matched: number
  /** 項目ごとの不一致の件数 (1 件が複数の項目に入ることがある) */
  fields: Record<string, number>
}
export type Result = {
  groups: Record<string, Group>
  seconds: number
  maxRssMb: number
  maxMatchedDistance: number
}

const [code, shard = '0/1'] = process.argv.slice(2)
const [shardIndex, shardCount] = shard.split('/').map(Number)
const dataDir = path.join(workDir, 'data')
const dataFile = fs.readdirSync(dataDir).find((f) => f.startsWith(`${code}_`))
if (!dataFile) throw new Error(`${code} の検証データがありません`)

config.japaneseAddressesApi = pathToFileURL(apiDir).href

const lines = Papa.parse<string[]>(
  fs.readFileSync(path.join(dataDir, dataFile), 'utf8').trimEnd(),
).data.slice(1)
const cities = [...new Set(lines.map((l) => l[1] + l[2]))]
const inShard = new Set(cities.filter((_, i) => i % shardCount === shardIndex))

const groups: Record<string, Group> = {}
const mismatches: string[][] = []
let maxMatchedDistance = 0
const started = Date.now()

for (const line of lines) {
  if (!inShard.has(line[1] + line[2])) continue
  const [address, , , , addr, other, level, point, pointLevel, note] = line
  const kind = note.split(' ')[0]
  const value = (key: string) =>
    note.match(new RegExp(`${key}=(\\S+)`))?.[1] ?? ''
  const tag = value('区分') || '通常'
  const group = (groups[`${kind}|${tag}|${pointLevel}`] ??= {
    total: 0,
    matched: 0,
    fields: {},
  })
  group.total++

  const wrong: string[] = []
  let actual: string[] = []
  try {
    const r = await normalize(address)
    const machiAza = r.metadata.machiAza
    const meters =
      r.point && point
        ? distance([r.point.lng, r.point.lat], point.split(',').map(Number))
        : Infinity
    if (r.metadata.city?.code !== value('lg_code')) wrong.push('市区町村')
    if (machiAza?.machiaza_id !== value('machiaza_id')) {
      wrong.push('machiaza_id')
    }
    if ((r.addr ?? '') !== addr) wrong.push('番地号')
    if (r.other !== other) wrong.push('その他')
    if (String(r.level) !== level) wrong.push('level')
    if (String(r.point?.level) !== pointLevel) wrong.push('point.level')
    if (meters > TOLERANCE_M) wrong.push('座標')
    else maxMatchedDistance = Math.max(maxMatchedDistance, meters)
    actual = [
      r.town ?? '',
      machiAza?.machiaza_id ?? '',
      r.addr ?? '',
      r.other,
      String(r.level),
      String(r.point?.level ?? ''),
      meters.toFixed(2),
      r.metadata.chiban ? '地番' : r.metadata.rsdt ? '住居表示' : '',
    ]
  } catch (e) {
    wrong.push('例外')
    actual = [String(e)]
  }
  if (wrong.length === 0) {
    group.matched++
    continue
  }
  for (const field of wrong) {
    group.fields[field] = (group.fields[field] ?? 0) + 1
  }
  mismatches.push([wrong.join('+'), ...line, ...actual])
}

const result: Result = {
  groups,
  seconds: (Date.now() - started) / 1000,
  maxRssMb: Math.round(process.resourceUsage().maxRSS / 1024),
  maxMatchedDistance,
}
const resultDir = path.join(workDir, 'result')
fs.mkdirSync(resultDir, { recursive: true })
const base = path.join(resultDir, `${code}_${shardIndex}of${shardCount}`)
fs.writeFileSync(`${base}.json`, JSON.stringify(result, null, 2))
const header =
  '不一致,住所,都道府県,市区町村,町字,番地号,その他,レベル,緯度経度,位置情報レベル,備考,' +
  '実_町字,実_machiaza_id,実_番地号,実_その他,実_level,実_point.level,距離m,実_種類'
fs.writeFileSync(
  `${base}.mismatch.csv`,
  Papa.unparse([header.split(','), ...mismatches], { newline: '\n' }) + '\n',
)
console.log(
  `${code} ${shard}: 不一致 ${mismatches.length} 件 ${result.seconds.toFixed(1)} 秒 最大 ${result.maxRssMb} MB`,
)
