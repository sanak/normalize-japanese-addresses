/**
 * ABR の CSV から、都道府県ごとの検証データを作る。
 * 使い方: tsx test/abr-accuracy/build-data.ts 31 [13 ...]
 */
import fs from 'node:fs'
import path from 'node:path'
import Papa from 'papaparse'
import { hasZip, readRows, workDir, zipPath } from './abr'
import {
  Candidate,
  effectiveRsdt,
  endsWithNumber,
  isBetter,
  isNumeric,
  joinNumber,
  mergeFlag,
  overlap,
  RsdtFlag,
  stableHash,
} from './rules'

type Point = string // "経度,緯度"
type Pick = Candidate<{ point?: Point; tags: string[] }>
type Town = {
  lgCode: string
  id: string
  pref: string
  city: string
  name: string
  flag: string
  rsdt: RsdtFlag
  point?: Point
  hasData: boolean
  /** rsdt が 2 の町字だけ: 住居表示で使われている番号 */
  used: Set<string>
  block?: Pick
  house?: Pick
  parcel?: Pick
}
type Block = { number: string; point?: Point; house?: Pick }

const HEADER =
  '住所,都道府県,市区町村,町字,番地号,その他,レベル,緯度経度,位置情報レベル,備考'

const better = (a: Pick, b?: Pick) => (!b || isBetter(a, b) ? a : b)

/** 点の表を読む。同じキーが複数あるときは、最初か最後の行を使う */
async function readPoints(file: string, keys: string[], keep: 'first' | 'last') {
  const points = new Map<string, Point>()
  for await (const r of readRows(file, [...keys, 'rep_lon', 'rep_lat'])) {
    const key = r.slice(0, keys.length).join('|')
    if (keep === 'last' || !points.has(key)) {
      // JAv2 の変換 (JGD2000 / JGD2011 → WGS84) は値を変えないので、そのまま使う
      points.set(key, `${Number(r[keys.length])},${Number(r[keys.length + 1])}`)
    }
  }
  return points
}

async function readTowns(code: string) {
  const id = ['lg_code', 'machiaza_id']
  const points = await readPoints(zipPath.pref('town_pos', code), id, 'first')
  const towns = new Map<string, Town>()
  const columns = 'pref,county,city,ward,oaza_cho,chome,koaza,rsdt_addr_flg'
  for await (const r of readRows(zipPath.pref('town', code), [
    ...id,
    ...columns.split(','),
  ])) {
    const key = `${r[0]}|${r[1]}`
    const same = towns.get(key)
    if (same) {
      same.flag = mergeFlag(same.flag, r[9])
      continue
    }
    towns.set(key, {
      lgCode: r[0],
      id: r[1],
      pref: r[2],
      city: r[3] + r[4] + r[5],
      name: r[6] + r[7] + r[8],
      flag: r[9],
      rsdt: 0,
      point: points.get(key),
      hasData: false,
      used: new Set(),
    })
  }
  return towns
}

const candidate = (
  town: Town,
  parts: string[],
  point: Point | undefined,
  rank: number[],
  tags: string[],
): Pick => {
  const number = joinNumber(parts)
  const hash = stableHash(`${town.lgCode}|${town.id}|${number}`)
  return { rank, hash, number, value: { point, tags } }
}

async function pickRsdt(code: string, towns: Map<string, Town>) {
  const keys = ['lg_code', 'machiaza_id', 'blk_id']
  const blockPoints = await readPoints(
    zipPath.pref('rsdtdsp_blk_pos', code),
    keys,
    'first',
  )
  const blocks = new Map<string, Block>()
  for await (const r of readRows(zipPath.pref('rsdtdsp_blk', code), [
    ...keys,
    'blk_num',
  ])) {
    const town = towns.get(`${r[0]}|${r[1]}`)
    if (!town || r[3] === '') continue
    const key = r.slice(0, 3).join('|')
    blocks.set(key, { number: r[3], point: blockPoints.get(key) })
    town.hasData = true
    if (town.flag === '2') town.used.add(r[3])
  }

  const houseKeys = [...keys, 'rsdt_id', 'rsdt2_id']
  const housePoints = await readPoints(
    zipPath.pref('rsdtdsp_rsdt_pos', code),
    houseKeys,
    'first',
  )
  for await (const r of readRows(zipPath.pref('rsdtdsp_rsdt', code), [
    ...houseKeys,
    'blk_num',
    'rsdt_num',
    'rsdt_num2',
  ])) {
    const town = towns.get(`${r[0]}|${r[1]}`)
    if (!town) continue
    town.hasData = true
    const parts = r.slice(5)
    if (town.flag === '2') town.used.add(joinNumber(parts))
    const point = housePoints.get(r.slice(0, 5).join('|'))
    const kind = parts[0] === '' ? 2 : isNumeric(parts) ? 0 : 1
    const tags = [[], ['数字以外'], ['街区符号なし']][kind]
    const house = candidate(town, parts, point, [kind, point ? 0 : 1], tags)
    const block = blocks.get(r.slice(0, 3).join('|'))
    if (block) block.house = better(house, block.house)
    // 選んだ街区に住居が無い町字では、街区によらない候補を使う
    town.house = better(house, town.house)
  }

  // 数字だけの住居がある街区、数字だけの街区、点がある街区の順に優先する
  const chosen = new Map<Town, { pick: Pick; house?: Pick }>()
  for (const [key, block] of blocks) {
    const [lgCode, id] = key.split('|')
    const town = towns.get(`${lgCode}|${id}`)!
    const numeric = isNumeric([block.number])
    const pick = candidate(
      town,
      [block.number],
      block.point,
      [numeric ? 0 : 1, block.house?.rank[0] ?? 3, block.point ? 0 : 1],
      numeric ? [] : ['数字以外'],
    )
    const old = chosen.get(town)
    if (!old || isBetter(pick, old.pick)) {
      chosen.set(town, { pick, house: block.house })
    }
  }
  for (const [town, { pick, house }] of chosen) {
    town.block = pick
    town.house = house ?? town.house
  }
}

