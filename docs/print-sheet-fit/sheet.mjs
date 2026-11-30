import { compareFits, quoteRun, scales, stocks } from './fit.mjs';

const byId = (id) => document.getElementById(id);
const form = byId('job');
const unitField = byId('unit');
const stockField = byId('stock');
const download = byId('download');
const status = byId('status');
const lengths = {
  sheetW: 'Sheet width', sheetH: 'Sheet height', top: 'Top margin', right: 'Right margin',
  bottom: 'Bottom margin', left: 'Left margin', trimW: 'Trim width', trimH: 'Trim height',
  bleed: 'Bleed', gapX: 'Horizontal gutter', gapY: 'Vertical gutter',
};
const physicalValues = new Map();
const integer = new Intl.NumberFormat('en');
const count = (value) => integer.format(value);
const names = { normal: 'As entered', rotated: 'Rotated 90°' };
const maximumLength = 10_000 * scales.mm;
let unit = 'in';
let jobSummary = '';

function displayLength(value) {
  return (value / scales[unit]).toFixed(10).replace(/\.?0+$/, '');
}

function physicalValue(id) {
  const field = byId(id);
  const cached = physicalValues.get(id);
  if (cached?.text === field.value) return cached.value;
  return Math.round(field.valueAsNumber * scales[unit]);
}

function writeLength(id, value) {
  const field = byId(id);
  field.value = displayLength(value);
  physicalValues.set(id, { text: field.value, value });
}

function applyUnits() {
  document.querySelectorAll('.unit').forEach((label) => { label.textContent = `(${unit})`; });
  for (const id of ['top', 'right', 'bottom', 'left']) {
    byId(id).setAttribute('aria-label', `${lengths[id]} (${unit})`);
  }
}

function applyStock() {
  if (stockField.value === 'custom') return;
  const [width, height] = stocks[stockField.value];
  writeLength('sheetW', width);
  writeLength('sheetH', height);
}

function invalid(fields, message) {
  for (const id of fields) byId(id).setAttribute('aria-invalid', 'true');
  return { error: message };
}

function readSpec() {
  const spec = {};
  for (const [id, label] of Object.entries(lengths)) {
    const value = physicalValue(id);
    const minimum = ['sheetW', 'sheetH', 'trimW', 'trimH'].includes(id) ? scales.mm / 100 : 0;
    if (!Number.isFinite(value) || byId(id).valueAsNumber < 0 || value < minimum || value > maximumLength) {
      const lower = minimum ? `at least ${displayLength(minimum)} ${unit}` : 'zero or greater';
      return invalid([id], `${label} must be ${lower} and at most ${displayLength(maximumLength)} ${unit}.`);
    }
    spec[id] = value;
  }
  if (spec.left + spec.right >= spec.sheetW) {
    return invalid(['left', 'right'], 'Left and right margins together must be smaller than the sheet width.');
  }
  if (spec.top + spec.bottom >= spec.sheetH) {
    return invalid(['top', 'bottom'], 'Top and bottom margins together must be smaller than the sheet height.');
  }
  return spec;
}

function readPricing() {
  const price = { currency: byId('currency').value };
  for (const [id, label] of Object.entries({
    quantity: 'Pieces ordered', extra: 'Extra stock sheets', rate: 'Cost per stock sheet',
    other: 'Other job costs', markup: 'Markup',
  })) {
    const field = byId(id);
    const value = field.valueAsNumber;
    if (!field.validity.valid || !Number.isFinite(value)) {
      const precision = field.step === '1' ? 'a whole number' : 'a number with at most two decimal places';
      return invalid([id], `${label} must be ${precision} from ${count(Number(field.min))} to ${count(Number(field.max))}.`);
    }
    price[id] = Math.round(value * (field.step === '1' ? 1 : 100));
  }
  return price;
}

