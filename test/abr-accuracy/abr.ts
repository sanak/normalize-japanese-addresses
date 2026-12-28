/** ABR の CSV (zip) を、展開後の全体をメモリに載せずに読む。 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..', '..')
const jav2 = path.join(root, '..', 'japanese-addresses-v2')

export const cacheDir =
  process.env.ABR_CACHE_DIR || path.join(jav2, 'cache', 'files')
export const apiDir = process.env.JAV2_API_DIR || path.join(jav2, 'out/api/ja')
export const workDir =
  process.env.ABR_ACCURACY_DIR || path.join(root, 'tmp', 'abr-accuracy')

export const zipPath = {
  city: () => 'mt_city/mt_city_all.csv.zip',
  cityPos: () => 'mt_city_pos/mt_city_pos_all.csv.zip',
  pref: (kind: string, code: string) =>
    `mt_${kind}/pref/mt_${kind}_pref${code}.csv.zip`,
  parcel: (kind: string, lgCode: string) =>
    `mt_${kind}/city/mt_${kind}_city${lgCode}.csv.zip`,
}

export const hasZip = (file: string) => existsSync(path.join(cacheDir, file))

/**
 * 指定した列だけを、columns の順の配列で 1 行ずつ返す。
 * JAv2 と同じく引用符は解釈せず、列数が見出しと違う行は例外にする。
 */
export async function* readRows(
  file: string,
  columns: string[],
): AsyncGenerator<string[]> {
  const child = spawn('unzip', ['-p', path.join(cacheDir, file)], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const closed = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  child.stdout.setEncoding('utf8')

  let width = 0
  let picked: number[] | undefined
  const parse = (raw: string): string[] | undefined => {
    const fields = (raw.endsWith('\r') ? raw.slice(0, -1) : raw).split(',')
    if (!picked) {
      width = fields.length
      picked = columns.map((name) => fields.indexOf(name))
      if (picked.includes(-1)) throw new Error(`${file}: 列が足りません`)
      return undefined
    }
    if (fields.length !== width) {
      throw new Error(`${file}: 列数が見出しと違います: ${raw}`)
    }
    return picked.map((i) => fields[i])
  }

  let rest = ''
  for await (const chunk of child.stdout as AsyncIterable<string>) {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()!
    for (const line of lines) {
      const row = parse(line)
      if (row) yield row
    }
  }
  if (rest) {
    const row = parse(rest)
    if (row) yield row
  }
  const code = await closed
  if (code !== 0) throw new Error(`${file}: unzip が ${code} で終わりました`)
}
