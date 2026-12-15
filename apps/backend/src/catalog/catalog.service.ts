import { Injectable } from '@nestjs/common';
import { CATALOG_SUBJECTS, CATALOG_TOPICS } from './data/catalog.data';
import type {
  AcademicContext,
  Subject,
  Topic,
  TopicPreparationContext,
} from './types/catalog.types';

@Injectable()
export class CatalogService {
  getSubjects(): Subject[] {
    return CATALOG_SUBJECTS.map(({ id, name }) => ({ id, name }));
  }

  hasSubject(subjectId: string): boolean {
    return CATALOG_SUBJECTS.some(subject => subject.id === subjectId);
  }

  getTopics(subjectId: string): Topic[] | null {
    if (!this.hasSubject(subjectId)) return null;
    return CATALOG_TOPICS
      .filter(topic => topic.subjectId === subjectId)
      .map(({ id, name }) => ({ id, name }));
  }

  hasTopic(topicId: string): boolean {
    return CATALOG_TOPICS.some(topic => topic.id === topicId);
  }

  getAcademicContext(subjectId: string, topicId: string): AcademicContext | null {
    const topic = CATALOG_TOPICS.find(item => item.subjectId === subjectId && item.id === topicId);
    if (!topic) return null;
    return structuredClone(topic.academicContext);
  }

  getPreparationContext(subjectId: string, topicId: string): TopicPreparationContext | null {
    const subject = CATALOG_SUBJECTS.find(item => item.id === subjectId);
    const topic = CATALOG_TOPICS.find(item => item.subjectId === subjectId && item.id === topicId);
    if (!subject || !topic) return null;

    return {
      subject: { id: subject.id, name: subject.name },
      topic: { id: topic.id, name: topic.name },
      learningObjective: topic.learningObjective,
      narrativeTheme: topic.narrativeTheme,
      questionCount: topic.questionCount,
      optionsPerQuestion: topic.optionsPerQuestion,
      academicContext: structuredClone(topic.academicContext),
    };
  }
}
