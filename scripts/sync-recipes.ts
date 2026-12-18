import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const seedFile = path.join(root, 'data', 'forever-recipes-seed.json');
export const catalogFile = path.join(root, 'data', 'recipes-catalog.json');

const USER_AGENT = 'ForeverCraft/1.0';
const NAMESPACE = 'static-forever-us';
const MIN_SKILL = 200;
const CATALOG_REVISION = 2;
const CATALOG_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PROFESSIONS = ['Alchemy', 'Blacksmithing', 'Cooking', 'Enchanting', 'Engineering', 'Leatherworking', 'Tailoring'];
const SKILL_LINES = new Set([164, 165, 171, 185, 197, 202, 333]);

const QUALITY: Record<string, number> = {
  POOR: 0,
  COMMON: 1,
  UNCOMMON: 2,
  RARE: 3,
  EPIC: 4,
  LEGENDARY: 5,
  ARTIFACT: 6,
  HEIRLOOM: 7,
};

interface Reagent {
  itemId: number;
  quantity: number;
}

interface CatalogRecipe {
  recipeId: number;
  name: string;
  profession: string;
  outputItemId: number;
  outputQuantity: number;
  reagents: Reagent[];
  cooldownHours?: number;
  cooldownGroup?: string;
  stationReq?: string;
  notes?: string;
  skill?: number;
}

interface CatalogItem {
  itemId: number;
  name: string;
  quality: number;
  category?: string;
  pattern?: string;
  baseCopper?: number;
  baseQty?: number;
  vendorPriceCopper?: number;
  isVendorItem?: boolean;
}

interface Candidate {
  recipeId: number;
  name: string;
  profession: string;
  tierMin: number;
  tierMax: number;
}

interface ApiItem {
  name: string;
  quality: number;
  bound: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadEnvFile(): void {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, '');
  }
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text.slice(0, 400) };
  }
}

async function blizzardToken(): Promise<string> {
  const clientId = process.env.BLIZZARD_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.BLIZZARD_CLIENT_SECRET?.trim() ?? '';
  if (!clientId || !clientSecret) throw new Error('Set BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET.');
  const res = await fetch('https://oauth.battle.net/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': USER_AGENT,
    },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  const json = await readJson(res);
  if (!res.ok || !isRecord(json) || typeof json.access_token !== 'string') {
    throw new Error('Battle.net rejected the client credentials.');
  }
  return json.access_token;
}

async function staticGet(token: string, pathName: string): Promise<{ status: number; json: unknown }> {
  const url = new URL(pathName, 'https://us.api.blizzard.com');
  url.searchParams.set('namespace', NAMESPACE);
  url.searchParams.set('locale', 'en_US');
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT } });
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await delay(1000 * (attempt + 1));
      continue;
    }
    return { status: res.status, json: res.status === 304 ? null : await readJson(res) };
  }
  throw new Error(`Blizzard static API did not respond for ${pathName}.`);
}

async function pool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  if (!items.length) return;
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      await worker(item);
    }
  });
  await Promise.all(runners);
}

/**
 * Forever's SkillLineAbility rows leave MinSkillLineRank at 1 for endgame crafts and
 * store the yellow threshold in TrivialSkillLineRankLow. A recipe that is still yellow
 * at 200 was learned at 200 or just under it, which is the endgame set. Rows that still
 * publish a real MinSkillLineRank (above 1) use that required skill instead.
 */
