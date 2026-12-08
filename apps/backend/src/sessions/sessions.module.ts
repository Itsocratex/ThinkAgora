import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { TutoringModule } from '../tutoring/tutoring.module';

@Module({ imports: [CatalogModule, TutoringModule] })
export class SessionsModule {}
