import { Inject, Injectable } from '@nestjs/common';
import type {
  LearningPathInput,
  PreparationResult,
} from './graphs/learning-path/learning-path.contracts';
import { LearningPathGraph } from './graphs/learning-path/learning-path.graph';

@Injectable()
export class TutoringService {
  constructor(@Inject(LearningPathGraph) private readonly graph: LearningPathGraph) {}

  generateLearningPath(input: LearningPathInput): Promise<PreparationResult> {
    return this.graph.execute(input);
  }
}