export function publishedSkill(minRank: number, trivialLow: number): number | null {
  if (minRank > 1) return minRank;
  if (trivialLow > 0) return trivialLow;
  return null;
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') cell += ch;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function skillKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

async function foreverBuild(): Promise<string> {
  const builds = await fetch('https://wago.tools/api/builds', { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  const body = await readJson(builds);
  const latest = isRecord(body) && Array.isArray(body.wowf) ? body.wowf.find(isRecord) : null;
  const version = latest && typeof latest.version === 'string' ? latest.version : '';
  if (!builds.ok || !version) throw new Error('Could not find the current WoW: Forever client build for skill ranks.');
  return version;
}

async function loadSkillByName(): Promise<Map<string, number>> {
  const version = await foreverBuild();
  const headers = { 'User-Agent': USER_AGENT };
  const [abilityRes, nameRes] = await Promise.all([
    fetch(`https://wago.tools/db2/SkillLineAbility/csv?build=${encodeURIComponent(version)}`, { headers }),
    fetch(`https://wago.tools/db2/SpellName/csv?build=${encodeURIComponent(version)}`, { headers }),
  ]);
  if (!abilityRes.ok) throw new Error(`Skill rank table returned HTTP ${abilityRes.status}.`);
  if (!nameRes.ok) throw new Error(`Spell name table returned HTTP ${nameRes.status}.`);
  const abilityRows = csvRows(await abilityRes.text());
  const header = abilityRows[0] ?? [];
  const col = (name: string) => header.indexOf(name);
  const spellCol = col('Spell');
  const lineCol = col('SkillLine');
  const minCol = col('MinSkillLineRank');
  const lowCol = col('TrivialSkillLineRankLow');
  if (spellCol < 0 || lineCol < 0 || minCol < 0 || lowCol < 0) {
    throw new Error('Skill rank table is missing Spell or skill columns.');
  }
  const bySpell = new Map<number, number>();
  for (const cells of abilityRows.slice(1)) {
    const line = Number(cells[lineCol]);
    if (!SKILL_LINES.has(line)) continue;
    const spell = Number(cells[spellCol]);
    const skill = publishedSkill(Number(cells[minCol]), Number(cells[lowCol]));
    if (!spell || skill == null) continue;
    const previous = bySpell.get(spell);
    if (previous == null || skill > previous) bySpell.set(spell, skill);
  }
  const byName = new Map<string, number>();
  for (const cells of csvRows(await nameRes.text()).slice(1)) {
    const skill = bySpell.get(Number(cells[0]));
    const name = cells[1];
    if (skill == null || !name) continue;
    const key = skillKey(name);
    const previous = byName.get(key);
    if (previous == null || skill > previous) byName.set(key, skill);
  }
  console.log(`Loaded ${byName.size} crafting recipe names from Forever build ${version}.`);
  return byName;
}

function namedId(value: unknown): { id: number; name: string } | null {
  if (!isRecord(value) || typeof value.id !== 'number') return null;
  return { id: value.id, name: typeof value.name === 'string' ? value.name : '' };
}

async function collectCandidates(token: string): Promise<Candidate[]> {
  const index = await staticGet(token, '/data/wow/profession/index');
  if (index.status !== 200 || !isRecord(index.json) || !Array.isArray(index.json.professions)) {
    throw new Error(`Profession index returned HTTP ${index.status}.`);
  }
  const wanted = new Map(PROFESSIONS.map((name) => [name.toLowerCase(), name]));
  const found = new Map<string, number>();
  for (const entry of index.json.professions) {
    const profession = namedId(entry);
    if (!profession) continue;
    const canonical = wanted.get(profession.name.trim().toLowerCase());
    if (canonical) found.set(canonical, profession.id);
  }
  const missing = PROFESSIONS.filter((name) => !found.has(name));
  if (missing.length) throw new Error(`Profession index is missing ${missing.join(', ')}.`);

  const candidates = new Map<number, Candidate>();
  for (const [profession, professionId] of found) {
    const detail = await staticGet(token, `/data/wow/profession/${professionId}`);
    if (detail.status !== 200 || !isRecord(detail.json) || !Array.isArray(detail.json.skill_tiers)) {
      throw new Error(`${profession} returned HTTP ${detail.status}.`);
    }
    for (const tierRef of detail.json.skill_tiers) {
      const tierId = namedId(tierRef)?.id;
      if (!tierId) continue;
      const tier = await staticGet(token, `/data/wow/profession/${professionId}/skill-tier/${tierId}`);
      if (tier.status !== 200 || !isRecord(tier.json)) {
        console.warn(`${profession} skill tier ${tierId} returned HTTP ${tier.status}.`);
        continue;
      }
      const tierMin = num(tier.json.minimum_skill_level);
      const tierMax = num(tier.json.maximum_skill_level);
      const tierName = typeof tier.json.name === 'string' ? tier.json.name : String(tierId);
      const categories = Array.isArray(tier.json.categories) ? tier.json.categories : [];
      let listed = 0;
      for (const category of categories) {
        if (!isRecord(category) || !Array.isArray(category.recipes)) continue;
        for (const recipeRef of category.recipes) {
          const recipe = namedId(recipeRef);
          if (!recipe) continue;
          listed += 1;
          const existing = candidates.get(recipe.id);
          if (existing && existing.tierMin >= tierMin) continue;
          candidates.set(recipe.id, { recipeId: recipe.id, name: recipe.name, profession, tierMin, tierMax });
        }
      }
      console.log(`${profession} ${tierName} ${tierMin}-${tierMax}: ${listed} recipes`);
    }
    console.log(`${profession}: ${[...candidates.values()].filter((row) => row.profession === profession).length} recipes listed.`);
  }
  return [...candidates.values()];
}

function keepCandidate(candidate: Candidate, skills: Map<string, number>): boolean {
  const skill = skills.get(skillKey(candidate.name));
  if (skill != null) return skill >= MIN_SKILL;
  return candidate.tierMin >= MIN_SKILL;
}

function qualityOf(item: Record<string, unknown>): number {
  const quality = isRecord(item.quality) ? item.quality : isRecord(item.preview_item) && isRecord(item.preview_item.quality) ? item.preview_item.quality : null;
  if (!quality) return 1;
  if (typeof quality.type === 'string' && quality.type in QUALITY) return QUALITY[quality.type];
  return num(quality.id, 1);
}

function isBoundOutput(item: Record<string, unknown>): boolean {
  const preview = isRecord(item.preview_item) ? item.preview_item : item;
  const binding = isRecord(preview.binding) ? preview.binding : null;
  if (!binding) return false;
  const type = typeof binding.type === 'string' ? binding.type : '';
  const name = typeof binding.name === 'string' ? binding.name : '';
  if (type === 'ON_ACQUIRE' || type === 'BNET_ACCOUNT' || type === 'WOW_ACCOUNT') return true;
  return /picked up|binds to account|account bound/i.test(name);
}

function reagentsOf(value: unknown, names: Map<number, string>): Reagent[] {
  if (!Array.isArray(value)) return [];
  const reagents: Reagent[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const reagent = namedId(entry.reagent);
    const quantity = Math.round(num(entry.quantity));
    if (!reagent || quantity <= 0) continue;
    if (reagent.name) names.set(reagent.id, reagent.name);
    reagents.push({ itemId: reagent.id, quantity });
  }
  return reagents;
}

function seedRecipes(raw: unknown): CatalogRecipe[] {
  if (!isRecord(raw) || !Array.isArray(raw.recipes)) return [];
  const recipes: CatalogRecipe[] = [];
  for (const entry of raw.recipes) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const recipeId = num(entry.recipeId);
    const outputItemId = num(entry.outputItemId);
    if (!recipeId || !outputItemId) continue;
    const recipe: CatalogRecipe = {
      recipeId,
      name: entry.name,
      profession: typeof entry.profession === 'string' ? entry.profession : 'Alchemy',
      outputItemId,
      outputQuantity: Math.max(1, num(entry.outputQuantity, 1)),
      reagents: reagentsOf(
        Array.isArray(entry.reagents)
          ? entry.reagents.map((reagent) =>
              isRecord(reagent) ? { reagent: { id: reagent.itemId }, quantity: reagent.quantity } : reagent,
            )
          : [],
        new Map(),
      ),
    };
    if (entry.cooldownHours != null) recipe.cooldownHours = num(entry.cooldownHours);
    if (typeof entry.cooldownGroup === 'string') recipe.cooldownGroup = entry.cooldownGroup;
    if (typeof entry.stationReq === 'string') recipe.stationReq = entry.stationReq;
    if (typeof entry.notes === 'string') recipe.notes = entry.notes;
    recipes.push(recipe);
  }
  return recipes;
}

function seedItems(raw: unknown): CatalogItem[] {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return [];
  const items: CatalogItem[] = [];
  for (const entry of raw.items) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const itemId = num(entry.itemId);
    if (!itemId) continue;
    const item: CatalogItem = { itemId, name: entry.name, quality: num(entry.quality, 1) };
    if (typeof entry.category === 'string') item.category = entry.category;
    if (typeof entry.pattern === 'string') item.pattern = entry.pattern;
    if (entry.baseCopper != null) item.baseCopper = num(entry.baseCopper);
    if (entry.baseQty != null) item.baseQty = num(entry.baseQty);
    if (entry.vendorPriceCopper != null) item.vendorPriceCopper = num(entry.vendorPriceCopper);
    if (entry.isVendorItem === true) item.isVendorItem = true;
    items.push(item);
  }
  return items;
}

function catalogIsFresh(): boolean {
  if (!fs.existsSync(catalogFile)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(catalogFile, 'utf8')) as unknown;
    if (!isRecord(raw) || num(raw.revision) < CATALOG_REVISION) return false;
    if (typeof raw.syncedAt === 'string') {
      const syncedAt = Date.parse(raw.syncedAt);
      return Number.isFinite(syncedAt) && Date.now() - syncedAt < CATALOG_MAX_AGE_MS;
    }
  } catch {
    return false;
  }
  return Date.now() - fs.statSync(catalogFile).mtimeMs < CATALOG_MAX_AGE_MS;
}

