import { Inject, Injectable } from '@nestjs/common';
import type { LlmBudget } from '../../../llm/llm-budget';
import type { LlmMessage } from '../../../llm/interfaces/llm-provider';
import type { LlmAttemptDiagnostic } from '../../../llm/llm-diagnostics';
import { LlmService } from '../../../llm/llm.service';
import type { LearningPathCollaborators } from '../../graphs/learning-path/learning-path.collaborators';
import {
  placeTutorQuestion, placeTutorQuestions, tutorCandidateOutput, tutorCorrectionOutput, tutorFixedCandidateOutput,
} from './tutor.output';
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

  correct(input: CorrectionInput, budget: LlmBudget, candidateRevision?: number): Promise<CorrectionOutput> {
    return this.correctLearningPath(input, budget, undefined, candidateRevision);
  }

  generateLearningPath(
    input: LearningPathInput, budget: LlmBudget, diagnostics?: LlmAttemptDiagnostic[],
  ): Promise<LearningPathCandidate> {
    return this.generateCandidate(input, TUTOR_PROMPT_VERSION, [
      { role: 'system', content: TUTOR_PROMPT },
      { role: 'user', content: generationMessage(input) },
    ], budget, diagnostics, 'generate');
  }

  async correctLearningPath(
    input: CorrectionInput, budget: LlmBudget, diagnostics?: LlmAttemptDiagnostic[], candidateRevision?: number,
  ): Promise<CorrectionOutput> {
    const messages = [
      { role: 'system' as const, content: TUTOR_CORRECTION_PROMPT },
      { role: 'user' as const, content: correctionMessage(input) },
    ];
    if (input.mode === 'TARGETED') {
      const output = await this.llm.generateStructured({
        agent: 'tutor', structuredOutput: 'native', promptVersion: TUTOR_CORRECTION_PROMPT_VERSION,
        decodeJsonContainers: true,
        outputContext: { stage: 'correct', schemaVersion: 'TutorQuestionReplacements-v1', candidateRevision },
        messages, ...tutorCorrectionOutput,
      }, budget, diagnostics);
      return { questionReplacements: output.questionReplacements.map(question => {
        const previous = input.candidate.questions.find(item => item.id === question.id);
        const correctPosition = previous?.options.findIndex(({ id }) => id === previous.correctOptionId) ?? 0;
        return placeTutorQuestion(question, Math.max(0, correctPosition), previous?.options);
      }) };
    }
    return this.generateCandidate(input.learningPathInput, TUTOR_CORRECTION_PROMPT_VERSION, messages, budget, diagnostics,
      'regenerate', candidateRevision);
  }

  private async generateCandidate(
    input: LearningPathInput, promptVersion: string, messages: LlmMessage[],
    budget: LlmBudget, diagnostics: LlmAttemptDiagnostic[] | undefined, stage: 'generate' | 'regenerate', candidateRevision?: number,
  ): Promise<LearningPathCandidate> {
    const schemaVersion = input.predefinedNarrative ? 'TutorFixedCandidate-v1' : 'TutorCandidate-v1';
    const request = { agent: 'tutor' as const, structuredOutput: 'native' as const, decodeJsonContainers: true as const,
      promptVersion, messages, outputContext: { stage, schemaVersion, candidateRevision } };
    if (input.predefinedNarrative) {
      const output = await this.llm.generateStructured({ ...request, ...tutorFixedCandidateOutput }, budget, diagnostics);
      return {
        ...output, narrativeContext: { ...input.predefinedNarrative },
        questions: placeTutorQuestions(output.questions, input.optionsPerQuestion),
      };
    }
    const output = await this.llm.generateStructured({ ...request, ...tutorCandidateOutput }, budget, diagnostics);
    return { ...output, questions: placeTutorQuestions(output.questions, input.optionsPerQuestion) };
  }
}
