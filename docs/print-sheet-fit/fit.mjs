// Integer tenths of a nanometre keep exact-fit checks consistent across units.
export const scales = { mm: 10_000_000, in: 254_000_000 };

export const stocks = {
  letter: [8.5 * scales.in, 11 * scales.in],
  legal: [8.5 * scales.in, 14 * scales.in],
  tabloid: [11 * scales.in, 17 * scales.in],
  a4: [210 * scales.mm, 297 * scales.mm],
  a3: [297 * scales.mm, 420 * scales.mm],
  '12x18': [12 * scales.in, 18 * scales.in],
  '13x19': [13 * scales.in, 19 * scales.in],
};

export function compareFits(spec, direction) {
  const { sheetW, sheetH, top, right, bottom, left, trimW, trimH, bleed, gapX, gapY } = spec;
  const usableW = sheetW - left - right;
  const usableH = sheetH - top - bottom;

  const grid = (trimW, trimH) => {
    const pieceW = trimW + 2 * bleed;
    const pieceH = trimH + 2 * bleed;
    const columns = Math.floor((usableW + gapX) / (pieceW + gapX));
    const rows = Math.floor((usableH + gapY) / (pieceH + gapY));
    const count = columns * rows;
    const occupiedW = count ? columns * pieceW + (columns - 1) * gapX : 0;
    const occupiedH = count ? rows * pieceH + (rows - 1) * gapY : 0;
    return { trimW, trimH, pieceW, pieceH, columns, rows, count, occupiedW, occupiedH };
  };

  const normal = grid(trimW, trimH);
  const rotated = grid(trimH, trimW);
  const chosen = direction === 'best' ? (rotated.count > normal.count ? 'rotated' : 'normal') : direction;
  return { usableW, usableH, normal, rotated, chosen, layout: chosen === 'rotated' ? rotated : normal };
}

export function quoteRun(count, { quantity, extra, rate, other, markup }) {
  const production = Math.ceil(quantity / count);
  const stock = production + extra;
  const spare = production * count - quantity;
  const sheetCost = stock * rate;
  const cost = sheetCost + other;
  // Currency is in cents, markup in hundredths of a percent. Round once, half up.
  const quote = Number((BigInt(cost) * BigInt(10_000 + markup) + 5_000n) / 10_000n);
  return { production, stock, spare, sheetCost, cost, quote };
}
