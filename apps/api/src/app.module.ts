import { Module } from '@nestjs/common';
import { createDb, DB } from './db/database';
import { HealthController } from './health.controller';
import { ProductsController } from './products.controller';

@Module({
  controllers: [HealthController, ProductsController],
  providers: [{ provide: DB, useFactory: () => createDb() }],
})
export class AppModule {}
