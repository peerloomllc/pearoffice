import test from 'node:test'
import assert from 'node:assert/strict'
import { columnTexts, suggestion } from '../src/ui/sheet/autocomplete.js'

const cells = [
  { row: 1, col: 1, input: 'Fruit' },
  { row: 2, col: 1, input: 'Apple' },
  { row: 3, col: 1, input: 'Apricot' },
  { row: 4, col: 1, input: 'Apple' },
  { row: 5, col: 1, input: 'Banana' },
  { row: 6, col: 1, input: '=A2' },
  { row: 7, col: 1, input: '1200' },
  { row: 8, col: 1, input: '12 boxes' },
  { row: 2, col: 2, input: 'Avocado' }
]
const texts = columnTexts(cells)

test('offers the rest of a text value from the same column', () => {
  assert.equal(suggestion(texts.get(1), 10, 'B'), 'Banana')
  assert.equal(suggestion(texts.get(1), 10, 'ban'), 'Banana')
  assert.equal(suggestion(texts.get(2), 10, 'A'), 'Avocado')
})

test('the most common match wins, then the nearest', () => {
  assert.equal(suggestion(texts.get(1), 10, 'Ap'), 'Apple')
  assert.equal(suggestion(texts.get(1), 10, 'Apr'), 'Apricot')
  const tie = columnTexts([{ row: 1, col: 1, input: 'North' }, { row: 9, col: 1, input: 'Norway' }])
  assert.equal(suggestion(tie.get(1), 8, 'No'), 'Norway')
  assert.equal(suggestion(tie.get(1), 2, 'No'), 'North')
})

test('nothing for formulas, numbers, chips, a full match or no match', () => {
  assert.equal(suggestion(texts.get(1), 10, '='), null)
  assert.equal(suggestion(texts.get(1), 10, '12'), null)
  assert.equal(suggestion(texts.get(1), 10, '@'), null)
  assert.equal(suggestion(texts.get(1), 10, 'Banana'), null)
  assert.equal(suggestion(texts.get(1), 10, 'Cherry'), null)
  assert.equal(suggestion(texts.get(1), 10, ''), null)
  assert.equal(suggestion(undefined, 10, 'A'), null)
})

test('a number-like value is never offered, text starting with a digit is', () => {
  assert.equal(suggestion(texts.get(1), 10, '1'), null)
  assert.equal(suggestion(texts.get(1), 10, '12 b'), '12 boxes')
})

test('the cell being edited does not suggest itself', () => {
  assert.equal(suggestion(texts.get(1), 5, 'B'), null)
})
