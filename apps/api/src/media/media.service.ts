import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type { MediaRef } from '@quotehound/shared';
import { parseJson } from '../common/util';
import { DB, type Db } from '../db/database';
import { env } from '../env';

const WIDTHS = [320, 640, 1280, 1920];
const IMAGE_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'heif', 'tiff']);
const PDF_MAGIC = Buffer.from('%PDF-');

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const mediaRoot = () => join(env.dataDir, 'media');
const fileRoot = () => join(env.dataDir, 'files');

export interface Upload {
  buffer: Buffer;
  originalname: string;
}

/**
 * Images become WebP files in several widths under a random public path.
 * Payment attachments (`kind: file`) live elsewhere and are only served to admins.
 */
@Injectable()
export class MediaService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async addImage(file: Upload, alt: string | null = null, externalId: string | null = null): Promise<number> {
    let meta: sharp.Metadata;
    try {
      meta = await sharp(file.buffer).metadata();
    } catch {
      throw new BadRequestException('The file is not a readable image');
    }
    // SVG is refused: it can carry scripts and needs no resizing.
    if (!meta.format || !IMAGE_FORMATS.has(meta.format) || !meta.width) {
      throw new BadRequestException('Unsupported image format (use JPEG, PNG, WebP, GIF or AVIF)');
    }
    const key = randomBytes(12).toString('hex');
    const dir = join(mediaRoot(), key);
    await mkdir(dir, { recursive: true });
    try {
      const upright = sharp(file.buffer).rotate();
      const { data: base, info } = await upright.toBuffer({ resolveWithObject: true });
      const widths = [...new Set(WIDTHS.map((w) => Math.min(w, info.width)))];
      await Promise.all(widths.map((w) => sharp(base).resize({ width: w }).webp({ quality: 80 }).toFile(join(dir, `w${w}.webp`))));
      const r = await this.db
        .insertInto('media')
        .values({
          kind: 'image',
          path: key,
          filename: file.originalname.slice(0, 255),
          mime: 'image/webp',
          size_bytes: file.buffer.length,
          width: info.width,
          height: info.height,
          widths: JSON.stringify(widths),
          alt,
          external_id: externalId,
        })
        .executeTakeFirstOrThrow();
      return Number(r.insertId);
    } catch (e) {
      await rm(dir, { recursive: true, force: true });
      throw e;
    }
  }

  /** Payment slip: a PDF or an image, kept private. */
  async addAttachment(file: Upload): Promise<number> {
    let mime = 'application/pdf';
    if (!file.buffer.subarray(0, 5).equals(PDF_MAGIC)) {
      const meta = await sharp(file.buffer).metadata().catch(() => null);
      if (!meta?.format || !['jpeg', 'png', 'webp'].includes(meta.format)) {
        throw new BadRequestException('Attachments must be a PDF, JPEG, PNG or WebP file');
      }
      mime = `image/${meta.format}`;
    }
    const key = randomBytes(16).toString('hex');
    await mkdir(fileRoot(), { recursive: true });
    await writeFile(join(fileRoot(), key), file.buffer);
    const r = await this.db
      .insertInto('media')
      .values({
        kind: 'file', path: key, filename: file.originalname.slice(0, 255), mime, size_bytes: file.buffer.length,
        width: null, height: null, widths: null, alt: null, external_id: null,
      })
      .executeTakeFirstOrThrow();
    return Number(r.insertId);
  }

  async attachment(id: number): Promise<{ path: string; mime: string; filename: string }> {
    const row = await this.db.selectFrom('media').selectAll().where('id', '=', id).where('kind', '=', 'file').executeTakeFirst();
    if (!row) throw new NotFoundException('Attachment not found');
    return { path: join(fileRoot(), row.path), mime: row.mime, filename: row.filename ?? `attachment-${id}` };
  }

  toRef(row: { id: number; path: string; width: number | null; height: number | null; widths: string | null; alt: string | null }): MediaRef {
    const widths = parseJson<number[]>(row.widths, []);
    const url = (w: number) => `/media/${row.path}/w${w}.webp`;
    return {
      id: row.id,
      url: url(widths.includes(1280) ? 1280 : Math.max(...widths)),
      srcset: widths.map((w) => `${url(w)} ${w}w`).join(', '),
      width: row.width,
      height: row.height,
      alt: row.alt ?? '',
    };
  }

  async refs(ids: Array<number | null | undefined>): Promise<Map<number, MediaRef>> {
    const wanted = [...new Set(ids.filter((i): i is number => !!i))];
    if (!wanted.length) return new Map();
    const rows = await this.db.selectFrom('media').selectAll().where('kind', '=', 'image').where('id', 'in', wanted).execute();
    return new Map(rows.map((r) => [r.id, this.toRef(r)]));
  }

  async list(page: number, pageSize: number) {
    const base = this.db.selectFrom('media').where('kind', '=', 'image');
    const [rows, count] = await Promise.all([
      base.selectAll().orderBy('id', 'desc').limit(pageSize).offset((page - 1) * pageSize).execute(),
      base.select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow(),
    ]);
    return { data: rows.map((r) => this.toRef(r)), page, pageSize, total: Number(count.n) };
  }

  async remove(id: number): Promise<void> {
    const row = await this.db.selectFrom('media').select('path').where('id', '=', id).where('kind', '=', 'image').executeTakeFirst();
    if (!row) throw new NotFoundException('Image not found');
    await this.db.deleteFrom('media').where('id', '=', id).execute();
    await rm(join(mediaRoot(), row.path), { recursive: true, force: true });
  }

  /** PNG for PDF headers, or null when there is none. */
  async png(id: number | null, height: number): Promise<Buffer | null> {
    if (!id) return null;
    const row = await this.db.selectFrom('media').select(['path', 'widths']).where('id', '=', id).executeTakeFirst();
    if (!row) return null;
    const width = Math.max(...parseJson<number[]>(row.widths, [320]));
    try {
      return await sharp(await readFile(join(mediaRoot(), row.path, `w${width}.webp`))).resize({ height, withoutEnlargement: true }).png().toBuffer();
    } catch {
      return null; // a missing logo file must not block an invoice
    }
  }

  /** Small JPEG for the PDF catalog. */
  async jpeg(id: number, size: number): Promise<Buffer | null> {
    const row = await this.db.selectFrom('media').select(['path', 'widths']).where('id', '=', id).where('kind', '=', 'image').executeTakeFirst();
    if (!row) return null;
    const widths = parseJson<number[]>(row.widths, [320]).sort((a, b) => a - b);
    const width = widths.find((w) => w >= size) ?? widths.at(-1)!;
    try {
      return await sharp(await readFile(join(mediaRoot(), row.path, `w${width}.webp`)))
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 80 }).toBuffer();
    } catch {
      return null;
    }
  }
}
