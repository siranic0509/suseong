import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_SECTIONS = 20;
const MAX_BATCH_CASES = 10;
const MAX_TOTAL_CHARS = 36000;

interface SummarizeSectionInput {
  subtitle?: string;
  legalBasis?: string;
  findingDetails?: string;
}

interface BatchCaseInput {
  id?: string;
  title?: string;
  sections?: SummarizeSectionInput[];
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function formatSectionsForPrompt(
  title: string,
  sections: SummarizeSectionInput[],
  maxPerField = 12000
): string {
  const blocks: string[] = [];
  if (title) {
    blocks.push(`제목: ${title}`);
  }

  sections.forEach((sec, idx) => {
    const subtitle = normalizeText(sec.subtitle, 300);
    const legal = normalizeText(sec.legalBasis, maxPerField);
    const finding = normalizeText(sec.findingDetails, maxPerField);
    if (!legal && !finding) return;

    const prefix =
      sections.length > 1 ? `[세부항목 ${idx + 1}${subtitle ? `: ${subtitle}` : ''}]` : '';
    const partLines: string[] = [];
    if (prefix) partLines.push(prefix);
    if (legal) partLines.push(`관계법령 및 판단기준:\n${legal}`);
    if (finding) partLines.push(`감사결과 확인된 문제점:\n${finding}`);
    blocks.push(partLines.join('\n\n'));
  });

  return blocks.join('\n\n---\n\n').slice(0, MAX_TOTAL_CHARS);
}

function isRateLimitError(msg: string): boolean {
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
}

function isDailyQuotaExhausted(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('perday') ||
    lower.includes('per_day') ||
    lower.includes('daily') ||
    lower.includes('requests_per_day') ||
    lower.includes('rpd')
  );
}

function isRetryableGeminiError(msg: string): boolean {
  if (isRateLimitError(msg) && isDailyQuotaExhausted(msg)) {
    return false;
  }
  return (
    isRateLimitError(msg) ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('ETIMEDOUT')
  );
}

function getBackoffMs(msg: string, attempt: number): number {
  const retryMatch = msg.match(/retry\s*(?:in|after)\s*([\d.]+)\s*s/i);
  if (retryMatch) {
    const parsedSec = Number(retryMatch[1]);
    if (Number.isFinite(parsedSec) && parsedSec > 0 && parsedSec <= 12) {
      return Math.ceil(parsedSec * 1000) + 300;
    }
  }
  return isRateLimitError(msg) ? 2000 * attempt : 800 * attempt;
}

const SINGLE_SYSTEM_INSTRUCTION =
  '당신은 대한민국 공공기관 감사보고서 요약 전문가입니다. ' +
  '제시된 감사사례의 [관계법령 및 판단기준]과 [감사결과 확인된 문제점]의 핵심 내용을 한국어 1~2문장(1줄~2줄 분량)으로 간결하고 명확하게 요약하세요. ' +
  '핵심 법령·판단기준상 의무와 실제 감사에서 확인된 부적정 사실을 함께 담아야 하며, ' +
  '마크다운 기호(** 등), 글머리 기호, 번호 매기기, 불필요한 머리말("요약:" 등) 없이 자연스러운 평문 문장만 출력하세요. ' +
  '제공된 본문에 없는 내용은 절대 추측하거나 덧붙이지 마세요.';

const BATCH_SYSTEM_INSTRUCTION =
  '당신은 대한민국 공공기관 감사보고서 요약 전문가입니다. ' +
  '입력으로 여러 개의 감사사례(=== CASE_ID: ... ===)가 주어집니다. ' +
  '각 감사사례마다 [관계법령 및 판단기준]과 [감사결과 확인된 문제점]의 핵심 내용을 한국어 1~2문장(1줄~2줄 분량)으로 간결하고 정확하게 요약하여 JSON 배열로 반환하세요. ' +
  '모든 입력 CASE_ID를 빠짐없이 포함하고 id 값을 정확히 유지하세요. ' +
  'summary에는 마크다운 기호(** 등), 글머리 기호, 번호 매기기 없이 자연스러운 평문 문장만 작성하고, 제공된 본문에 없는 사실은 추측하지 마세요.';

let hydrogenCooldownUntil = 0;

