import { Injectable } from '@nestjs/common';
import type {
  CorrectionApplication,
  LearningPathCollaborators,
  StructuralValidation,
} from '../graphs/learning-path/learning-path.collaborators';
import {
  generatedNarrativeSchema,
  learningPathCandidateSchema,
} from '../graphs/learning-path/learning-path.contracts';
import type {
  CorrectionEvidence,
  CorrectionInput,
  CorrectionPlan,
  EvaluationResult,
  EvaluationScope,
  FallbackReplacements,
  FeedbackIssue,
  LearningPathCandidate,
  LearningPathInput,
  TargetedCorrectionOutput,
} from '../graphs/learning-path/learning-path.contracts';
import { validateEvaluationReport } from './evaluation-report.validator';

export const DETERMINISTIC_FALLBACK_FEEDBACK =
  'Tu elección no es correcta. Revisa qué pide la pregunta y considera cuál de las alternativas representa mejor el concepto estudiado.';

const pairKey = (questionId: string, optionId: string) => JSON.stringify([questionId, optionId]);

function indexCandidateTargets(candidate: LearningPathCandidate) {
  const questionIds = new Set<string>();
  const distractorPairs = new Set<string>();
  for (const question of candidate.questions) {
    questionIds.add(question.id);
    for (const option of question.options) {
      if (option.id !== question.correctOptionId) {
        distractorPairs.add(pairKey(question.id, option.id));
      }
    }
  }
  return { questionIds, distractorPairs };
}

type GraphValidation = LearningPathCollaborators['validation'];

@Injectable()
export class LearningPathValidator implements GraphValidation {
  validateCandidate(input: LearningPathInput, candidate: LearningPathCandidate): StructuralValidation {
    const parsed = learningPathCandidateSchema.safeParse(candidate);
    if (!parsed.success) {
      return {
        valid: false,
        codes: ['CANDIDATE_SCHEMA'],
        diagnostics: parsed.error.issues.map(issue => `${issue.path.join('.') || 'candidate'}: ${issue.message}`),
      };
    }

    const diagnostics: string[] = [];
    const codes = new Set<string>();
    const report = (code: string, message: string) => {
      codes.add(code);
      diagnostics.push(message);
    };
    const validCandidate = parsed.data;
    const narrative = validCandidate.narrativeContext;
    if (input.predefinedNarrative) {
      if (narrative.title !== input.predefinedNarrative.title || narrative.description !== input.predefinedNarrative.description) {
        report('PREDEFINED_NARRATIVE_MISMATCH', 'The candidate must preserve the configured narrative.');
      }
    } else if (!generatedNarrativeSchema.safeParse(narrative).success) {
      report('INCOMPLETE_GENERATED_NARRATIVE', 'A generated narrative requires mappings and limitations.');
    }

    const sourceIds = new Set<string>();
    for (const source of input.academicContext.sources) {
      if (sourceIds.has(source.sourceId)) {
        report('DUPLICATE_SOURCE_ID', `Duplicate sourceId "${source.sourceId}" in input.`);
      }
      sourceIds.add(source.sourceId);
    }

    const conceptIds = new Set<string>();
    for (const concept of validCandidate.conceptualPlan.concepts) {
      if (conceptIds.has(concept.id)) {
        report('DUPLICATE_CONCEPT_ID', `Duplicate concept id "${concept.id}".`);
      }
      conceptIds.add(concept.id);
    }

    if (validCandidate.questions.length !== input.questionCount) {
      report(
        'QUESTION_COUNT_MISMATCH',
        `Question count (${validCandidate.questions.length}) does not match configured questionCount (${input.questionCount}).`,
      );
    }

    const questionIds = new Set<string>();
    for (const question of validCandidate.questions) {
      if (questionIds.has(question.id)) {
        report('DUPLICATE_QUESTION_ID', `Duplicate question id "${question.id}".`);
      }
      questionIds.add(question.id);

      const seenConcepts = new Set<string>();
      for (const conceptId of question.conceptIds) {
        if (seenConcepts.has(conceptId)) {
          report('DUPLICATE_CONCEPT_REFERENCE', `Duplicate conceptId "${conceptId}" in question "${question.id}".`);
        }
        seenConcepts.add(conceptId);
        if (!conceptIds.has(conceptId)) {
          report('UNKNOWN_CONCEPT_REFERENCE', `Unknown conceptId "${conceptId}" in question "${question.id}".`);
        }
      }

      const seenSources = new Set<string>();
      for (const sourceId of question.sourceIds) {
        if (seenSources.has(sourceId)) {
          report('DUPLICATE_SOURCE_REFERENCE', `Duplicate sourceId "${sourceId}" in question "${question.id}".`);
        }
        seenSources.add(sourceId);
        if (!sourceIds.has(sourceId)) {
          report('UNKNOWN_SOURCE_REFERENCE', `Unknown sourceId "${sourceId}" in question "${question.id}".`);
        }
      }

      if (question.options.length !== input.optionsPerQuestion) {
        report(
          'OPTION_COUNT_MISMATCH',
          `Question "${question.id}" option count (${question.options.length}) does not match configured optionsPerQuestion (${input.optionsPerQuestion}).`,
        );
      }

      const optionIds = new Set<string>();
      let correctMatches = 0;
      let distractorCount = 0;

      for (const option of question.options) {
        if (optionIds.has(option.id)) {
          report('DUPLICATE_OPTION_ID', `Duplicate option id "${option.id}" in question "${question.id}".`);
        }
        optionIds.add(option.id);

        if (option.id === question.correctOptionId) {
          correctMatches++;
          if (option.feedback !== undefined) {
            report('CORRECT_OPTION_HAS_FEEDBACK', `Correct option "${option.id}" in question "${question.id}" must not include feedback.`);
          }
          if (option.possibleMisconception !== undefined) {
            report(
              'CORRECT_OPTION_HAS_MISCONCEPTION',
              `Correct option "${option.id}" in question "${question.id}" must not include possibleMisconception.`,
            );
          }
        } else {
          distractorCount++;
          if (option.possibleMisconception === undefined) {
            report('DISTRACTOR_MISSING_MISCONCEPTION', `Distractor "${option.id}" in question "${question.id}" is missing possibleMisconception.`);
          }
          if (option.feedback === undefined) {
            report('DISTRACTOR_MISSING_FEEDBACK', `Distractor "${option.id}" in question "${question.id}" is missing feedback.`);
          }
        }
      }

      if (correctMatches !== 1) {
        report('INVALID_CORRECT_OPTION', `Question "${question.id}" must reference exactly one existing correctOptionId.`);
      }
      if (distractorCount === 0) {
        report('MISSING_DISTRACTOR', `Question "${question.id}" must contain at least one distractor.`);
      }
    }

    return diagnostics.length === 0 ? { valid: true } : { valid: false, diagnostics, codes: [...codes] };
  }

