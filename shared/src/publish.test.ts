import assert from 'node:assert/strict';
import { expandHeat, publishMarket, showMetric, shoppingFromMaterials, type AppBundle, type MetricTuple } from './index.js';

function check(name: string, fn: () => void) {
  try {
    fn();
    console.log(`ok  ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

check('showMetric keeps net and rebuilds gross', () => {
  const tuple: MetricTuple = [1000, 400, 1500, 800, 500, 0, 1, 1];
  const net = showMetric(tuple, ['Sat 5:30 PM', 'Sun 6:00 PM'], false, 0.05);
  assert.equal(net.liveNetProfit, 400);
  assert.equal(net.splitNet, 500);
  assert.equal(net.bestBuyLabel, 'Sat 5:30 PM');
  assert.equal(net.sellWall, true);
  const gross = showMetric(tuple, ['Sat 5:30 PM', 'Sun 6:00 PM'], true, 0.05);
  assert.equal(gross.liveNetProfit, 500);
  assert.equal(gross.splitNet, Math.round((800 + 500) / 0.95) - 800);
});

check('expandHeat fills a week', () => {
  const cells = expandHeat([[1, 5, 1200, 3, 8]]);
  assert.equal(cells.length, 168);
  assert.equal(cells[1 * 24 + 5].avg, 1200);
  assert.equal(cells[0].avg, null);
});

check('publishMarket precomputes every lookback', () => {
  const now = Date.now();
  const points: number[][] = [];
  for (let i = 80; i >= 0; i -= 1) {
    const ts = now - i * 3_600_000;
    const hour = new Date(ts).getUTCHours();
    const price = 10_000 + (hour < 6 ? -2_000 : hour >= 18 ? 3_000 : 0);
    points.push([ts, price, price + 100, price + 200, 20, 4]);
  }
  const bundle: AppBundle = {
    generatedAt: now,
    umbral: false,
    items: {
      '1': { name: 'Herb', quality: 1, vendor: null, isVendor: false },
      '2': { name: 'Flask', quality: 2, vendor: null, isVendor: false },
    },
    recipes: [
      {
        recipeId: 42,
        name: 'Flask',
        profession: 'Alchemy',
        notes: null,
        outputItemId: 2,
        outputQuantity: 1,
        cooldownHours: null,
        cooldownGroup: null,
        stationReq: null,
        reagents: [{ itemId: 1, quantity: 2 }],
      },
    ],
    markets: [],
  };
  const market = {
    key: 'us-1-110',
    region: 'us',
    rulesetId: 1,
    rulesetName: 'PvP',
    houseId: 110,
    houseName: 'Alliance',
    faction: 'Alliance',
    lastSyncedAt: now,
    series: {
      '1': { points, curve: [[10_000, 40]] },
      '2': { points, curve: [[12_000, 10]] },
    },
  };
  const published = publishMarket(bundle, market, 'UTC');
  assert.equal(published.rows.length, 1);
  assert.equal(published.rows[0][12].length, 4);
  assert.equal(published.modes.min.length, 1);
  assert.equal(published.modes.min[0].length, 4);
  assert.ok(published.rows[0][12][3]);
  const file = published.recipes.get(42);
  assert.ok(file);
  assert.ok(file.series.p15.length > 10);
  assert.equal(file.views.p15['14d'].reagentSpark[0].length > 0, true);
  assert.equal(file.views.min['7d'].buyHeat.length > 0, true);
  const shop = shoppingFromMaterials(
    published.materials,
    [{ recipeId: 42, name: 'Flask', profession: 'Alchemy', outputName: 'Flask', targetCraftQty: 2 }],
    'p15',
    '14d',
    {},
  );
  assert.equal(shop.reagents[0]?.totalQty, 4);
  assert.equal(shop.lines[0]?.name, 'Flask');
});