function getSummaryModelsToTry(): Array<{ model: string; thinkingLevel: ThinkingLevel }> {
  const now = Date.now();
  if (now < hydrogenCooldownUntil) {
    return [{ model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL }];
  }
  return [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
  ];
}

function markModelRateLimited(model: string, msg: string): void {
  if (model === 'gemini-4-hydrogen') {
    const cooldownMs = isDailyQuotaExhausted(msg) ? 30 * 60 * 1000 : 90 * 1000;
    hydrogenCooldownUntil = Date.now() + cooldownMs;
  }
}

async function generateSummaryWithRetry(promptText: string): Promise<string> {
  const ai = getGeminiClient();
  const modelsToTry = getSummaryModelsToTry();
  let lastError: unknown = null;

  for (const candidate of modelsToTry) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: promptText,
          config: {
            thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
            systemInstruction: SINGLE_SYSTEM_INSTRUCTION,
          },
        });

        const summary = (response.text || '').trim();
        if (!summary) {
          throw new Error('EMPTY_MODEL_RESPONSE');
        }
        return summary;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (isRateLimitError(msg)) {
          markModelRateLimited(candidate.model, msg);
          if (candidate.model === 'gemini-4-hydrogen' || isDailyQuotaExhausted(msg)) {
            break;
          }
        }
        if (!isRetryableGeminiError(msg) || attempt === maxAttempts) {
          if (isRateLimitError(msg)) {
            break;
          }
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, getBackoffMs(msg, attempt)));
      }
    }
  }

  throw lastError;
}

async function generateBatchSummariesWithRetry(
  items: Array<{ id: string; text: string }>
): Promise<Array<{ id: string; summary: string }>> {
  const ai = getGeminiClient();
  const modelsToTry = getSummaryModelsToTry();
  let lastError: unknown = null;

  const combinedPrompt = items
    .map((item) => `=== CASE_ID: ${item.id} ===\n${item.text}`)
    .join('\n\n==============================\n\n')
    .slice(0, MAX_TOTAL_CHARS);

  for (const candidate of modelsToTry) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: combinedPrompt,
          config: {
            thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: {
                    type: Type.STRING,
                    description: '입력의 CASE_ID 그대로 반환',
                  },
                  summary: {
                    type: Type.STRING,
                    description:
                      '관계법령 및 판단기준과 확인된 문제점을 1~2문장으로 요약한 한국어 평문',
                  },
                },
                required: ['id', 'summary'],
              },
            },
            systemInstruction: BATCH_SYSTEM_INSTRUCTION,
          },
        });

        const rawJson = (response.text || '[]').trim();
        const parsed = JSON.parse(rawJson) as Array<{ id?: unknown; summary?: unknown }>;
        if (!Array.isArray(parsed)) {
          throw new Error('INVALID_BATCH_JSON');
        }

        return parsed
          .filter(
            (row): row is { id: string; summary: string } =>
              typeof row?.id === 'string' && typeof row?.summary === 'string'
          )
          .map((row) => ({
            id: row.id.trim(),
            summary: row.summary.trim().slice(0, 1000),
          }))
          .filter((row) => row.id.length > 0 && row.summary.length > 0);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (isRateLimitError(msg)) {
          markModelRateLimited(candidate.model, msg);
          if (candidate.model === 'gemini-4-hydrogen' || isDailyQuotaExhausted(msg)) {
            break;
          }
        }
        if (!isRetryableGeminiError(msg) || attempt === maxAttempts) {
          if (isRateLimitError(msg)) {
            break;
          }
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, getBackoffMs(msg, attempt)));
      }
    }
  }

  throw lastError;
}

