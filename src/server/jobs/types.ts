import type { GenerationConfig } from '@/lib/config';
import type { Guide } from '@/lib/guide-schema';
import type { PdfInspection } from '../pdf/inspect';

export type JobStatus =
  | 'queued'
  | 'inspecting'
  | 'generating'
  | 'verifying'
  | 'combining'
  | 'rendering'
  | 'done'
  | 'error'
  | 'canceled';

export type LectureStage = 'waiting' | 'generating' | 'verifying' | 'done' | 'error';

export type JobFile = { name: string; bytes: Uint8Array; pages: number; inspection: PdfInspection };

export type Job = {
  id: string;
  ip: string;
  /** sha256 of the creating browser's owner cookie. */
  ownerHash: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  status: JobStatus;
  progress: { lectures: Array<{ name: string; pages: number; stage: LectureStage; error?: string }> };
  /** Uploaded bytes; freed as soon as generation ends. */
  files: JobFile[];
  genConfig: GenerationConfig;
  /** One guide in combined mode; one per file in perFile mode. */
  guides?: Guide[];
  /** renderConfig hash → PDF bytes (max 3 entries). */
  pdfCache: Map<string, Uint8Array>;
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens: number; costUsd: number };
  estimateUsd: number;
  error?: string;
  abort: AbortController;
};

export const TERMINAL: JobStatus[] = ['done', 'error', 'canceled'];
export const isTerminal = (s: JobStatus) => TERMINAL.includes(s);

/** What GET /api/jobs/:id returns (no bytes, no internals). */
export type JobView = {
  id: string;
  status: JobStatus;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  progress: Job['progress'];
  usage: Job['usage'];
  estimateUsd: number;
  queuePosition: number | null;
  guides: Guide[] | null;
  error: string | null;
  expiresAt: number | null;
  /** 'guide' or 'quiz' (quiz-only mode). */
  output: 'guide' | 'quiz';
};