/** 市区町村 1 つ分の地番から、rsdt が無い町字と 2 の町字の代表を選ぶ */
async function pickParcels(lgCode: string, towns: Map<string, Town>) {
  const file = zipPath.parcel('parcel', lgCode)
  if (!hasZip(file)) return
  const keys = ['machiaza_id', 'prc_id']
  const posFile = zipPath.parcel('parcel_pos', lgCode)
  const points = hasZip(posFile)
    ? await readPoints(posFile, keys, 'last')
    : new Map<string, Point>()
  for await (const r of readRows(file, [
    'lg_code',
    ...keys,
    'prc_num1',
    'prc_num2',
    'prc_num3',
  ])) {
    const town = towns.get(`${r[0]}|${r[1]}`)
    if (!town || r[0] !== lgCode || town.rsdt === 1) continue
    const parts = r.slice(3)
    const shared = town.rsdt === 2 ? overlap(parts, town.used) : 0
    if (shared === 2) continue
    const numeric = isNumeric(parts)
    const point = points.get(`${r[1]}|${r[2]}`)
    const tags: string[] = []
    if (!numeric) tags.push('数字以外')
    if (shared === 1) tags.push('先頭重複')
    if (endsWithNumber(town.name)) tags.push('町字末尾数字')
    const rank = [numeric ? 0 : 1, shared, point ? 0 : 1]
    town.parcel = better(candidate(town, parts, point, rank, tags), town.parcel)
  }
}

function toRows(town: Town, sameName: boolean, cityPoint?: Point): string[][] {
  const townTags: string[] = []
  if (sameName) townTags.push('同名')
  if (!town.name) townTags.push('町字名なし')
  const row = (kind: string, level: number, pick?: Pick) => {
    const found: [Point | undefined, number][] = [
      [pick?.value.point, level],
      [town.point, 3],
      [cityPoint, 2],
    ]
    const [point, pointLevel] = found.find(([p]) => p) ?? ['', '']
    const tags = [...townTags, ...(pick?.value.tags ?? [])]
    const note = [
      kind,
      `lg_code=${town.lgCode}`,
      `machiaza_id=${town.id}`,
      `rsdt=${town.rsdt}`,
    ]
    if (tags.length > 0) note.push(`区分=${tags.join('+')}`)
    const number = pick?.number ?? ''
    return [
      town.pref + town.city + town.name + number,
      town.pref,
      town.city,
      town.name,
      number,
      '',
      String(level),
      point!,
      String(pointLevel),
      note.join(' '),
    ]
  }
  const rows = [row('町字', 3)]
  if (town.rsdt && town.block) rows.push(row('街区', 7, town.block))
  if (town.rsdt && town.house) rows.push(row('住居', 8, town.house))
  if (town.parcel) rows.push(row('地番', 8, town.parcel))
  return rows
}

async function build(code: string, cityPoints: Map<string, Point>) {
  const started = Date.now()
  const towns = await readTowns(code)
  await pickRsdt(code, towns)

  // JAv2 は、同じ市区町村の町字名でデータの有無を調べる
  const nameKey = (t: Town) => `${t.lgCode}|${t.name}`
  const nameCounts = new Map<string, number>()
  const namesWithData = new Set<string>()
  for (const t of towns.values()) {
    nameCounts.set(nameKey(t), (nameCounts.get(nameKey(t)) ?? 0) + 1)
    if (t.hasData) namesWithData.add(nameKey(t))
  }
  const isSame = (t: Town) => nameCounts.get(nameKey(t))! > 1
  for (const t of towns.values()) {
    t.rsdt = effectiveRsdt(t.flag, namesWithData.has(nameKey(t)), isSame(t))
  }
  for (const lgCode of new Set([...towns.values()].map((t) => t.lgCode))) {
    await pickParcels(lgCode, towns)
  }

  const rows = [...towns.values()].flatMap((t) =>
    toRows(t, isSame(t), cityPoints.get(t.lgCode)),
  )
  const pref = towns.values().next().value!.pref
  const dir = path.join(workDir, 'data')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `${code}_${pref}.csv`)
  const csv = Papa.unparse([HEADER.split(','), ...rows], { newline: '\n' })
  fs.writeFileSync(file, csv + '\n')
  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  const mb = Math.round(process.resourceUsage().maxRSS / 1024)
  console.log(`${code} ${pref}: ${rows.length} 件 ${seconds} 秒 最大 ${mb} MB`)
}

const cityPoints = await readPoints(zipPath.cityPos(), ['lg_code'], 'first')
for (const code of process.argv.slice(2)) await build(code, cityPoints)
