import { Inject, Injectable } from '@nestjs/common';
import type {
  LearningPathInput,
  PreparationResult,
} from './graphs/learning-path/learning-path.contracts';
import { LearningPathGraph } from './graphs/learning-path/learning-path.graph';
import type { LearningPathEvidence } from './graphs/learning-path/learning-path-evidence';

@Injectable()
export class TutoringService {
  constructor(@Inject(LearningPathGraph) private readonly graph: LearningPathGraph) {}

  generateLearningPath(input: LearningPathInput, evidence?: LearningPathEvidence): Promise<PreparationResult> {
    return this.graph.execute(input, evidence);
  }
}
