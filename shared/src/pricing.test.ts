import assert from 'node:assert/strict';
import {
  aggregateListings,
  ahCutRate,
  applyCut,
  auctionatorList,
  bestContiguousWindow,
  formatCopper,
  formatCopperSigned,
  goldPerDay,
  guardTransientGaps,
  quantityAtOrBelow,
  rollingCostBasis,
  sellWallWarning,
  simulateCraft,
  walkOrderBook,
  type HeatCell,
} from './index.js';

function check(name: string, fn: () => void) {
  try {
    fn();
    console.log(`ok  ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

check('formats mixed gold', () => {
  assert.equal(formatCopper(148_250), '14g 82s 50c');
  assert.equal(formatCopper(500), '5s');
  assert.equal(formatCopper(0), '0c');
  assert.equal(formatCopper(-10_000), '-1g');
  assert.equal(formatCopperSigned(2500), '+25s');
});

check('auction house cuts', () => {
  assert.equal(ahCutRate('Alliance'), 0.05);
  assert.equal(ahCutRate('Horde'), 0.05);
  assert.equal(ahCutRate('Blackwater'), 0.15);
  assert.equal(applyCut(10_000, 'Alliance'), 9500);
  assert.equal(applyCut(10_000, 'Blackwater'), 8500);
  assert.equal(applyCut(10_000, 'Alliance', true), 10_000);
});

check('cheapest 15% weighted average ignores bait stacks', () => {
  const agg = aggregateListings([
    { itemId: 1, unitPrice: 100, quantity: 30 },
    { itemId: 1, unitPrice: 500, quantity: 170 },
  ]);
  assert.ok(agg);
  assert.equal(agg.minBuyout, 100);
  assert.equal(agg.p15Avg, 100);
  assert.equal(agg.totalQuantity, 200);
  assert.ok(agg.median > 100);
});

check('order book walks cumulative tiers and stretches when short', () => {
  const walked = walkOrderBook(
    [
      [100, 10],
      [200, 25],
    ],
    15,
  );
  assert.equal(walked.totalCost, 2000);
  assert.equal(walked.shortfall, 0);
  const short = walkOrderBook(
    [
      [100, 10],
      [200, 25],
    ],
    40,
  );
  assert.equal(short.totalCost, 4000 + 15 * 230);
});

check('craft simulator warns when scale clears the cheap stacks', () => {
  const result = simulateCraft(
    [
      {
        quantityPerCraft: 10,
        curve: [
          [100, 10],
          [1000, 500],
        ],
        flatUnit: null,
        marketUnit: 1000,
      },
    ],
    5,
  );
  assert.equal(result.perCraftAtOne, 1000);
  assert.ok(result.perCraft != null && result.perCraft > result.perCraftAtOne);
  assert.equal(result.spiked, true);
});

check('isolated zero and bait spikes are carried forward', () => {
  const hour = 3_600_000;
  const guarded = guardTransientGaps([
    { ts: 0, min: 100, p15: 120, median: 140, quantity: 50, listings: 4, curve: [[120, 50]] },
    { ts: hour, min: 9000, p15: 9000, median: 9000, quantity: 0, listings: 0, curve: [] },
    { ts: hour * 2, min: 110, p15: 130, median: 150, quantity: 48, listings: 4, curve: [[130, 48]] },
    { ts: hour * 3, min: 100, p15: 120, median: 140, quantity: 40, listings: 4, curve: [] },
    { ts: hour * 4, min: 5000, p15: 5000, median: 5000, quantity: 1, listings: 1, curve: [[5000, 1]] },
    { ts: hour * 5, min: 100, p15: 125, median: 140, quantity: 42, listings: 4, curve: [] },
  ]);
  assert.equal(guarded[1].lowConfidence, true);
  assert.equal(guarded[1].p15, 120);
  assert.equal(guarded[4].lowConfidence, true);
  assert.equal(guarded[4].p15, 120);
});

check('best buy is the cheap healthy block and best sell is the rich one', () => {
  const cells: HeatCell[] = [];
  for (let dow = 0; dow < 7; dow += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const cheap = dow === 0 && hour >= 10 && hour <= 12;
      const rich = dow === 2 && hour >= 18 && hour <= 20;
      const dead = dow === 0 && hour === 3;
      cells.push({
        dow,
        hour,
        avg: dead ? 1 : cheap ? 100 : rich ? 500 : 220,
        samples: 4,
        avgQuantity: dead ? 0 : 40,
      });
    }
  }
  const buy = bestContiguousWindow(cells, 'low');
  const sell = bestContiguousWindow(cells, 'high');
  assert.ok(buy);
  assert.equal(buy.dow, 0);
  assert.equal(buy.hour, 10);
  assert.equal(buy.length, 3);
  assert.equal(buy.label, 'Sun 10 AM–12 PM');
  assert.ok(sell);
  assert.equal(sell.dow, 2);
  assert.equal(sell.hour, 18);
  assert.equal(sell.length, 3);
  assert.match(sell.label, /^Tue 6–8 PM$/);
});

check('sell wall and cooldown gold per day', () => {
  assert.equal(sellWallWarning(300, 100), true);
  assert.equal(sellWallWarning(200, 100), false);
  assert.equal(quantityAtOrBelow([[100, 40], [500, 100]], 500, 400, 150), 40);
  assert.equal(quantityAtOrBelow([[100, 40]], 80, 400, 150), 400);
  const perDay = goldPerDay(47_000, 47);
  assert.ok(perDay != null && Math.round(perDay) === 24_000);
});

check('rolling cost basis', () => {
  const basis = rollingCostBasis([
    { entryType: 'BUY_MAT', quantity: 10, unitPriceCopper: 100, timestamp: 1 },
    { entryType: 'BUY_MAT', quantity: 10, unitPriceCopper: 300, timestamp: 2 },
    { entryType: 'SELL_CRAFT', quantity: 5, unitPriceCopper: 500, timestamp: 3 },
  ]);
  assert.equal(basis.quantity, 15);
  assert.equal(basis.basis, 200);
});

check('auctionator import string', () => {
  assert.equal(auctionatorList(['Dreamfoil', 'Dreamfoil', 'Black Lotus']), '^"ForeverCraft Buy List";Dreamfoil;;Black Lotus;;');
});

console.log('All pricing tests passed.');
