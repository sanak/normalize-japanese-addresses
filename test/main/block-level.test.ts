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
import { isNormalizeResultPoint } from '../../src/types'

const meta = { updated: 1 }
const townPoint: [number, number] = [139.75, 35.71]

const prefectures: PrefectureApi = {
  meta,
  data: [
    {
      code: '130001',
      pref: '東京都',
      pref_k: '',
      pref_r: '',
      point: [139.69, 35.68],
      cities: [
        {
          code: '131059',
          city: '文京区',
          city_k: '',
          city_r: '',
          point: [139.75, 35.7],
        },
      ],
    },
  ],
}

// 街区行（住居番号と住居番号2が空の行）は、その街区の住居行の前に置かれる
const rsdtSection = `住居表示,白山一丁目
blk_num,rsdt_num,rsdt_num2,lng,lat
1,,,139.752249,35.715299
1,1,,139.752436911,35.715149108
1,1,2,139.7525,35.7152
2,,,139.752702,35.715352
3,,,,
`
const chibanSection = `地番,白山二丁目
prc_num1,prc_num2,prc_num3,lng,lat
5,,,139.76,35.72
`

const range = (section: string) => ({
  start: 0,
  length: Buffer.byteLength(section),
})

describe('街区だけに一致した住所', () => {
  const endpoint = config.japaneseAddressesApi
  let dir: string

  before(async () => {
    const data: SingleMachiAza[] = [
      {
        machiaza_id: '0001001',
        oaza_cho: '白山',
        chome: '一丁目',
        chome_n: 1,
        rsdt: 1,
        point: townPoint,
        csv_ranges: { 住居表示: range(rsdtSection) },
      },
      {
        machiaza_id: '0001002',
        oaza_cho: '白山',
        chome: '二丁目',
        chome_n: 2,
        point: townPoint,
        csv_ranges: { 地番: range(chibanSection) },
      },
    ]
    const towns: MachiAzaApi = { meta, data }
    dir = await mkdtemp(join(tmpdir(), 'nja-block-level-'))
    const prefDir = join(dir, 'ja', '東京都')
    await mkdir(prefDir, { recursive: true })
    await writeFile(join(dir, 'ja.json'), JSON.stringify(prefectures))
    await writeFile(join(prefDir, '文京区.json'), JSON.stringify(towns))
    await writeFile(join(prefDir, '文京区-住居表示.txt'), rsdtSection)
    await writeFile(join(prefDir, '文京区-地番.txt'), chibanSection)
    config.japaneseAddressesApi = pathToFileURL(join(dir, 'ja')).href
  })

  after(async () => {
    config.japaneseAddressesApi = endpoint
    await rm(dir, { recursive: true, force: true })
  })

  for (const { name, input, addr, other, level, point } of [
    {
      name: '住居番号の無い入力は level 7 で街区の代表点を返す',
      input: '白山一丁目1',
      addr: '1',
      other: '',
      level: 7,
      point: { lng: 139.752249, lat: 35.715299, level: 7 },
    },
    {
      name: 'データに無い住居番号は other に残して level 7 を返す',
      input: '白山一丁目1-999',
      addr: '1',
      other: '-999',
      level: 7,
      point: { lng: 139.752249, lat: 35.715299, level: 7 },
    },
    {
      name: '街区に代表点が無ければ町字の代表点を返す',
      input: '白山一丁目3',
      addr: '3',
      other: '',
      level: 7,
      point: { lng: townPoint[0], lat: townPoint[1], level: 3 },
    },
    {
      name: '住居番号まで一致すれば level 8 を返す',
      input: '白山一丁目1-1',
      addr: '1-1',
      other: '',
      level: 8,
      point: { lng: 139.752436911, lat: 35.715149108, level: 8 },
    },
    {
      name: '住居番号2まで一致すれば level 8 を返す',
      input: '白山一丁目1-1-2',
      addr: '1-1-2',
      other: '',
      level: 8,
      point: { lng: 139.7525, lat: 35.7152, level: 8 },
    },
    {
      name: '枝番の無い地番は level 8 のまま変わらない',
      input: '白山二丁目5',
      addr: '5',
      other: '',
      level: 8,
      point: { lng: 139.76, lat: 35.72, level: 8 },
    },
  ]) {
    test(name, async () => {
      const result = await normalize(`東京都文京区${input}`)
      assert.equal(result.addr, addr)
      assert.equal(result.other, other)
      assert.equal(result.level, level)
      assert.deepEqual(result.point, point)
      assert.ok(isNormalizeResultPoint(result.point))
    })
  }
})
