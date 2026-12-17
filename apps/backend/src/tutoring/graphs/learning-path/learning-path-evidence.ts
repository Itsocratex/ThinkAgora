import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LlmBudget } from '../../../llm/llm-budget';
import { writeInvalidOutputArtifacts } from '../../../llm/invalid-output-artifact';
import type { evaluationProvenance } from './evaluation-revision';
import type {
  EvaluationResult, EvaluationScope, LearningPathCandidate, LearningPathInput, PreparationResult, TargetedCorrectionOutput,
} from './learning-path.contracts';
import { RUBRIC_VERSION } from './learning-path.contracts';

type Revision<T> = { candidateRevision: number; content: T };

export interface LearningPathEvidence {
  budget?: LlmBudget;
  tutorOnly?: boolean;
  captureInvalidOutput?: boolean;
  candidates: Revision<LearningPathCandidate>[];
  replacements: Revision<TargetedCorrectionOutput>[];
  evaluationInputs: EvaluationScope[];
  evaluationProvenance: ReturnType<typeof evaluationProvenance>[];
  reports: (Revision<EvaluationResult> & { valid: boolean })[];
  decisions: Record<string, unknown>[];
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function writeLearningPathEvidence(
  directory: string,
  sessionId: string,
  startedAt: string,
  input: LearningPathInput,
  result: PreparationResult,
  evidence: LearningPathEvidence,
): Promise<number[]> {
  const executionId = evidence.budget?.executionId ?? randomUUID();
  const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, '-');
  const runDirectory = join(directory, `${stamp}--${sessionId}--${executionId}`);
  const { academicContext, ...context } = input;
  const sources = academicContext.sources.map(({ sourceId, content }) => ({ sourceId, sha256: sha256(content) }));
  const redact = [
    process.env.ANTHROPIC_API_KEY, process.env.LANGSMITH_API_KEY, process.env.LANGCHAIN_API_KEY,
    ...academicContext.sources.map(({ content }) => content),
  ].filter((value): value is string => Boolean(value?.trim()));
  const sanitizeText = (value: string) => redact.reduce((text, secret) =>
    text.replaceAll(secret, '[REDACTED]'), value).replace(/sk-ant-[\w-]+/g, '[REDACTED]');
  const serialize = (data: unknown) => JSON.stringify(data, (_key, value) =>
    typeof value === 'string' ? sanitizeText(value) : value, 2);
  const versions = evidence.budget?.attempts?.map(({ agent, promptVersion, model }) =>
    ({ agent, promptVersion, model })) ?? [];
  const revisions = evidence.candidates.map(({ candidateRevision, content }) =>
    ({ candidateRevision, sha256: sha256(serialize(content)), candidate: content }));
  const correctionOutputs = evidence.replacements.map(({ candidateRevision, content }) =>
    ({ baseRevision: candidateRevision, sha256: sha256(serialize(content)), ...content }));
  const evaluated = evidence.evaluationInputs.map(scope => ({
    ...scope,
    sha256: revisions.find(item => item.candidateRevision === scope.candidateRevision)?.sha256 ?? null,
  }));
  const reports = evidence.reports.map(({ candidateRevision, content, valid }) =>
    ({ candidateRevision, valid, sha256: sha256(serialize(content)), report: content }));
  const evaluation = evidence.tutorOnly ? 'NOT_RUN'
    : reports.some(report => report.valid) ? 'REPORT_CAPTURED'
    : evidence.budget?.attempts?.some(({ agent }) => agent === 'evaluator') ? 'NO_VALID_REPORT' : 'NOT_REACHED';
  const data = {
    'input.json': { ...context, sources, sha256: sha256(serialize({ ...context, sources })) },
    'tutor-output.json': { revisions, correctionOutputs },
    'evaluator-input.json': { revisions: evaluated },
    'evaluator-output.json': { evaluation, reports, ...(evidence.evaluationProvenance.length
      ? { provenance: evidence.evaluationProvenance } : {}) },
    'backend-validation.json': { decisions: evidence.decisions },
    'execution-trace.json': { attempts: evidence.budget?.attempts ?? [], metrics: evidence.budget?.snapshot() ?? null },
    'summary.json': {
      sessionId, executionId, startedAt, finishedAt: new Date().toISOString(), evaluation,
      status: result.status, rubricVersion: evidence.tutorOnly ? null : RUBRIC_VERSION, versions,
      error: result.status === 'ERROR' ? result.error : null,
      published: result.status === 'ERROR' ? null : {
        sha256: sha256(serialize(result.learningPath)),
        candidate: result.learningPath,
        fallbackTargets: result.status === 'APPROVED' ? result.fallbackTargets : [],
      },
    },
  };
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await mkdir(runDirectory, { mode: 0o700 });
  const failedAttempts = await writeInvalidOutputArtifacts(runDirectory, evidence.budget?.invalidOutputs);
  for (const [file, payload] of Object.entries(data)) {
    await writeFile(join(runDirectory, file), `${serialize(payload)}\n`, { flag: 'wx', mode: 0o600 });
  }
  return failedAttempts;
}
