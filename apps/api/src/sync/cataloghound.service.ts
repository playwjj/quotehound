import { BadRequestException, ConflictException, Controller, Get, Inject, Injectable, Logger, Post, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/sessions';
import { freeSlug } from '../catalog/admin-catalog.controller';
import { toJson } from '../common/util';
import { DB, type Db } from '../db/database';
import { MediaService } from '../media/media.service';
import { SettingsService } from '../settings/settings.service';

/** The parts of CatalogHound's /v1 API this mirror reads (needs `catalog.read` only). */
interface RemotePage<T> { data: T[]; total: number; pageSize: number }
interface RemoteCategory { id: string; parentId: string | null; code: string; name: string; depth: number; position: number }
interface RemoteAttribute { code: string; name: string; unit: string | null; options: Array<{ code: string; label: string }> }
interface RemoteProduct {
  id: string;
  publishedVersion: number | null;
  prices?: Array<{ variantId: string; amount: string | null }>;
}
interface RemoteText { name?: string | null; description?: string | null; seoTitle?: string | null; seoDescription?: string | null }
interface RemoteSnapshot extends RemoteText {
  id: string;
  versionNo: number;
  code: string;
  name: string;
  category: { id: string } | null;
  translations?: Record<string, RemoteText>;
  attributes: Record<string, unknown>;
  variants: Array<{ id: string; sku: string; title: string; optionValues: Record<string, string>; weightGrams: number | null; position: number }>;
  media: Array<{ assetId: string; position: number; isPrimary: boolean; filename: string; mimeType: string; alt: string | null }>;
}

export interface SyncState {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  result: { updated: number; unchanged: number; hidden: number; warnings: string[] } | null;
}
const IDLE: SyncState = { running: false, startedAt: null, finishedAt: null, error: null, result: null };

/**
 * One-way, read-only mirror. Texts, images, attributes, variants and
 * categories follow the published version in CatalogHound; slug, MOQ,
 * visibility and customs data stay with the merchant here.
 */
@Injectable()
export class CatalogHoundSync {
  private readonly log = new Logger('CatalogHound');
  private running = false;

  constructor(@Inject(DB) private readonly db: Db, private readonly settings: SettingsService, private readonly media: MediaService) {}

  get configured(): boolean {
    return !!(process.env.CATALOGHOUND_URL && process.env.CATALOGHOUND_TOKEN);
  }

  async state(): Promise<SyncState & { configured: boolean }> {
    const saved = (await this.settings.read<SyncState>('cataloghound_sync')) ?? IDLE;
    // A saved `running` from a process that has since restarted is stale.
    return { ...saved, running: this.running, configured: this.configured };
  }

  /** Starts in the background; progress is read through state(). */
  start(): void {
    if (!this.configured) throw new BadRequestException('Set CATALOGHOUND_URL and CATALOGHOUND_TOKEN first');
    if (this.running) throw new ConflictException('A sync is already running');
    void this.run().catch(() => undefined);
  }

  async run(): Promise<SyncState> {
    if (this.running) throw new ConflictException('A sync is already running');
    this.running = true;
    const state: SyncState = { ...IDLE, running: true, startedAt: new Date().toISOString() };
    try {
      await this.settings.write('cataloghound_sync', state);
      state.result = await this.mirror();
    } catch (e) {
      state.error = (e as Error).message;
      this.log.error(`Sync failed: ${state.error}`);
    } finally {
      this.running = false;
      state.running = false;
      state.finishedAt = new Date().toISOString();
      await this.settings.write('cataloghound_sync', state);
    }
    return state;
  }

  private async request(path: string): Promise<Response> {
    const base = process.env.CATALOGHOUND_URL!.replace(/\/+$/, '').replace(/\/v1$/, '');
    const res = await fetch(`${base}/v1${path}`, {
      headers: { Authorization: `Bearer ${process.env.CATALOGHOUND_TOKEN}` },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`CatalogHound answered ${res.status} for ${path.split('?')[0]}`);
    return res;
  }

  private async json<T>(path: string): Promise<T> {
    return (await this.request(path)).json() as Promise<T>;
  }

  private async all<T extends { id?: string }>(path: string): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; ; page++) {
      const r = await this.json<RemotePage<T>>(`${path}${path.includes('?') ? '&' : '?'}page=${page}&pageSize=200`);
      out.push(...r.data);
      if (!r.data.length || page * 200 >= r.total) break;
    }
    return out;
  }

  private async mirror(): Promise<NonNullable<SyncState['result']>> {
    const site = await this.settings.site();
    const { defaultLocale } = await this.json<{ defaultLocale?: string }>('/settings');
    const categories = await this.mirrorCategories();
    const attributes = new Map((await this.all<RemoteAttribute & { id: string }>('/attributes')).map((a) => [a.code, a]));
    const products = await this.all<RemoteProduct>(`/products?status=published&sort=createdAt&withPrices=true&priceCurrency=${site.currency}`);
    const known = new Map(
      (await this.db.selectFrom('products').select(['id', 'external_id', 'external_version']).where('external_id', 'is not', null).execute()).map((p) => [p.external_id!, p]),
    );
    const result = { updated: 0, unchanged: 0, hidden: 0, warnings: [] as string[] };
    for (const remote of products) {
      if (!remote.publishedVersion) continue;
      const local = known.get(remote.id);
      if (local?.external_version === remote.publishedVersion) result.unchanged++;
      else {
        const snap = await this.json<RemoteSnapshot>(`/products/${remote.id}/published`);
        await this.mirrorProduct(snap, local?.id ?? null, local?.external_version ?? null, { categories, attributes, defaultLocale: defaultLocale ?? 'en', warnings: result.warnings });
        result.updated++;
      }
      await this.mirrorPrices(remote); // prices are live in CatalogHound, not versioned
    }
    // Reached only when every page loaded, so an outage never hides the catalog.
    const live = new Set(products.map((p) => p.id));
    for (const [externalId, p] of known) {
      if (live.has(externalId) || p.external_version === null) continue;
      await this.db.updateTable('products').set({ status: 'hidden', external_version: null }).where('id', '=', p.id).execute();
      result.hidden++;
    }
    return result;
  }

  private async mirrorCategories(): Promise<Map<string, number>> {
    const remote = (await this.all<RemoteCategory>('/categories')).sort((a, b) => a.depth - b.depth);
    const ids = new Map(
      (await this.db.selectFrom('categories').select(['id', 'external_id']).where('external_id', 'is not', null).execute()).map((c) => [c.external_id!, c.id]),
    );
    for (const c of remote) {
      const values = { name: c.name, parent_id: (c.parentId && ids.get(c.parentId)) || null, sort_order: c.position };
      const id = ids.get(c.id);
      if (id) await this.db.updateTable('categories').set(values).where('id', '=', id).execute();
      else {
        const slug = await freeSlug(this.db, 'categories', c.code || c.name);
        const r = await this.db.insertInto('categories').values({ ...values, slug, translations: null, external_id: c.id }).executeTakeFirstOrThrow();
        ids.set(c.id, Number(r.insertId));
      }
    }
    const live = new Set(remote.map((c) => c.id));
    const gone = [...ids].filter(([external]) => !live.has(external)).map(([, id]) => id);
    if (gone.length) await this.db.deleteFrom('categories').where('id', 'in', gone).execute();
    return ids;
  }

  private async mirrorProduct(
    snap: RemoteSnapshot,
    localId: number | null,
    localVersion: number | null,
    ctx: { categories: Map<string, number>; attributes: Map<string, RemoteAttribute>; defaultLocale: string; warnings: string[] },
  ): Promise<void> {
    // Images first: downloads are slow and must not hold a transaction open.
    const imageIds: number[] = [];
    for (const m of [...snap.media].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.position - b.position)) {
      try {
        const id = await this.image(m);
        if (!imageIds.includes(id)) imageIds.push(id);
      } catch (e) {
        ctx.warnings.push(`${snap.code}: image ${m.filename} skipped (${(e as Error).message})`);
      }
    }

    // Base columns are English when CatalogHound has English, else its main language.
    const main: RemoteText = { name: snap.name, description: snap.description, seoTitle: snap.seoTitle, seoDescription: snap.seoDescription };
    const byLang = (lang: string) => Object.entries(snap.translations ?? {}).find(([l]) => l.toLowerCase().split('-')[0] === lang)?.[1];
    const mainIsZh = ctx.defaultLocale.toLowerCase().startsWith('zh');
    const en = mainIsZh ? byLang('en') : main;
    const zh = mainIsZh ? main : byLang('zh');
    const text = {
      name: en?.name || snap.name,
      description: en?.description ?? snap.description ?? null,
      seo_title: en?.seoTitle ?? snap.seoTitle ?? null,
      seo_description: (en?.seoDescription ?? snap.seoDescription ?? null)?.slice(0, 512) ?? null,
      translations: toJson(zh ? { zh } : null),
    };
    const variants = snap.variants.length > 1 ? snap.variants : [];
    const weights = [...new Set(snap.variants.map((v) => v.weightGrams))];
    const values = {
      ...text,
      sku: snap.variants.length === 1 ? snap.variants[0]!.sku : snap.code,
      category_id: (snap.category && ctx.categories.get(snap.category.id)) || null,
      external_version: snap.versionNo,
    };

    await this.db.transaction().execute(async (trx) => {
      let id = localId;
      if (id) {
        // A product that had been withdrawn there (version null) comes back; one hidden by hand here stays hidden.
        await trx.updateTable('products').set({ ...values, ...(localVersion === null ? { status: 'published' as const } : {}) }).where('id', '=', id).execute();
      } else {
        const r = await trx
          .insertInto('products')
          .values({
            ...values, slug: await freeSlug(trx, 'products', text.name || snap.code), moq: 1, unit: 'pcs', base_price: null, price_visibility: 'inquiry', status: 'published',
            hs_code: null, origin_country: null, gross_weight_kg: null,
            net_weight_kg: weights.length === 1 && weights[0] ? (weights[0] / 1000).toFixed(4) : null, external_id: snap.id,
          })
          .executeTakeFirstOrThrow();
        id = Number(r.insertId);
      }
      await trx.deleteFrom('product_media').where('product_id', '=', id).execute();
      if (imageIds.length) await trx.insertInto('product_media').values(imageIds.map((media_id, sort_order) => ({ product_id: id, media_id, sort_order }))).execute();

      await trx.deleteFrom('product_attributes').where('product_id', '=', id).execute();
      for (const [code, raw] of Object.entries(snap.attributes)) {
        const def = ctx.attributes.get(code);
        const labels = attributeLabels(raw, def);
        if (!labels.length) continue;
        await trx
          .insertInto('attributes')
          .values({ code, name: def?.name ?? code, translations: null, sort_order: 0 })
          .onDuplicateKeyUpdate({ name: def?.name ?? code })
          .execute();
        const attr = await trx.selectFrom('attributes').select('id').where('code', '=', code).executeTakeFirstOrThrow();
        await trx.insertInto('product_attributes').values(labels.map((value) => ({ product_id: id, attribute_id: attr.id, value: value.slice(0, 255), translations: null }))).execute();
      }

      const existing = await trx.selectFrom('product_variants').select(['id', 'external_id']).where('product_id', '=', id).execute();
      const gone = existing.filter((v) => !variants.some((s) => s.id === v.external_id)).map((v) => v.id);
      if (gone.length) await trx.deleteFrom('product_variants').where('id', 'in', gone).execute();
      for (const v of variants) {
        const set = { sku: v.sku, name: v.title || Object.values(v.optionValues ?? {}).join(' / ') || v.sku, sort_order: v.position };
        const own = existing.find((e) => e.external_id === v.id);
        if (own) await trx.updateTable('product_variants').set(set).where('id', '=', own.id).execute();
        else await trx.insertInto('product_variants').values({ ...set, product_id: id, translations: null, base_price: null, external_id: v.id }).execute();
      }
    });
  }

  private async image(m: RemoteSnapshot['media'][number]): Promise<number> {
    const have = await this.db.selectFrom('media').select('id').where('external_id', '=', m.assetId).executeTakeFirst();
    if (have) return have.id;
    const res = await this.request(`/media/${m.assetId}/file`);
    return this.media.addImage({ buffer: Buffer.from(await res.arrayBuffer()), originalname: m.filename }, m.alt, m.assetId);
  }

  /** Base prices follow CatalogHound where it has one; otherwise the merchant's own price stays. */
  private async mirrorPrices(remote: RemoteProduct): Promise<void> {
    const prices = (remote.prices ?? []).filter((p): p is { variantId: string; amount: string } => p.amount !== null);
    if (!prices.length) return;
    await this.db.updateTable('products').set({ base_price: prices[0]!.amount }).where('external_id', '=', remote.id).execute();
    for (const p of prices) await this.db.updateTable('product_variants').set({ base_price: p.amount }).where('external_id', '=', p.variantId).execute();
  }
}

/** Attribute value -> display strings: option labels, units, yes/no. */
export function attributeLabels(raw: unknown, def?: Pick<RemoteAttribute, 'unit' | 'options'>): string[] {
  if (raw === null || raw === undefined || raw === '') return [];
  if (Array.isArray(raw)) return raw.flatMap((v) => attributeLabels(v, def));
  if (typeof raw === 'boolean') return [raw ? 'Yes' : 'No'];
  if (typeof raw === 'object') {
    const { value, amount, unit } = raw as { value?: unknown; amount?: unknown; unit?: string };
    const n = value ?? amount;
    return n === undefined || n === null ? [] : [`${String(n)} ${unit ?? def?.unit ?? ''}`.trim()];
  }
  const label = def?.options?.find((o) => o.code === raw)?.label ?? String(raw);
  return [typeof raw === 'number' && def?.unit ? `${label} ${def.unit}` : label];
}

@Controller('api/admin/cataloghound')
@UseGuards(AdminGuard)
export class CatalogHoundController {
  constructor(private readonly sync: CatalogHoundSync) {}

  @Get()
  state() {
    return this.sync.state();
  }

  @Post('sync')
  start() {
    this.sync.start();
    return { ok: true };
  }
}