export async function ensureCatalog(): Promise<void> {
  if (catalogIsFresh()) return;
  const fallback = fs.existsSync(catalogFile);
  try {
    await syncRecipes();
  } catch (error) {
    if (fallback) {
      console.warn(`Recipe sync failed; using the catalog on disk. ${error instanceof Error ? error.message : error}`);
      return;
    }
    throw error;
  }
}

export async function syncRecipes(): Promise<void> {
  loadEnvFile();
  const token = await blizzardToken();
  const seedRaw = JSON.parse(fs.readFileSync(seedFile, 'utf8')) as unknown;
  const manualRecipes = seedRecipes(seedRaw);
  const manualItems = seedItems(seedRaw);
  const candidates = await collectCandidates(token);
  const skills = await loadSkillByName();
  const matched = candidates.filter((candidate) => skills.has(skillKey(candidate.name))).length;
  if (candidates.length >= 20 && matched / candidates.length < 0.2) {
    throw new Error(`Skill ranks matched ${matched} of ${candidates.length} recipe names. Refusing to drop the rest as low-level.`);
  }
  const selected = candidates.filter((candidate) => keepCandidate(candidate, skills));
  console.log(`Fetching ${selected.length} recipes at skill ${MIN_SKILL}+ (${candidates.length - selected.length} below ${MIN_SKILL} skipped).`);

  const names = new Map<number, string>();
  const qualityHint = new Map<number, number>();
  const apiRecipes: CatalogRecipe[] = [];
  let missing = 0;
  let unbound = 0;
  let bound = 0;
  let done = 0;
  await pool(selected, 8, async (candidate) => {
    try {
      const recipeRes = await staticGet(token, `/data/wow/recipe/${candidate.recipeId}`);
      if (recipeRes.status === 404) {
        missing += 1;
        return;
      }
      if (recipeRes.status !== 200 || !isRecord(recipeRes.json)) {
        console.warn(`Recipe ${candidate.recipeId} returned HTTP ${recipeRes.status}.`);
        missing += 1;
        return;
      }
      const crafted = namedId(recipeRes.json.crafted_item);
      if (!crafted) {
        unbound += 1;
        return;
      }
      if (crafted.name) names.set(crafted.id, crafted.name);
      const itemRes = await staticGet(token, `/data/wow/item/${crafted.id}`);
      if (itemRes.status !== 200 || !isRecord(itemRes.json)) {
        console.warn(`Item ${crafted.id} returned HTTP ${itemRes.status}.`);
        missing += 1;
        return;
      }
      if (isBoundOutput(itemRes.json)) {
        bound += 1;
        return;
      }
      const name = typeof recipeRes.json.name === 'string' && recipeRes.json.name ? recipeRes.json.name : crafted.name;
      const quantity = isRecord(recipeRes.json.crafted_quantity) ? num(recipeRes.json.crafted_quantity.value, 1) : 1;
      const skill = skills.get(skillKey(candidate.name));
      const itemName = typeof itemRes.json.name === 'string' && itemRes.json.name ? itemRes.json.name : name;
      if (itemName) names.set(crafted.id, itemName);
      qualityHint.set(crafted.id, qualityOf(itemRes.json));
      const recipe: CatalogRecipe = {
        recipeId: candidate.recipeId,
        name: name || `Recipe ${candidate.recipeId}`,
        profession: candidate.profession,
        outputItemId: crafted.id,
        outputQuantity: Math.max(1, quantity),
        reagents: reagentsOf(recipeRes.json.reagents, names),
      };
      const required = skill ?? (candidate.tierMin >= MIN_SKILL ? candidate.tierMin : null);
      if (required != null) recipe.skill = required;
      apiRecipes.push(recipe);
    } finally {
      done += 1;
      if (done % 100 === 0 || done === selected.length) console.log(`Recipes ${done}/${selected.length}`);
    }
  });

  const byOutput = new Map<number, CatalogRecipe>();
  for (const recipe of apiRecipes) {
    const current = byOutput.get(recipe.outputItemId);
    if (!current || (recipe.skill ?? 0) >= (current.skill ?? 0)) byOutput.set(recipe.outputItemId, recipe);
  }
  const covered = new Set<number>();
  const merged: CatalogRecipe[] = [];
  for (const recipe of manualRecipes) {
    if (byOutput.has(recipe.outputItemId)) covered.add(recipe.outputItemId);
    merged.push(recipe);
  }
  for (const recipe of byOutput.values()) {
    if (!covered.has(recipe.outputItemId)) merged.push(recipe);
  }
  merged.sort((a, b) => a.profession.localeCompare(b.profession) || a.name.localeCompare(b.name) || a.recipeId - b.recipeId);

  const items = new Map<number, CatalogItem>();
  for (const item of manualItems) items.set(item.itemId, item);
  const ensureItem = (itemId: number) => {
    if (items.has(itemId)) return;
    items.set(itemId, {
      itemId,
      name: names.get(itemId) || `Item ${itemId}`,
      quality: qualityHint.get(itemId) ?? 1,
    });
  };
  for (const recipe of merged) {
    ensureItem(recipe.outputItemId);
    for (const reagent of recipe.reagents) ensureItem(reagent.itemId);
  }

  const catalog = {
    syncedAt: new Date().toISOString(),
    revision: CATALOG_REVISION,
    source: NAMESPACE,
    about: 'Generated by scripts/sync-recipes.ts. Seed recipes override the API on the same output item so vendor prices, cooldowns, and Forever-only crafts stay put.',
    items: [...items.values()].sort((a, b) => a.itemId - b.itemId),
    recipes: merged.map(({ skill: _skill, ...recipe }) => recipe),
  };
  const tmp = `${catalogFile}.tmp`;
  fs.mkdirSync(path.dirname(catalogFile), { recursive: true });
  fs.writeFileSync(tmp, `${JSON.stringify(catalog, null, 2)}\n`);
  fs.rmSync(catalogFile, { force: true });
  fs.renameSync(tmp, catalogFile);
  console.log(
    `Wrote ${merged.length} recipes (${byOutput.size - covered.size} from Blizzard, ${manualRecipes.length} from the seed; ${bound} bind-on-pickup skipped, ${unbound} without an item skipped, ${missing} missing).`,
  );
}

const entry = process.argv[1]?.replace(/\\/g, '/') ?? '';
if (entry.endsWith('/sync-recipes.ts') || entry.endsWith('/sync-recipes.js')) {
  syncRecipes().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
