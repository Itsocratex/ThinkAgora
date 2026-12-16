import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { TutoringModule } from '../tutoring/tutoring.module';
import { InMemorySessionRepository } from './repositories/in-memory-session.repository';
import { SESSION_REPOSITORY } from './repositories/session.repository';
import { SessionPreparationService } from './session-preparation.service';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

@Module({
  imports: [CatalogModule, TutoringModule],
  providers: [
    { provide: SESSION_REPOSITORY, useClass: InMemorySessionRepository },
    SessionPreparationService,
    SessionsService,
    SessionsController,
  ],
  exports: [
    SessionsController,
    SessionsService,
    SessionPreparationService,
    SESSION_REPOSITORY,
  ],
})
export class SessionsModule {}
