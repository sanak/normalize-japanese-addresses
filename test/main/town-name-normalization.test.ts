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
  {
    pref: '福井県',
    city: '越前市',
    towns: [
      { machiaza_id: '0061000', oaza_cho: '勾当原町' },
      { machiaza_id: '0061273', oaza_cho: '勾当原町９０字', numbers: ['4'] },
      { machiaza_id: '0061279', oaza_cho: '勾当原町９字', numbers: ['4'] },
    ],
  },
  {
    pref: '福井県',
    city: '大野市',
    towns: [
      { machiaza_id: '0189000', oaza_cho: '８字', numbers: ['1'] },
      { machiaza_id: '0261000', oaza_cho: '８１字', numbers: ['1'] },
    ],
  },
  {
    pref: '福井県',
    city: '福井市',
    towns: [
      { machiaza_id: '0067000', oaza_cho: '江端町', numbers: ['105'] },
      { machiaza_id: '0067119', oaza_cho: '江端町１字', numbers: ['5'] },
      { machiaza_id: '0067101', oaza_cho: '江端町１０字', numbers: ['5'] },
      { machiaza_id: '0232000', oaza_cho: '下江守町', numbers: ['2'] },
      { machiaza_id: '0232121', oaza_cho: '下江守町２字', numbers: ['5'] },
    ],
  },
  {
    pref: '石川県',
    city: '輪島市',
    towns: [
      { machiaza_id: '0212000', oaza_cho: '横地町', numbers: ['7'] },
      { machiaza_id: '0212134', oaza_cho: '横地町７' },
      { machiaza_id: '0023000', oaza_cho: '下黒川町', numbers: ['15-1'] },
      { machiaza_id: '0023106', oaza_cho: '下黒川町１５', numbers: ['1'] },
      // 番地データの無い大字
      { machiaza_id: '0009000', oaza_cho: '大沢町' },
      { machiaza_id: '0009101', oaza_cho: '大沢町４', numbers: ['1'] },
    ],
  },
  {
    pref: '石川県',
    city: '金沢市',
    towns: [
      { machiaza_id: '0457106', oaza_cho: '牧町カ', numbers: ['1-1'] },
      { machiaza_id: '0457142', oaza_cho: '牧町カ１の' },
    ],
  },
  {
    pref: '福岡県',
    city: '福岡市南区',
    towns: [
      { machiaza_id: '0001000', oaza_cho: '大字柏原', numbers: ['8'] },
      { machiaza_id: '0001101', oaza_cho: '大字柏原０８９４０' },
    ],
  },
]

const writeFixture = async (dir: string) => {
  const prefectures: PrefectureApi = { meta, data: [] }
  for (const [i, { pref, city, towns }] of fixture.entries()) {
    let prefecture = prefectures.data.find((p) => p.pref === pref)
    if (!prefecture) {
      prefecture = {
        code: `${i + 1}`,
        pref,
        pref_k: '',
        pref_r: '',
        point,
        cities: [],
      }
      prefectures.data.push(prefecture)
    }
    prefecture.cities.push({
      code: `${i + 1}1`,
      city,
      city_k: '',
      city_r: '',
      point,
    })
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
  describe('全角英数字を含む町字名は、半角にそろえて照合し、元の表記で返す', () => {
    check('福井県越前市勾当原町９０字', '勾当原町９０字', undefined)
    check('福井県越前市勾当原町90字4', '勾当原町９０字', '4')
    check('福井県大野市８１字', '８１字', undefined)
  })

  describe('番号を、数字を含む別の町字に一致させない', () => {
    // 数字の途中で切って「江端町１字」や「江端町１０字」にしない
    check('福井県福井市江端町105', '江端町', '105')
    // 数字の後の「字」は省略できないので「下江守町２字」にしない
    check('福井県福井市下江守町2', '下江守町', '2')
  })
  describe('町字名とも大字の地番とも読める番号は、地番として扱う', () => {
    check('石川県輪島市横地町7', '横地町', '7')
    check('石川県輪島市下黒川町15-1', '下黒川町', '15-1')
    check('石川県金沢市牧町カ1の1', '牧町カ', '1-1')
    // 大字に番地データが無ければ、地番とは読めない
    check('石川県輪島市大沢町4-1', '大沢町４', '1')
    // 地番は 0 から始まらない
    check('福岡県福岡市南区大字柏原08940', '大字柏原０８９４０', undefined)
  })
})
