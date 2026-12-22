import { Body, Controller, Delete, Get, Inject, NotFoundException, Param, ParseIntPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { ContentPage, LocalizedText, Page, Post as BlogPost, PostSummary } from '@quotehound/shared';
import { AdminGuard } from '../auth/sessions';
import { freeSlug } from '../catalog/admin-catalog.controller';
import { plainText, renderContent } from '../common/render';
import { f, zod } from '../common/http';
import { asLocale, localText, parseJson } from '../common/util';
import { DB, type Db } from '../db/database';
import { MediaService } from '../media/media.service';

const status = z.enum(['draft', 'published']);
const title = f.localized(255).refine((t) => !!(t.en || t.zh), 'is required in at least one language');
const PageBody = z.object({ slug: f.slug.optional(), title, body: f.localized(100_000), seoDescription: f.localized(512), status });
const PostBody = z.object({
  slug: f.slug.optional(), title, excerpt: f.localized(1000), body: f.localized(100_000), status,
  coverId: f.id.nullish().transform((v) => v ?? null),
  publishedAt: z.preprocess((v) => v || null, z.coerce.date().nullable()),
});

@Controller('api')
export class ContentController {
  constructor(@Inject(DB) private readonly db: Db, private readonly media: MediaService) {}

  @Get('pages/:slug')
  async page(@Param('slug') slug: string, @Query('locale') raw?: string): Promise<ContentPage> {
    const locale = asLocale(raw);
    const p = await this.db.selectFrom('pages').selectAll().where('slug', '=', slug).where('status', '=', 'published').executeTakeFirst();
    if (!p) throw new NotFoundException('Page not found');
    const body = localText(p.body, locale);
    return {
      slug: p.slug, title: localText(p.title, locale), html: renderContent(body),
      seoDescription: localText(p.seo_description, locale) || plainText(body, 160) || null, updatedAt: p.updated_at.toISOString(),
    };
  }

  private published() {
    return this.db.selectFrom('posts').where('status', '=', 'published').where('published_at', '<=', new Date());
  }

  @Get('posts')
  async posts(@Query(zod(f.page)) q: z.output<typeof f.page>, @Query('locale') raw?: string): Promise<Page<PostSummary>> {
    const locale = asLocale(raw);
    const [rows, count] = await Promise.all([
      this.published().selectAll().orderBy('published_at', 'desc').orderBy('id', 'desc').limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      this.published().select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow(),
    ]);
    const covers = await this.media.refs(rows.map((r) => r.cover_media_id));
    return {
      data: rows.map((r) => ({
        slug: r.slug, title: localText(r.title, locale), excerpt: localText(r.excerpt, locale) || plainText(localText(r.body, locale), 180),
        cover: covers.get(r.cover_media_id ?? 0) ?? null, publishedAt: r.published_at?.toISOString() ?? null,
      })),
      page: q.page, pageSize: q.pageSize, total: Number(count.n),
    };
  }

  @Get('posts/:slug')
  async post(@Param('slug') slug: string, @Query('locale') raw?: string): Promise<BlogPost> {
    const locale = asLocale(raw);
    const r = await this.published().selectAll().where('slug', '=', slug).executeTakeFirst();
    if (!r) throw new NotFoundException('Post not found');
    const body = localText(r.body, locale);
    return {
      slug: r.slug, title: localText(r.title, locale), excerpt: localText(r.excerpt, locale) || plainText(body, 180), html: renderContent(body),
      cover: (await this.media.refs([r.cover_media_id])).get(r.cover_media_id ?? 0) ?? null, publishedAt: r.published_at?.toISOString() ?? null,
    };
  }
}

@Controller('api/admin')
@UseGuards(AdminGuard)
export class AdminContentController {
  constructor(@Inject(DB) private readonly db: Db, private readonly media: MediaService) {}

  @Get('pages')
  async pages() {
    const rows = await this.db.selectFrom('pages').selectAll().orderBy('id').execute();
    return rows.map((r) => ({
      id: r.id, slug: r.slug, title: parseJson<LocalizedText>(r.title, {}), body: parseJson<LocalizedText>(r.body, {}),
      seoDescription: parseJson<LocalizedText>(r.seo_description, {}), status: r.status, updatedAt: r.updated_at,
    }));
  }

  private async pageValues(b: z.output<typeof PageBody>, id = 0) {
    return {
      slug: await freeSlug(this.db, 'pages', b.slug || b.title.en || b.title.zh || '', id), title: JSON.stringify(b.title), body: JSON.stringify(b.body),
      seo_description: JSON.stringify(b.seoDescription), status: b.status,
    };
  }

  @Post('pages')
  async addPage(@Body(zod(PageBody)) b: z.output<typeof PageBody>) {
    const r = await this.db.insertInto('pages').values(await this.pageValues(b)).executeTakeFirstOrThrow();
    return { id: Number(r.insertId) };
  }

  @Put('pages/:id')
  async updatePage(@Param('id', ParseIntPipe) id: number, @Body(zod(PageBody)) b: z.output<typeof PageBody>) {
    await this.db.updateTable('pages').set(await this.pageValues(b, id)).where('id', '=', id).execute();
    return { ok: true };
  }

  @Delete('pages/:id')
  async removePage(@Param('id', ParseIntPipe) id: number) {
    await this.db.deleteFrom('pages').where('id', '=', id).execute();
    return { ok: true };
  }

  @Get('posts')
  async posts() {
    const rows = await this.db.selectFrom('posts').selectAll().orderBy('id', 'desc').execute();
    const covers = await this.media.refs(rows.map((r) => r.cover_media_id));
    return rows.map((r) => ({
      id: r.id, slug: r.slug, title: parseJson<LocalizedText>(r.title, {}), excerpt: parseJson<LocalizedText>(r.excerpt, {}), body: parseJson<LocalizedText>(r.body, {}),
      cover: covers.get(r.cover_media_id ?? 0) ?? null, status: r.status, publishedAt: r.published_at,
    }));
  }

  private async postValues(b: z.output<typeof PostBody>, id = 0) {
    return {
      slug: await freeSlug(this.db, 'posts', b.slug || b.title.en || b.title.zh || '', id), title: JSON.stringify(b.title), excerpt: JSON.stringify(b.excerpt),
      body: JSON.stringify(b.body), cover_media_id: b.coverId, status: b.status,
      published_at: b.publishedAt ?? (b.status === 'published' ? new Date() : null),
    };
  }

  @Post('posts')
  async addPost(@Body(zod(PostBody)) b: z.output<typeof PostBody>) {
    const r = await this.db.insertInto('posts').values(await this.postValues(b)).executeTakeFirstOrThrow();
    return { id: Number(r.insertId) };
  }

  @Put('posts/:id')
  async updatePost(@Param('id', ParseIntPipe) id: number, @Body(zod(PostBody)) b: z.output<typeof PostBody>) {
    await this.db.updateTable('posts').set(await this.postValues(b, id)).where('id', '=', id).execute();
    return { ok: true };
  }

  @Delete('posts/:id')
  async removePost(@Param('id', ParseIntPipe) id: number) {
    await this.db.deleteFrom('posts').where('id', '=', id).execute();
    return { ok: true };
  }
}
