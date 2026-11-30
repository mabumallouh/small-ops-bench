import assert from 'node:assert/strict';
import test from 'node:test';
import {compareFits, quoteRun, scales, stocks} from './docs/print-sheet-fit/fit.mjs';

test('print sheet dimensions and bleed leave an exact three-piece fit without a trailing gutter', () => {
  const dimensions = {sheetW: 108, sheetH: 35, top: 0, right: 0, bottom: 0, left: 0,
    trimW: 28, trimH: 33, bleed: 1, gapX: 9, gapY: 3};
  assert.equal(compareFits(dimensions, 'normal').layout.count, 3);
  assert.equal(compareFits({...dimensions, sheetW: 107}, 'normal').layout.count, 2);
  assert.equal(compareFits({...dimensions, sheetH: 34}, 'normal').layout.count, 0);
});

test('print example matches stock, labor allowance and one rounding step', () => {
  const inUnits = n => n * scales.in;
  const [sheetW, sheetH] = stocks.letter;
  const result = compareFits({sheetW, sheetH, top: inUnits(.25), right: inUnits(.25), bottom: inUnits(.25), left: inUnits(.25),
    trimW: inUnits(3.5), trimH: inUnits(2), bleed: inUnits(.125), gapX: inUnits(.125), gapY: inUnits(.125)}, 'best');
  assert.equal(result.layout.count, 8);
  const quote = quoteRun(result.layout.count, {quantity: 250, extra: 3, rate: 42, other: 1800, markup: 3000});
  assert.deepEqual(quote, {production: 32, stock: 35, spare: 6, sheetCost: 1470, cost: 3270, quote: 4251});
});
