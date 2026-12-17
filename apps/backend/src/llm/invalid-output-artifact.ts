import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LlmRequest, LlmUsage } from './interfaces/llm-provider';
import { schemaFields } from './llm-diagnostics';
import type { LlmDiagnosticFailure, LlmProviderDiagnostics } from './llm-diagnostics';

const MAX_CONTENT_BYTES = 16 * 1024;
const MAX_SCAN_CHARS = 128 * 1024;
const EXCERPT_WORDS = 6;
const wordPattern = /[\p{L}\p{N}]+/gu;
const privateMarkup = /<\/?(?:thinking|reasoning|analysis|system|document_content|academic_sources)\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/i;
const privateProperty = /"(?:thinking|reasoning|analysis|chain[_-]?of[_-]?thought|headers|api[_-]?key|authorization|prompt|messages|raw)"\s*:/i;
const tokenPattern = /\b(?:sk-[\w-]{8,}|(?:gh[pousr]_|github_pat_|AKIA)[\w-]+|Bearer\s+[^\s",;]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi;
const secretAssignment = /\b(?:api[_ -]?key|authorization|password|credential|secret|access[_ -]?token)\s*[:=]\s*["']?[^\s"',;}]+/gi;
const encodedCharacters = /\\(?:u[\da-f]{4}|x[\da-f]{2})/i;

function isRecognizableJsonText(text: string, fields: Set<string>): boolean {
  if (!/^\s*[\[{]/.test(text) || encodedCharacters.test(text)) return false;
  // Accept an unfinished string, while rejecting prose outside JSON strings and
  // object keys we cannot safely associate with the structured response.
  const tokens = /\s+|[\[{\]},:]|"(?:[^"\\]|\\[^])*"|"(?:(?:[^"\\]|\\[^])*)$|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null/giy;
  let position = 0;
  let recognizedKey = false;
  while (position < text.length) {
    tokens.lastIndex = position;
    const match = tokens.exec(text);
    if (!match) return false;
    position = tokens.lastIndex;
    if (match[0].startsWith('"') && match[0].endsWith('"') && /^\s*:/.test(text.slice(position))) {
      try {
        if (!fields.has(JSON.parse(match[0]))) return false;
      } catch { return false; }
      recognizedKey = true;
    }
  }
  return recognizedKey;
}

type CapturedContent = {
  format: 'json' | 'text' | 'omitted';
  content?: unknown;
  truncated: boolean;
  omittedProperties?: number;
  omissionReason?: 'UNAVAILABLE' | 'UNRECOGNIZED_TEXT' | 'UNSAFE_CONTENT' | 'SCAN_LIMIT';
};

export interface InvalidOutputAttempt extends CapturedContent {
  executionId: string;
  attempt: number;
  agent: LlmRequest<unknown>['agent'];
  stage: string;
  model: string;
  promptVersion: string;
  schemaVersion?: string;
  candidateRevision?: number;
  latencyMs: number;
  usage: LlmUsage | null;
  finishReason?: string;
  failure?: LlmDiagnosticFailure;
  parsing?: LlmProviderDiagnostics['parsingFailure'];
  normalization: { jsonContainersDecoded: number; agentNormalizerRan: boolean };
}

export function sanitizeInvalidOutput(
  request: LlmRequest<unknown>, value: unknown, protectedSources: readonly string[], suppressText: boolean,
): CapturedContent {
  const omitted = (reason: NonNullable<CapturedContent['omissionReason']>): CapturedContent =>
    ({ format: 'omitted', truncated: reason === 'SCAN_LIMIT', omissionReason: reason });
  if (value === undefined) return omitted('UNAVAILABLE');
  if (suppressText) return omitted('UNSAFE_CONTENT');
  const fields = schemaFields(request.schema);
  const secrets = Object.entries(process.env).flatMap(([key, entry]) =>
    entry?.trim() && /(?:API[_-]?KEY|PASSWORD|SECRET|TOKEN|CREDENTIAL|AUTHORIZATION)(?:$|_)/i.test(key) ? [entry.trim()] : []);
  const protectedTexts = [...protectedSources, ...request.messages.map(message => message.content)].filter(Boolean);
  const exact = new Set([...secrets, ...protectedTexts, ...protectedTexts.map(text => JSON.stringify(text).slice(1, -1))]);
  const excerpts = new Set<string>();
  for (const text of protectedTexts) {
    const words = text.toLowerCase().match(wordPattern) ?? [];
    for (let index = 0; index <= words.length - EXCERPT_WORDS; index++) {
      excerpts.add(words.slice(index, index + EXCERPT_WORDS).join(' '));
    }
  }

  let visitedChars = 0;
  let remaining = MAX_CONTENT_BYTES;
  let truncated = false;
  let omittedProperties = 0;
  function sanitizeText(text: string): string {
    visitedChars += text.length;
    if (visitedChars > MAX_SCAN_CHARS) throw new Error('SCAN_LIMIT');
    if (privateMarkup.test(text) || privateProperty.test(text) || encodedCharacters.test(text)) throw new Error('UNSAFE_CONTENT');
    for (const literal of exact) if (literal) text = text.replaceAll(literal, '[REDACTED]');
    text = text.replace(tokenPattern, '[REDACTED]').replace(secretAssignment, '[REDACTED]');
    const words = [...text.matchAll(wordPattern)];
    const ranges: [number, number][] = [];
    for (let index = 0; index <= words.length - EXCERPT_WORDS; index++) {
      const endWord = words[index + EXCERPT_WORDS - 1];
      if (!excerpts.has(words.slice(index, index + EXCERPT_WORDS).map(word => word[0].toLowerCase()).join(' '))) continue;
      const start = words[index].index;
      const end = endWord.index + endWord[0].length;
      const last = ranges.at(-1);
      if (last && last[1] >= start) last[1] = end;
      else ranges.push([start, end]);
    }
    for (const [start, end] of ranges.reverse()) text = text.slice(0, start) + '[REDACTED]' + text.slice(end);
    return text;
  }

  function fitText(text: string): string {
    const bytes = Buffer.byteLength(JSON.stringify(text));
    if (bytes <= remaining) {
      remaining -= bytes;
      return text;
    }
    truncated = true;
    const fitted = text.slice(0, Math.max(0, Math.floor((remaining - 2) / 6)));
    remaining = 0;
    return fitted;
  }

  function visit(item: unknown, depth: number): unknown {
    remaining -= 32;
    if (remaining <= 0 || depth > 12) {
      truncated = true;
      return null;
    }
    if (typeof item === 'string') return fitText(sanitizeText(item));
    if (item === null || typeof item === 'boolean' || typeof item === 'number') return item;
    if (Array.isArray(item)) {
      const children = [];
      for (const child of item) {
        if (remaining <= 0) { truncated = true; break; }
        children.push(visit(child, depth + 1));
      }
      return children;
    }
    if (typeof item !== 'object' || Object.getPrototypeOf(item) !== Object.prototype) throw new Error('UNSAFE_CONTENT');
    const safe: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(item)) {
      if (!fields.has(key)) { omittedProperties++; continue; }
      remaining -= Buffer.byteLength(JSON.stringify(key)) + 2;
      if (remaining <= 0) { truncated = true; break; }
      safe[key] = visit(child, depth + 1);
    }
    return safe;
  }

  try {
    if (typeof value === 'string') {
      if (value.length > MAX_SCAN_CHARS) return omitted('SCAN_LIMIT');
      // Only retain structured-looking text with recognizable fields. Unknown keys in an
      // unparseable response cannot be safely separated from their contents.
      if (!isRecognizableJsonText(value, fields)) return omitted('UNRECOGNIZED_TEXT');
      return { format: 'text', content: fitText(sanitizeText(value)), truncated };
    }
    const content = visit(value, 0);
    return { format: 'json', content, truncated, ...(omittedProperties ? { omittedProperties } : {}) };
  } catch (error) {
    return omitted(error instanceof Error && error.message === 'SCAN_LIMIT' ? 'SCAN_LIMIT' : 'UNSAFE_CONTENT');
  }
}

export async function writeInvalidOutputArtifacts(
  directory: string, outputs: readonly InvalidOutputAttempt[] | undefined,
): Promise<number[]> {
  const failed: number[] = [];
  for (const output of outputs ?? []) {
    try {
      await writeFile(join(directory, `invalid-output-attempt-${output.attempt}.json`), `${JSON.stringify(output, null, 2)}\n`,
        { flag: 'wx', mode: 0o600 });
    } catch {
      failed.push(output.attempt);
    }
  }
  return failed;
}
