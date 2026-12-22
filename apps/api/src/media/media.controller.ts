import {
  BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { z } from 'zod';
import { AdminGuard } from '../auth/sessions';
import { Roles } from '../auth/roles';
import { f, zod } from '../common/http';
import { MAX_UPLOAD_BYTES, MediaService, type Upload } from './media.service';

const upload = () => UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }));

@Controller('api/admin')
@UseGuards(AdminGuard)
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Get('media')
  list(@Query(zod(f.page)) q: z.output<typeof f.page>) {
    return this.media.list(q.page, q.pageSize);
  }

  @Post('media')
  @upload()
  async add(@UploadedFile() file: Upload | undefined, @Body('alt') alt?: string) {
    if (!file) throw new BadRequestException('Missing file');
    const id = await this.media.addImage(file, typeof alt === 'string' ? alt.slice(0, 255) : null);
    return (await this.media.refs([id])).get(id);
  }

  @Delete('media/:id')
  async remove(@Param('id', ParseIntPipe) id: number) {
    await this.media.remove(id);
    return { ok: true };
  }

  @Post('attachments')
  @Roles('finance')
  @upload()
  async attach(@UploadedFile() file?: Upload) {
    if (!file) throw new BadRequestException('Missing file');
    return { id: await this.media.addAttachment(file) };
  }

  @Get('attachments/:id')
  async download(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const a = await this.media.attachment(id);
    res.setHeader('Content-Type', a.mime);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(a.path, { dotfiles: 'allow' });
  }
}
