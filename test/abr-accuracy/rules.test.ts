import { test } from 'node:test'
import assert from 'node:assert'
import {
  Candidate,
  distance,
  effectiveRsdt,
  endsWithNumber,
  isBetter,
  isNumeric,
  joinNumber,
  mergeFlag,
  overlap,
  stableHash,
} from './rules'

test('番号の結合と、数字だけの判定', () => {
  assert.strictEqual(joinNumber(['1', '', '']), '1')
  assert.strictEqual(joinNumber(['1', '2', '3']), '1-2-3')
  for (const ok of [['1'], ['12', '3', ''], ['1', '2', '3']]) {
    assert.ok(isNumeric(ok), ok.join())
  }
  for (const ng of [['', ''], ['い2'], ['01'], ['1', 'ｲ'], ['1', '', '3']]) {
    assert.ok(!isNumeric(ng), ng.join())
  }
})

test('代表は rank、ハッシュ、番号の順に比べ、同じなら先の行を残す', () => {
  const c = (rank: number[], hash: number, number: string) =>
    ({ rank, hash, number, value: null }) as Candidate<null>
  assert.ok(isBetter(c([0, 1], 9, '9'), c([1, 0], 1, '1')))
  assert.ok(isBetter(c([0, 0], 1, '9'), c([0, 0], 2, '1')))
  assert.ok(isBetter(c([0, 0], 1, '1'), c([0, 0], 1, '2')))
  assert.ok(!isBetter(c([0, 0], 1, '1'), c([0, 0], 1, '1')))
})

test('ハッシュは実行のたびに変わらない', () => {
  assert.strictEqual(stableHash(''), stableHash(''))
  assert.notStrictEqual(stableHash('a|1'), stableHash('a|2'))
})

test('地番と住居表示の重なり', () => {
  const used = new Set(['4', '7-2'])
  assert.strictEqual(overlap(['5', '1', ''], used), 0)
  assert.strictEqual(overlap(['4', '25', ''], used), 1)
  assert.strictEqual(overlap(['7', '2', '1'], used), 1)
  assert.strictEqual(overlap(['7', '3', ''], used), 0)
  assert.strictEqual(overlap(['7', '2', ''], used), 2)
  assert.strictEqual(overlap(['4', '', ''], used), 2)
})

test('住居表示フラグの結合と補正', () => {
  assert.strictEqual(mergeFlag('1', '1'), '1')
  assert.strictEqual(mergeFlag('0', '1'), '2')
  assert.strictEqual(mergeFlag('2', '1'), '2')
  assert.strictEqual(effectiveRsdt('1', false, false), 0)
  assert.strictEqual(effectiveRsdt('2', true, false), 2)
  assert.strictEqual(effectiveRsdt('0', true, false), 1)
  assert.strictEqual(effectiveRsdt('0', true, true), 0)
})

test('町字名の末尾の数字と、距離', () => {
  assert.ok(endsWithNumber('八沢木字源六'))
  assert.ok(!endsWithNumber('本町１丁目'))
  assert.strictEqual(distance([135, 35], [135, 35]), 0)
  assert.ok(Math.abs(distance([135, 35], [135, 36]) - 111195) < 1)
})
