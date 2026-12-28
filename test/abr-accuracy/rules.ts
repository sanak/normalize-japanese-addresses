/** 期待値と代表の選び方の規則。入出力を持たない関数だけを置く。 */

/** 番号を `-` でつなぐ。空の部分は省く (rsdtToString / chibanToString と同じ) */
export const joinNumber = (parts: string[]) => parts.filter(Boolean).join('-')

/** すべての部分が数字だけか。先頭の 0 と、途中の部分の欠けは数字だけとみなさない */
export function isNumeric(parts: string[]): boolean {
  const last = parts.findLastIndex((p) => p !== '')
  return last >= 0 && parts.slice(0, last + 1).every((p) => /^[1-9]\d*$/.test(p))
}

/** 毎回同じ値になる 32 ビットのハッシュ (FNV-1a と murmur3 の仕上げ) */
export function stableHash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

export type Candidate<T> = {
  /** 小さいほど優先する。前の要素から順に比べる */
  rank: number[]
  hash: number
  number: string
  value: T
}

/** a を b より優先するか。番号まで同じなら false なので、先に出た行が残る */
export function isBetter(a: Candidate<unknown>, b: Candidate<unknown>) {
  for (let i = 0; i < a.rank.length; i++) {
    if (a.rank[i] !== b.rank[i]) return a.rank[i] < b.rank[i]
  }
  if (a.hash !== b.hash) return a.hash < b.hash
  return a.number < b.number
}

/**
 * rsdt が 2 の町字で、地番が住居表示の番号と重なる度合い。
 * NJA は先頭の部分だけでも住居表示に一致させるため、先頭部分も調べる。
 * 0: 重ならない、1: 先頭部分だけが重なる、2: 番号全体が重なる
 */
export function overlap(parts: string[], used: ReadonlySet<string>): 0 | 1 | 2 {
  if (used.has(joinNumber(parts))) return 2
  return parts.some((_, i) => used.has(joinNumber(parts.slice(0, i + 1))))
    ? 1
    : 0
}

export type RsdtFlag = 0 | 1 | 2

/** 重複行のフラグの結合 (JAv2 の mergeMachiAzaMainRow) */
export const mergeFlag = (a: string, b: string) => (a === b ? a : '2')

/** 実データの有無によるフラグの補正 (JAv2 の correctRsdtFlagWithAmbiguity) */
export function effectiveRsdt(
  flag: string,
  hasData: boolean,
  isSameName: boolean,
): RsdtFlag {
  if (!hasData) return 0
  if (flag === '1') return 1
  if (flag === '2') return 2
  return isSameName ? 0 : 1
}

/** 町字名の末尾が数字か (続く番号との区切りがあいまいになる) */
export const endsWithNumber = (name: string) =>
  /[0-9０-９〇一二三四五六七八九十百千壱]$/.test(name)

/** 2 点の距離 (メートル) */
export function distance(a: number[], b: number[]): number {
  const rad = Math.PI / 180
  const s =
    Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 +
    Math.cos(a[1] * rad) *
      Math.cos(b[1] * rad) *
      Math.sin(((b[0] - a[0]) * rad) / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(s)))
}