  validateReport(
    input: LearningPathInput,
    candidate: LearningPathCandidate,
    report: EvaluationResult,
    scope?: EvaluationScope,
  ): boolean {
    return validateEvaluationReport(input, candidate, report, scope);
  }

  planCorrection(
    _input: LearningPathInput,
    candidate: LearningPathCandidate,
    evidence: CorrectionEvidence,
  ): CorrectionPlan | null {
    if ('diagnostics' in evidence) {
      return evidence.diagnostics.length > 0 ? { mode: 'FULL_REGENERATION' } : null;
    }

    if (evidence.issues.length === 0) return null;

    const { questionIds, distractorPairs } = indexCandidateTargets(candidate);
    const authorized = new Set<string>();
    for (const issue of evidence.issues) {
      const targets = issue.scope === 'GLOBAL' ? issue.targets : [issue];
      if (!targets?.length) return { mode: 'FULL_REGENERATION' };

      for (const target of targets) {
        if (!questionIds.has(target.questionId)
          || (target.scope === 'FEEDBACK' && !distractorPairs.has(pairKey(target.questionId, target.optionId)))) {
          return null;
        }
        authorized.add(target.questionId);
      }
    }

    const [first, ...rest] = authorized;
    return first === undefined ? null : { mode: 'TARGETED', authorizedQuestionIds: [first, ...rest] };
  }

  applyCorrection(
    input: Extract<CorrectionInput, { mode: 'TARGETED' }>,
    replacements: TargetedCorrectionOutput,
  ): CorrectionApplication {
    const authorized = new Set(input.authorizedQuestionIds);
    if (authorized.size === 0 || authorized.size !== input.authorizedQuestionIds.length) {
      return { reason: 'INVALID_TARGET_PLAN' };
    }

    const byId = new Map<string, LearningPathCandidate['questions'][number]>();
    for (const replacement of replacements.questionReplacements) {
      if (!authorized.has(replacement.id)) return { reason: 'REPLACEMENT_UNAUTHORIZED' };
      if (byId.has(replacement.id)) return { reason: 'REPLACEMENT_DUPLICATE' };
      if (input.candidate.questions.filter(question => question.id === replacement.id).length !== 1) {
        return { reason: 'INVALID_TARGET_PLAN' };
      }
      byId.set(replacement.id, replacement);
    }
    if (byId.size !== authorized.size) return { reason: 'REPLACEMENT_MISSING' };

    return {
      candidate: structuredClone({
        ...input.candidate,
        questions: input.candidate.questions.map(question => byId.get(question.id) ?? question),
      }),
    };
  }

  applyFallback(
    _input: LearningPathInput,
    candidate: LearningPathCandidate,
    issues: FeedbackIssue[],
  ): FallbackReplacements | null {
    if (issues.length === 0) return null;

    const seen = new Set<string>();
    const replacements: FallbackReplacements = [];

    for (const issue of issues) {
      const key = pairKey(issue.questionId, issue.optionId);
      if (seen.has(key)) continue;

      const matchingQuestions = candidate.questions.filter(question => question.id === issue.questionId);
      if (matchingQuestions.length !== 1) return null;
      const question = matchingQuestions[0];
      if (question.correctOptionId === issue.optionId) return null;
      const matchingOptions = question.options.filter(option => option.id === issue.optionId);
      if (matchingOptions.length !== 1) return null;

      seen.add(key);
      replacements.push({
        questionId: issue.questionId,
        optionId: issue.optionId,
        feedback: DETERMINISTIC_FALLBACK_FEEDBACK,
      });
    }

    return replacements.length > 0 ? replacements : null;
  }
}
