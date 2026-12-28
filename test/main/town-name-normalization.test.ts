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
const point: [number, number] = [136, 35]

type Town = Pick<SingleMachiAza, 'machiaza_id' | 'oaza_cho'> &
  Partial<SingleMachiAza> & {
    /** 住居表示か地番の番号。`-` でつないだ形で書く */
    numbers?: string[]
  }

const fixture: { pref: string; city: string; towns: Town[] }[] = [
  {
    pref: '大阪府',
    city: '枚方市',
    towns: [
      // 「渚」は互換漢字の U+FA46。NFC では U+6E1A になる
      {
        machiaza_id: '0079001',
        oaza_cho: '\uFA46西',
        chome: '１丁目',
        chome_n: 1,
        rsdt: 1,
        numbers: ['9-11'],
      },
      { machiaza_id: '0045000', oaza_cho: '\uFA46本町', numbers: ['3'] },
    ],
  },
]

const writeFixture = async (dir: string) => {
  const prefectures: PrefectureApi = { meta, data: [] }
  for (const [i, { pref, city, towns }] of fixture.entries()) {
    const sections = { 住居表示: '', 地番: '' }
    const data = towns.map<SingleMachiAza>(({ numbers, ...town }) => {
      if (!numbers) return { ...town, point }
      const kind = town.rsdt ? '住居表示' : '地番'
      const columns = town.rsdt
        ? 'blk_num,rsdt_num,rsdt_num2'
        : 'prc_num1,prc_num2,prc_num3'
      const rows = numbers.map((number) => {
        const [a, b = '', c = ''] = number.split('-')
        return `${a},${b},${c},${point.join(',')}\n`
      })
      const section = `${kind},${town.oaza_cho}\n${columns},lng,lat\n${rows.join('')}`
      const range = {
        start: Buffer.byteLength(sections[kind]),
        length: Buffer.byteLength(section),
      }
      sections[kind] += section
      return { ...town, point, csv_ranges: { [kind]: range } }
    })
    prefectures.data.push({
      code: `${i + 1}`,
      pref,
      pref_k: '',
      pref_r: '',
      point,
      cities: [{ code: `${i + 1}1`, city, city_k: '', city_r: '', point }],
    })
    const prefDir = join(dir, 'ja', pref)
    const machiAza: MachiAzaApi = { meta, data }
    await mkdir(prefDir, { recursive: true })
    await writeFile(join(prefDir, `${city}.json`), JSON.stringify(machiAza))
    for (const [kind, body] of Object.entries(sections)) {
      await writeFile(join(prefDir, `${city}-${kind}.txt`), body)
    }
  }
  await writeFile(join(dir, 'ja.json'), JSON.stringify(prefectures))
}

describe('入力と表記の形が違う町字名の照合', () => {
  const endpoint = config.japaneseAddressesApi
  let dir: string

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nja-town-name-'))
    await writeFixture(dir)
    config.japaneseAddressesApi = pathToFileURL(join(dir, 'ja')).href
  })

  after(async () => {
    config.japaneseAddressesApi = endpoint
    await rm(dir, { recursive: true, force: true })
  })

  const check = (
    input: string,
    town: string,
    addr: string | undefined,
    other = '',
  ) =>
    test(`${input} → ${town} ${addr ?? ''}`, async () => {
      const result = await normalize(input)
      assert.equal(result.town, town)
      assert.equal(result.addr, addr)
      assert.equal(result.other, other)
      assert.equal(result.level, addr ? 8 : 3)
    })

  describe('互換漢字を含む町字名は、NFC にそろえて照合し、元の表記で返す', () => {
    check('大阪府枚方市\uFA46西１丁目9-11', '\uFA46西１丁目', '9-11')
    check('大阪府枚方市\u6E1A西１丁目9-11', '\uFA46西１丁目', '9-11')
    // 「町」を省略した形も NFC にそろえて照合する
    check('大阪府枚方市\uFA46本3', '\uFA46本町', '3')
  })
})
