import { Inject, Injectable } from '@nestjs/common';
import { HttpApiError } from '../http/http-api-error';
import { CatalogService } from './catalog.service';
import type { Subject, Topic } from './types/catalog.types';

@Injectable()
export class CatalogController {
  constructor(@Inject(CatalogService) private readonly catalog: CatalogService) {}

  getSubjects(): { subjects: Subject[] } {
    return { subjects: this.catalog.getSubjects() };
  }

  getTopics(subjectId: string): { topics: Topic[] } {
    const topics = this.catalog.getTopics(subjectId);
    if (!topics) {
      throw new HttpApiError(404, 'RESOURCE_NOT_FOUND', 'El recurso solicitado no está disponible.');
    }
    return { topics };
  }
}
