import { Inject, Injectable } from '@nestjs/common';
import type { LlmBudget } from '../../../llm/llm-budget';
import type { LlmAttemptDiagnostic } from '../../../llm/llm-diagnostics';
import { LlmService } from '../../../llm/llm.service';
import type { LearningPathCollaborators } from '../../graphs/learning-path/learning-path.collaborators';
import type {
  EvaluationResult,
  EvaluationScope,
  LearningPathCandidate,
  LearningPathInput,
} from '../../graphs/learning-path/learning-path.contracts';
import { validateEvaluationInput } from './evaluator.input';
import { evaluatorOutputFor } from './evaluator.output';
import { evaluationMessage } from './prompts/evaluator.messages';
import { EVALUATOR_PROMPT, EVALUATOR_PROMPT_VERSION } from './prompts/evaluator.prompt';
import { fullEvaluationScope } from '../../validators/evaluation-report.validator';

type GraphEvaluator = LearningPathCollaborators['evaluator'];

@Injectable()
export class EvaluatorAgent implements GraphEvaluator {
  constructor(@Inject(LlmService) private readonly llm: LlmService) {}

  evaluate(
    input: LearningPathInput,
    candidate: LearningPathCandidate,
    budget: LlmBudget,
    scope = fullEvaluationScope(candidate),
  ): Promise<EvaluationResult> {
    return this.evaluateLearningPath(input, candidate, budget, undefined, scope);
  }

  async evaluateLearningPath(
    input: LearningPathInput,
    candidate: LearningPathCandidate,
    budget: LlmBudget,
    diagnostics?: LlmAttemptDiagnostic[],
    scope: EvaluationScope = fullEvaluationScope(candidate),
  ): Promise<EvaluationResult> {
    validateEvaluationInput(input, candidate);
    return this.llm.generateStructured({
      agent: 'evaluator',
      promptVersion: EVALUATOR_PROMPT_VERSION,
      ...evaluatorOutputFor(candidate, scope),
      messages: [
        { role: 'system', content: EVALUATOR_PROMPT },
        { role: 'user', content: evaluationMessage(input, candidate, scope) },
      ],
    }, budget, diagnostics);
  }
}
