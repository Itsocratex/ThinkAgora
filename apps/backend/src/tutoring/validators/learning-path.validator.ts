import { Injectable } from '@nestjs/common';
import type {
  LearningPathCollaborators,
  StructuralValidation,
} from '../graphs/learning-path/learning-path.collaborators';
import {
  learningPathCandidateSchema,
  targetedCorrectionOutputSchema,
} from '../graphs/learning-path/learning-path.contracts';
import type {
  CorrectionEvidence,
  CorrectionInput,
  CorrectionPlan,
  CorrectionTarget,
  EvaluationResult,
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
const targetKey = (target: CorrectionTarget) => (
  target.scope === 'QUESTION'
    ? JSON.stringify(['QUESTION', target.questionId])
    : JSON.stringify(['FEEDBACK', target.questionId, target.optionId])
);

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
        diagnostics: parsed.error.issues.map(issue => `${issue.path.join('.') || 'candidate'}: ${issue.message}`),
      };
    }

    const diagnostics: string[] = [];
    const validCandidate = parsed.data;

    const sourceIds = new Set<string>();
    for (const source of input.academicContext.sources) {
      if (sourceIds.has(source.sourceId)) {
        diagnostics.push(`Duplicate sourceId "${source.sourceId}" in input.`);
      }
      sourceIds.add(source.sourceId);
    }

    const conceptIds = new Set<string>();
    for (const concept of validCandidate.conceptualPlan.concepts) {
      if (conceptIds.has(concept.id)) {
        diagnostics.push(`Duplicate concept id "${concept.id}".`);
      }
      conceptIds.add(concept.id);
    }

    if (validCandidate.questions.length !== input.questionCount) {
      diagnostics.push(
        `Question count (${validCandidate.questions.length}) does not match configured questionCount (${input.questionCount}).`,
      );
    }

    const questionIds = new Set<string>();
    for (const question of validCandidate.questions) {
      if (questionIds.has(question.id)) {
        diagnostics.push(`Duplicate question id "${question.id}".`);
      }
      questionIds.add(question.id);

      const seenConcepts = new Set<string>();
      for (const conceptId of question.conceptIds) {
        if (seenConcepts.has(conceptId)) {
          diagnostics.push(`Duplicate conceptId "${conceptId}" in question "${question.id}".`);
        }
        seenConcepts.add(conceptId);
        if (!conceptIds.has(conceptId)) {
          diagnostics.push(`Unknown conceptId "${conceptId}" in question "${question.id}".`);
        }
      }

      const seenSources = new Set<string>();
      for (const sourceId of question.sourceIds) {
        if (seenSources.has(sourceId)) {
          diagnostics.push(`Duplicate sourceId "${sourceId}" in question "${question.id}".`);
        }
        seenSources.add(sourceId);
        if (!sourceIds.has(sourceId)) {
          diagnostics.push(`Unknown sourceId "${sourceId}" in question "${question.id}".`);
        }
      }

      if (question.options.length !== input.optionsPerQuestion) {
        diagnostics.push(
          `Question "${question.id}" option count (${question.options.length}) does not match configured optionsPerQuestion (${input.optionsPerQuestion}).`,
        );
      }

      const optionIds = new Set<string>();
      let correctMatches = 0;
      let distractorCount = 0;

      for (const option of question.options) {
        if (optionIds.has(option.id)) {
          diagnostics.push(`Duplicate option id "${option.id}" in question "${question.id}".`);
        }
        optionIds.add(option.id);

        if (option.id === question.correctOptionId) {
          correctMatches++;
          if (option.feedback !== undefined) {
            diagnostics.push(`Correct option "${option.id}" in question "${question.id}" must not include feedback.`);
          }
          if (option.possibleMisconception !== undefined) {
            diagnostics.push(
              `Correct option "${option.id}" in question "${question.id}" must not include possibleMisconception.`,
            );
          }
        } else {
          distractorCount++;
          if (option.possibleMisconception === undefined) {
            diagnostics.push(`Distractor "${option.id}" in question "${question.id}" is missing possibleMisconception.`);
          }
          if (option.feedback === undefined) {
            diagnostics.push(`Distractor "${option.id}" in question "${question.id}" is missing feedback.`);
          }
        }
      }

      if (correctMatches !== 1) {
        diagnostics.push(`Question "${question.id}" must reference exactly one existing correctOptionId.`);
      }
      if (distractorCount === 0) {
        diagnostics.push(`Question "${question.id}" must contain at least one distractor.`);
      }
    }

    return diagnostics.length === 0 ? { valid: true } : { valid: false, diagnostics };
  }

  validateReport(
    input: LearningPathInput,
    candidate: LearningPathCandidate,
    report: EvaluationResult,
  ): boolean {
    return validateEvaluationReport(input, candidate, report);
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
    const rawTargets: CorrectionTarget[] = [];

    for (const issue of evidence.issues) {
      if (issue.scope === 'QUESTION') {
        if (!questionIds.has(issue.questionId)) return null;
        rawTargets.push({ scope: 'QUESTION', questionId: issue.questionId });
      } else if (issue.scope === 'FEEDBACK') {
        if (!distractorPairs.has(pairKey(issue.questionId, issue.optionId))) return null;
        rawTargets.push({ scope: 'FEEDBACK', questionId: issue.questionId, optionId: issue.optionId });
      } else {
        if (!issue.targets || issue.targets.length === 0) {
          return { mode: 'FULL_REGENERATION' };
        }
        for (const target of issue.targets) {
          if (target.scope === 'QUESTION') {
            if (!questionIds.has(target.questionId)) return null;
          } else if (!distractorPairs.has(pairKey(target.questionId, target.optionId))) {
            return null;
          }
          rawTargets.push(target);
        }
      }
    }

    const replacedQuestionIds = new Set(
      rawTargets
        .filter((target): target is Extract<CorrectionTarget, { scope: 'QUESTION' }> => target.scope === 'QUESTION')
        .map(target => target.questionId),
    );

    const deduped = new Map<string, CorrectionTarget>();
    for (const target of rawTargets) {
      if (target.scope === 'FEEDBACK' && replacedQuestionIds.has(target.questionId)) {
        continue;
      }
      const key = targetKey(target);
      if (!deduped.has(key)) deduped.set(key, target);
    }

    const authorizedTargets = [...deduped.values()];
    if (authorizedTargets.length === 0) return null;
    const [first, ...rest] = authorizedTargets;
    return { mode: 'TARGETED', authorizedTargets: [first, ...rest] };
  }

  applyCorrection(
    input: Extract<CorrectionInput, { mode: 'TARGETED' }>,
    replacements: TargetedCorrectionOutput,
  ): LearningPathCandidate | null {
    const parsed = targetedCorrectionOutputSchema.safeParse(replacements);
    if (!parsed.success) return null;

    const authorizedQuestionIds = new Set<string>();
    const expectedKeys = new Set<string>();
    for (const target of input.authorizedTargets) {
      const key = targetKey(target);
      if (expectedKeys.has(key)) return null;
      expectedKeys.add(key);
      if (target.scope === 'QUESTION') authorizedQuestionIds.add(target.questionId);
    }
    for (const target of input.authorizedTargets) {
      if (target.scope === 'FEEDBACK' && authorizedQuestionIds.has(target.questionId)) {
        return null;
      }
    }

    const next = structuredClone(input.candidate);
    const appliedKeys = new Set<string>();

    for (const replacement of parsed.data.questionReplacements) {
      const key = JSON.stringify(['QUESTION', replacement.id]);
      if (!expectedKeys.has(key) || appliedKeys.has(key)) return null;
      const matches = next.questions
        .map((question, index) => ({ question, index }))
        .filter(({ question }) => question.id === replacement.id);
      if (matches.length !== 1) return null;
      next.questions[matches[0].index] = structuredClone(replacement);
      appliedKeys.add(key);
    }

    for (const replacement of parsed.data.feedbackReplacements) {
      const key = JSON.stringify(['FEEDBACK', replacement.questionId, replacement.optionId]);
      if (!expectedKeys.has(key) || appliedKeys.has(key)) return null;
      const matchingQuestions = next.questions.filter(question => question.id === replacement.questionId);
      if (matchingQuestions.length !== 1) return null;
      const question = matchingQuestions[0];
      if (question.correctOptionId === replacement.optionId) return null;
      const matchingOptions = question.options.filter(option => option.id === replacement.optionId);
      if (matchingOptions.length !== 1) return null;
      matchingOptions[0].feedback = replacement.feedback;
      appliedKeys.add(key);
    }

    return appliedKeys.size === expectedKeys.size ? next : null;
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