function handleGeminiRouteError(err: unknown, res: Response): void {
  const message = err instanceof Error ? err.message : String(err);
  console.error('[Gemini Summarize Error]', message);

  if (message === 'GEMINI_API_KEY_MISSING') {
    res.status(503).json({
      error:
        'GEMINI_API_KEY가 설정되지 않았습니다. Settings > Secrets 패널에서 API 키를 확인해 주세요.',
    });
    return;
  }

  if (
    message.includes('PERMISSION_DENIED') ||
    message.includes('API_KEY_INVALID') ||
    message.includes('403')
  ) {
    res.status(403).json({
      error:
        'Gemini API 키 인증에 실패했습니다. Settings > Secrets 패널에서 API 키를 확인해 주세요.',
    });
    return;
  }

  if (isRateLimitError(message)) {
    if (isDailyQuotaExhausted(message)) {
      res.status(429).json({
        error:
          '오늘의 Gemini API 무료 일일 사용량(RPD)이 소진되었습니다. 한도가 초기화되는 다음 날 다시 시도하거나, Settings > Secrets 패널에서 결제가 연결된 API 키로 변경해 주세요.',
        quotaType: 'daily',
      });
      return;
    }

    const retryMatch = message.match(/retry\s*(?:in|after)\s*([\d.]+)\s*s/i);
    const waitHint = retryMatch
      ? `약 ${Math.ceil(Number(retryMatch[1]))}초`
      : '잠시(약 1분)';
    res.status(429).json({
      error: `분당 AI 요약 요청 한도(RPM/TPM)에 도달했습니다. ${waitHint} 후 다시 시도해 주세요. (무료 티어는 분당·일일 호출 횟수가 제한되어 있습니다)`,
      quotaType: 'rate',
    });
    return;
  }

  res.status(500).json({
    error: 'AI 핵심요약을 생성하는 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
  });
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  app.post('/api/summarize', async (req: Request, res: Response) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        res.status(400).json({ error: '요청 본문 형식이 올바르지 않습니다.' });
        return;
      }

      const title = normalizeText((body as Record<string, unknown>).title, 300);
      const rawSections = (body as Record<string, unknown>).sections;

      let sections: SummarizeSectionInput[] = [];
      if (Array.isArray(rawSections)) {
        sections = rawSections
          .slice(0, MAX_SECTIONS)
          .filter(
            (item): item is SummarizeSectionInput =>
              Boolean(item && typeof item === 'object')
          );
      } else {
        sections = [
          {
            legalBasis: normalizeText((body as Record<string, unknown>).legalBasis, 15000),
            findingDetails: normalizeText(
              (body as Record<string, unknown>).findingDetails,
              15000
            ),
          },
        ];
      }

      const hasContent = sections.some(
        (s) =>
          normalizeText(s.legalBasis, 12000).length > 0 ||
          normalizeText(s.findingDetails, 12000).length > 0
      );
      if (!hasContent) {
        res.status(400).json({
          error: '요약할 관계법령 및 판단기준 또는 감사결과 문제점 본문이 없습니다.',
        });
        return;
      }

      const promptText = formatSectionsForPrompt(title, sections);
      const summary = await generateSummaryWithRetry(promptText);
      res.json({ summary });
    } catch (err) {
      handleGeminiRouteError(err, res);
    }
  });

  app.post('/api/summarize-batch', async (req: Request, res: Response) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        res.status(400).json({ error: '일괄 요약 요청 본문 형식이 올바르지 않습니다.' });
        return;
      }

      const rawCases = (body as Record<string, unknown>).cases;
      if (!Array.isArray(rawCases) || rawCases.length === 0) {
        res.status(400).json({ error: '요약할 감사사례 목록이 비어 있습니다.' });
        return;
      }

      const prepared: Array<{ id: string; text: string }> = [];
      for (const rawItem of rawCases.slice(0, MAX_BATCH_CASES)) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const item = rawItem as BatchCaseInput;
        const id = normalizeText(item.id, 128);
        if (!id) continue;
        const title = normalizeText(item.title, 300);
        const sections = Array.isArray(item.sections)
          ? item.sections
              .slice(0, MAX_SECTIONS)
              .filter(
                (s): s is SummarizeSectionInput => Boolean(s && typeof s === 'object')
              )
          : [];
        const text = formatSectionsForPrompt(title, sections, 2500).slice(0, 4500);
        if (text) {
          prepared.push({ id, text });
        }
      }

      if (prepared.length === 0) {
        res.status(400).json({ error: '요약 가능한 감사사례 본문이 없습니다.' });
        return;
      }

      const summaries = await generateBatchSummariesWithRetry(prepared);
      res.json({ summaries });
    } catch (err) {
      handleGeminiRouteError(err, res);
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: '요청한 API 경로를 찾을 수 없습니다.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
