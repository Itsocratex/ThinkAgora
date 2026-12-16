import { Inject, Injectable } from '@nestjs/common';
import type { LlmBudget } from '../../../llm/llm-budget';
import type { LlmAttemptDiagnostic } from '../../../llm/llm-diagnostics';
import { LlmService } from '../../../llm/llm.service';
import type { LearningPathCollaborators } from '../../graphs/learning-path/learning-path.collaborators';
import { tutorCandidateOutputFor, tutorCorrectionOutput } from './tutor.output';
import type {
  CorrectionInput,
  CorrectionOutput,
  LearningPathCandidate,
  LearningPathInput,
} from '../../graphs/learning-path/learning-path.contracts';
import { correctionMessage, generationMessage } from './prompts/tutor.messages';
import {
  TUTOR_CORRECTION_PROMPT,
  TUTOR_CORRECTION_PROMPT_VERSION,
  TUTOR_PROMPT,
  TUTOR_PROMPT_VERSION,
} from './prompts/tutor.prompt';

type GraphTutor = LearningPathCollaborators['tutor'];

@Injectable()
export class TutorAgent implements GraphTutor {
  constructor(@Inject(LlmService) private readonly llm: LlmService) {}

  generate(input: LearningPathInput, budget: LlmBudget): Promise<LearningPathCandidate> {
    return this.generateLearningPath(input, budget);
  }

  correct(input: CorrectionInput, budget: LlmBudget): Promise<CorrectionOutput> {
    return this.correctLearningPath(input, budget);
  }

  generateLearningPath(
    input: LearningPathInput, budget: LlmBudget, diagnostics?: LlmAttemptDiagnostic[],
  ): Promise<LearningPathCandidate> {
    return this.llm.generateStructured({
      agent: 'tutor',
      promptVersion: TUTOR_PROMPT_VERSION,
      ...tutorCandidateOutputFor(input.predefinedNarrative),
      messages: [
        { role: 'system', content: TUTOR_PROMPT },
        { role: 'user', content: generationMessage(input) },
      ],
    }, budget, diagnostics);
  }

  correctLearningPath(
    input: CorrectionInput, budget: LlmBudget, diagnostics?: LlmAttemptDiagnostic[],
  ): Promise<CorrectionOutput> {
    const messages = [
      { role: 'system' as const, content: TUTOR_CORRECTION_PROMPT },
      { role: 'user' as const, content: correctionMessage(input) },
    ];
    const request = { agent: 'tutor' as const, promptVersion: TUTOR_CORRECTION_PROMPT_VERSION, messages };

    if (input.mode === 'TARGETED') {
      return this.llm.generateStructured({ ...request, ...tutorCorrectionOutput }, budget, diagnostics);
    }
    return this.llm.generateStructured({
      ...request, ...tutorCandidateOutputFor(input.learningPathInput.predefinedNarrative),
    }, budget, diagnostics);
  }
}
