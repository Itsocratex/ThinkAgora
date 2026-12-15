import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';

@Module({
  providers: [CatalogService, CatalogController],
  exports: [CatalogService, CatalogController],
})
export class CatalogModule {}