function svgElement(name, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function dimensions(width, height) {
  return `${displayLength(width)} × ${displayLength(height)} ${unit}`;
}

function renderPreview(spec, fit) {
  const { sheetW, sheetH, top, left, gapX, gapY, bleed } = spec;
  const { layout, usableW, usableH } = fit;
  const scale = 1000 / Math.max(sheetW, sheetH);
  const svg = svgElement('svg', {
    viewBox: `-12 -12 ${sheetW * scale + 24} ${sheetH * scale + 24}`,
    'aria-hidden': 'true', focusable: 'false',
  });
  const rectangle = (x, y, width, height, className) => {
    svg.append(svgElement('rect', {
      x: x * scale, y: y * scale, width: width * scale, height: height * scale, class: className,
    }));
  };
  rectangle(0, 0, sheetW, sheetH, 'sheet-edge');
  rectangle(left, top, usableW, usableH, 'usable-edge');
  let note = 'No pieces fit in the selected direction.';
  if (layout.count > 500) {
    rectangle(left, top, layout.occupiedW, layout.occupiedH, 'bleed-box');
    note = 'Dense grid: shaded area shows the grid footprint only.';
  } else if (layout.count) {
    for (let row = 0; row < layout.rows; row++) {
      for (let col = 0; col < layout.columns; col++) {
        const x = left + col * (layout.pieceW + gapX);
        const y = top + row * (layout.pieceH + gapY);
        if (bleed) rectangle(x, y, layout.pieceW, layout.pieceH, 'bleed-box');
        rectangle(x + bleed, y + bleed, layout.trimW, layout.trimH, 'trim-box');
      }
    }
    note = bleed ? 'Trim shown inside each bleed outline.' : 'Trim shown; bleed is zero.';
  }
  byId('preview').replaceChildren(svg);
  byId('preview-caption').textContent = `${dimensions(sheetW, sheetH)} sheet · ${names[fit.chosen]}. ${note}`;
}

function renderDetails(id, entries) {
  byId(id).replaceChildren(...entries.map(([key, value]) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = key;
    detail.textContent = value;
    row.append(term, detail);
    return row;
  }));
}

function renderGrid(fit) {
  for (const id of ['normal', 'rotated']) {
    const row = byId(`${id}-row`);
    const grid = fit[id];
    row.querySelector('.selected').hidden = fit.chosen !== id;
    row.cells[1].textContent = `${count(grid.columns)} × ${count(grid.rows)}`;
    row.cells[2].textContent = count(grid.count);
  }
}

function layoutDetails(spec, fit) {
  const { layout, usableW, usableH } = fit;
  const details = [
    ['Usable area', dimensions(usableW, usableH)],
    ['Piece incl. bleed (as laid out)', dimensions(layout.pieceW, layout.pieceH)],
  ];
  if (layout.count) {
    const share = (layout.count * spec.trimW * spec.trimH) / (spec.sheetW * spec.sheetH);
    const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
    details.push(
      ['Full grid footprint', dimensions(layout.occupiedW, layout.occupiedH)],
      ['Unused usable width × height', dimensions(usableW - layout.occupiedW, usableH - layout.occupiedH)],
      ['Sheet area in finished trim', share < 0.0005 ? '<0.1%' : percent.format(share)],
    );
  }
  return details;
}

function buildSummary(spec, fit, layoutRows, pricingRows, note) {
  const selectedStock = stockField.selectedOptions[0].textContent;
  const gridLine = (id) => `${names[id]}: ${count(fit[id].columns)} × ${count(fit[id].rows)} = ${count(fit[id].count)} pieces per sheet`;
  const lines = (rows) => rows.map(([label, value]) => `${label}: ${value}`);
  return [
    'PRINT SHEET FIT | JOB SUMMARY',
    '',
    'INPUTS',
    `Parent sheet: ${selectedStock} · ${dimensions(spec.sheetW, spec.sheetH)}`,
    `Finished trim: ${dimensions(spec.trimW, spec.trimH)}`,
    `Edge margins (top/right/bottom/left): ${[spec.top, spec.right, spec.bottom, spec.left].map(displayLength).join(' / ')} ${unit}`,
    `Bleed per edge: ${displayLength(spec.bleed)} ${unit}`,
    `Clear gutter (horizontal × vertical): ${dimensions(spec.gapX, spec.gapY)}`,
    '',
    'GRID COMPARISON',
    gridLine('normal'), gridLine('rotated'),
    `Used: ${names[fit.chosen]} (${byId('direction').selectedOptions[0].textContent} setting)`,
    ...lines(layoutRows),
    '',
    'RUN & QUOTE',
    ...lines(pricingRows),
    ...(note ? [note] : []),
    '',
    'One uniform grid in a rectangular usable area, anchored at its top-left. No mixed directions, pre-cut stock alignment or registration zones.',
    'Gutters are measured between bleed edges. Extra stock is charged but adds no planned pieces. Tax and shipping are excluded unless entered in other costs.',
    'Planning estimate only; use the measured work area and confirmed finishing constraints for the final job.',
    '',
  ].join('\r\n');
}

