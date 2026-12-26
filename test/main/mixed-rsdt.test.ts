import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  MachiAzaApi,
  PrefectureApi,
  SingleMachiAza,
} from '@geolonia/japanese-addresses-v2'
import { normalize, config } from '../../src/main-node'

const meta = { updated: 1 }

const prefectures: PrefectureApi = {
  meta,
  data: [
    {
      code: '010006',
      pref: '北海道',
      pref_k: '',
      pref_r: '',
      point: [141, 43],
      cities: [
        {
          code: '012033',
          city: '小樽市',
          city_k: '',
          city_r: '',
          point: [141, 43],
        },
      ],
    },
  ],
}

// どの町字にも、同じ住居表示と地番のデータを持たせる
const towns = [
  { name: '混在町', rsdt: 2 },
  { name: '実施町', rsdt: 1 },
  { name: '未実施町', rsdt: undefined },
] as const

const rsdtSection = (name: string) => `住居表示,${name}
blk_num,rsdt_num,rsdt_num2,lng,lat
1,,,141.1,43.1
1,2,,141.2,43.2
`
const chibanSection = (name: string) => `地番,${name}
prc_num1,prc_num2,prc_num3,lng,lat
1,2,,141.3,43.3
1,5,,141.4,43.4
30,4,,141.5,43.5
`

const build = (section: (name: string) => string) => {
  let body = ''
  const ranges = towns.map(({ name }) => {
    const text = section(name)
    const start = Buffer.byteLength(body)
    body += text
    return { start, length: Buffer.byteLength(text) }
  })
  return { body, ranges }
}

describe('住居表示の実施状況による検索対象の違い', () => {
  const endpoint = config.japaneseAddressesApi
  let dir: string

  before(async () => {
    const rsdt = build(rsdtSection)
    const chiban = build(chibanSection)
    const data = towns.map<SingleMachiAza>(({ name, rsdt: flag }, i) => ({
      machiaza_id: `000${i + 1}000`,
      oaza_cho: name,
      ...(flag ? { rsdt: flag } : {}),
      point: [141, 43],
      csv_ranges: { 住居表示: rsdt.ranges[i], 地番: chiban.ranges[i] },
    }))
    const machiAza: MachiAzaApi = { meta, data }
    dir = await mkdtemp(join(tmpdir(), 'nja-mixed-rsdt-'))
    const prefDir = join(dir, 'ja', '北海道')
    await mkdir(prefDir, { recursive: true })
    await writeFile(join(dir, 'ja.json'), JSON.stringify(prefectures))
    await writeFile(join(prefDir, '小樽市.json'), JSON.stringify(machiAza))
    await writeFile(join(prefDir, '小樽市-住居表示.txt'), rsdt.body)
    await writeFile(join(prefDir, '小樽市-地番.txt'), chiban.body)
    config.japaneseAddressesApi = pathToFileURL(join(dir, 'ja')).href
  })

  after(async () => {
    config.japaneseAddressesApi = endpoint
    await rm(dir, { recursive: true, force: true })
  })

  for (const [input, source, addr, other, level] of [
    // 混在 (2): 住居 → 街区 → 地番の順に探す
    ['混在町1-2', 'rsdt', '1-2', '', 8],
    ['混在町1-5', 'rsdt', '1', '-5', 7],
    ['混在町30-4', 'chiban', '30-4', '', 8],
    ['混在町99', undefined, undefined, '99', 3],
    // 実施 (1): 住居表示だけを探す
    ['実施町1-2', 'rsdt', '1-2', '', 8],
    ['実施町30-4', undefined, undefined, '30-4', 3],
    // 未実施 (省略): 地番だけを探す
    ['未実施町1-2', 'chiban', '1-2', '', 8],
    ['未実施町1-5', 'chiban', '1-5', '', 8],
  ] as const) {
    test(input, async () => {
      const result = await normalize(`北海道小樽市${input}`)
      assert.equal(result.addr, addr)
      assert.equal(result.other, other)
      assert.equal(result.level, level)
      assert.equal(!!result.metadata.rsdt, source === 'rsdt')
      assert.equal(!!result.metadata.chiban, source === 'chiban')
    })
  }
})
