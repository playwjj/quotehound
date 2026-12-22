import './env';
import { createApp } from './app';

async function bootstrap(): Promise<void> {
  const app = await createApp();
  const port = Number(process.env.API_PORT ?? 3001);
  await app.listen(port);
  console.log(`QuoteHound API listening on :${port}`);
}

void bootstrap();
