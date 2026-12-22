import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type NextFunction, type Request, type Response } from 'express';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { ErrorFilter } from './common/http';
import { mediaRoot } from './media/media.service';

/** Forward everything the API does not own to the Nuxt server beside it. */
function storefrontProxy(target: URL) {
  return (req: Request, res: Response): void => {
    const upstream = httpRequest(
      {
        host: target.hostname,
        port: target.port,
        method: req.method,
        path: req.originalUrl,
        headers: { ...req.headers, 'x-forwarded-for': req.ip ?? '', 'x-forwarded-proto': req.protocol },
      },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (res.headersSent) res.destroy();
      else res.status(502).type('text/plain').send('The storefront is starting, please reload in a moment.');
    });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  };
}

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, logger: ['error', 'warn', 'log'] });
  // Client IPs (rate limits) come from X-Forwarded-For only when a private-network proxy sent it.
  app.set('trust proxy', process.env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal');
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use('/media', express.static(mediaRoot(), { immutable: true, maxAge: '365d', index: false, redirect: false }), (_req: Request, res: Response) => {
    res.status(404).end();
  });

  const adminDir = process.env.ADMIN_DIR;
  if (adminDir) {
    app.use('/admin', express.static(adminDir, { index: false, redirect: false }), (req: Request, res: Response) => {
      if (req.path.startsWith('/assets/')) return void res.status(404).end();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(adminDir, 'index.html'));
    });
  }
  if (process.env.STOREFRONT_URL) {
    const proxy = storefrontProxy(new URL(process.env.STOREFRONT_URL));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (/^\/(api(\/|$)|healthz$)/.test(req.path)) next();
      else proxy(req, res);
    });
  }
  app.use('/api', express.json({ limit: '2mb' }), (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  return app;
}