function setStatus(message) {
  if (status.textContent !== message) status.textContent = message;
}

function update() {
  form.querySelectorAll('[aria-invalid]').forEach((field) => field.removeAttribute('aria-invalid'));
  jobSummary = '';
  download.disabled = true;
  const spec = readSpec();
  const result = byId('layout-result');
  result.hidden = Boolean(spec.error);
  if (spec.error) {
    setStatus(spec.error);
    return;
  }

  const fit = compareFits(spec, byId('direction').value);
  const pricing = readPricing();
  const perSheet = fit.layout.count;
  const estimate = !pricing.error && perSheet ? quoteRun(perSheet, pricing) : null;
  const layoutRows = layoutDetails(spec, fit);
  const pricingRows = [];
  const noFit = fit.normal.count || fit.rotated.count
    ? 'No pieces fit in the selected direction. The comparison shows the other grid.'
    : 'No pieces fit in either direction. Check sheet size, margins, trim and bleed.';
  const note = [!perSheet ? noFit : '', pricing.error].filter(Boolean).join(' ');
  setStatus(note);
  byId('yield').textContent = count(perSheet);
  byId('stock-count').textContent = estimate ? count(estimate.stock) : '—';
  byId('quote-total').textContent = '—';
  renderPreview(spec, fit);
  renderGrid(fit);
  renderDetails('layout-details', layoutRows);

  if (!pricing.error) {
    const moneyFormat = new Intl.NumberFormat('en', { style: 'currency', currency: pricing.currency, currencyDisplay: 'code' });
    const money = (cents) => moneyFormat.format(cents / 100);
    pricingRows.push(
      ['Pieces ordered', count(pricing.quantity)],
      ['Extra stock / setup', count(pricing.extra)],
      ['Cost per stock sheet', money(pricing.rate)],
      ['Other job costs', money(pricing.other)],
      ['Markup on cost', `${pricing.markup / 100}%`],
    );
    if (estimate) {
      const unitMoney = new Intl.NumberFormat('en', {
        style: 'currency', currency: pricing.currency, currencyDisplay: 'code', maximumFractionDigits: 4,
      });
      byId('quote-total').textContent = money(estimate.quote);
      pricingRows.push(
        ['Production sheets', count(estimate.production)],
        ['Total stock sheets', count(estimate.stock)],
        ['Surplus slots on production sheets', count(estimate.spare)],
        ['Total stock cost', money(estimate.sheetCost)],
        ['Cost before markup', money(estimate.cost)],
        ['Quote estimate', money(estimate.quote)],
        ['Quote per ordered piece (approx.)', unitMoney.format(estimate.quote / 100 / pricing.quantity)],
      );
    }
  }

  byId('quote-details').hidden = !estimate;
  renderDetails('quote-details', pricingRows);
  if (!pricing.error) {
    jobSummary = buildSummary(spec, fit, layoutRows, pricingRows, note);
    download.disabled = false;
  }
}

form.addEventListener('submit', (event) => event.preventDefault());
form.addEventListener('input', ({ target }) => {
  if (target === unitField) {
    const snapshot = Object.keys(lengths).map((id) => [id, physicalValue(id)]);
    unit = unitField.value;
    for (const [id, value] of snapshot) {
      if (Number.isSafeInteger(value)) writeLength(id, value);
    }
    applyUnits();
  } else if (target === stockField) {
    applyStock();
  } else if (Object.hasOwn(lengths, target.id)) {
    physicalValues.delete(target.id);
    if (target.id === 'sheetW' || target.id === 'sheetH') stockField.value = 'custom';
  }
  update();
});

byId('example').addEventListener('click', () => {
  form.reset();
  physicalValues.clear();
  unit = unitField.value;
  applyUnits();
  applyStock();
  update();
});

download.addEventListener('click', () => {
  if (!jobSummary) return;
  const url = URL.createObjectURL(new Blob([jobSummary], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'print-sheet-fit-job.txt';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

unit = unitField.value;
applyUnits();
byId('example').disabled = false;
update();
