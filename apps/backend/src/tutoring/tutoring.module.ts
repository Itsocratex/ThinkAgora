import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { EvaluatorAgent } from './agents/evaluator/evaluator.agent';
import { TutorAgent } from './agents/tutor/tutor.agent';
import { LEARNING_PATH_COLLABORATORS } from './graphs/learning-path/learning-path.collaborators';
import { LearningPathGraph } from './graphs/learning-path/learning-path.graph';

@Module({
  imports: [LlmModule],
  providers: [
    { provide: LEARNING_PATH_COLLABORATORS, useValue: null },
    LearningPathGraph,
    TutorAgent,
    EvaluatorAgent,
  ],
  exports: [LearningPathGraph, TutorAgent, EvaluatorAgent],
})
export class TutoringModule {}
