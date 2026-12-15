import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { EvaluatorAgent } from './agents/evaluator/evaluator.agent';
import { TutorAgent } from './agents/tutor/tutor.agent';
import { LEARNING_PATH_COLLABORATORS } from './graphs/learning-path/learning-path.collaborators';
import type { LearningPathCollaborators } from './graphs/learning-path/learning-path.collaborators';
import { LearningPathGraph } from './graphs/learning-path/learning-path.graph';
import { TutoringService } from './tutoring.service';
import { LearningPathValidator } from './validators/learning-path.validator';

@Module({
  imports: [LlmModule],
  providers: [
    TutorAgent,
    EvaluatorAgent,
    LearningPathValidator,
    {
      provide: LEARNING_PATH_COLLABORATORS,
      inject: [TutorAgent, EvaluatorAgent, LearningPathValidator],
      useFactory: (
        tutor: TutorAgent,
        evaluator: EvaluatorAgent,
        validation: LearningPathValidator,
      ): LearningPathCollaborators => ({ tutor, evaluator, validation }),
    },
    LearningPathGraph,
    TutoringService,
  ],
  exports: [TutoringService, LearningPathGraph, TutorAgent, EvaluatorAgent, LearningPathValidator],
})
export class TutoringModule {}
