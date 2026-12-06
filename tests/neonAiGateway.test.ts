import { describe, expect, test } from 'bun:test';
import { AbortTaskRunError } from '@trigger.dev/sdk';
import { Hono } from 'hono';
import {
  buildNeonAiChatCompletionsUrl,
  buildNeonAiChatRequestBody,
  buildNeonAiGatewayHeaders,
  buildNeonAiGeminiGenerateContentUrl,
  buildNeonAiImageRequest,
  DEFAULT_NEON_AI_IMAGE_MODEL,
  DEFAULT_NEON_AI_TEXT_MODEL,
  extractGatewayErrorDetails,
  extractGatewayImageUrl,
  extractGatewayText,
  getNeonAiGatewayConfig,
  getNeonAiImageModel,
  getNeonAiTextModel,
  normalizeNeonAiGatewayBaseUrl,
  parseGatewayErrorText,
  readGatewayStreamingDelta,
  resolveGatewayErrorHttpStatus,
  sanitizeNeonAiChatRequestBody,
} from '../server/lib/neonAiGateway';
import { createAiClusterHandler } from '../server/lib/canvasAi';
import type { AuthScope } from '../server/lib/auth';
import {
  AiGatewayRetryableError,
  callAiGatewayChat,
  callAiGatewayImage,
} from '../trigger/lib/aiGatewayClient';

const TEST_BASE_URL = 'https://br-test-branch-api.ai.c-5.ap-southeast-1.aws.neon.tech';
const TEST_TOKEN = 'nt_test_dummy_token_12345';

const TEST_SCOPE: AuthScope = {
  actorUserId: 'user_gw_test',
  actorEmail: 'gw@example.test',
  actorEmailVerified: true,
  actorName: 'Gateway Tester',
  dataOwnerId: 'user_gw_test',
  workspaceId: 'default',
  authType: 'clerk',
  claims: { sub: 'user_gw_test' },
};

describe('Neon AI Gateway URL & configuration normalization', () => {
  test('normalizes bare host, trailing slash, /v1, and /v1/ identically', () => {
    expect(normalizeNeonAiGatewayBaseUrl(TEST_BASE_URL)).toBe(TEST_BASE_URL);
    expect(normalizeNeonAiGatewayBaseUrl(`${TEST_BASE_URL}/`)).toBe(TEST_BASE_URL);
    expect(normalizeNeonAiGatewayBaseUrl(`${TEST_BASE_URL}/v1`)).toBe(TEST_BASE_URL);
    expect(normalizeNeonAiGatewayBaseUrl(`${TEST_BASE_URL}/v1/`)).toBe(TEST_BASE_URL);
    expect(normalizeNeonAiGatewayBaseUrl(`  ${TEST_BASE_URL}///V1///  `)).toBe(TEST_BASE_URL);
    expect(normalizeNeonAiGatewayBaseUrl('')).toBe('');
    expect(normalizeNeonAiGatewayBaseUrl(undefined)).toBe('');

    expect(buildNeonAiChatCompletionsUrl(`${TEST_BASE_URL}/v1/`)).toBe(
      `${TEST_BASE_URL}/v1/chat/completions`,
    );
    expect(buildNeonAiGeminiGenerateContentUrl(`${TEST_BASE_URL}/v1`, 'gemini-3-1-flash-image')).toBe(
      `${TEST_BASE_URL}/gemini/v1beta/models/gemini-3-1-flash-image:generateContent`,
    );
  });

  test('resolves NEON_AI_* model defaults and NEVER falls back to OPENROUTER_* slugs', () => {
    const legacyEnv = {
      OPENROUTER_TEXT_MODEL: 'deepseek/deepseek-v4-flash',
      OPENROUTER_IMAGE_MODEL: 'bytedance-seed/seedream-4.5',
    };

    expect(getNeonAiTextModel(undefined, legacyEnv)).toBe(DEFAULT_NEON_AI_TEXT_MODEL);
    expect(getNeonAiImageModel(undefined, legacyEnv)).toBe(DEFAULT_NEON_AI_IMAGE_MODEL);

    const customEnv = {
      ...legacyEnv,
      NEON_AI_TEXT_MODEL: 'gpt-5-mini',
      NEON_AI_IMAGE_MODEL: 'gemini-3-pro-image',
    };
    expect(getNeonAiTextModel(undefined, customEnv)).toBe('gpt-5-mini');
    expect(getNeonAiImageModel(undefined, customEnv)).toBe('gemini-3-pro-image');
  });

  test('requires both NEON_AI_GATEWAY_BASE_URL and NEON_AI_GATEWAY_TOKEN and omits OpenRouter headers', () => {
    expect(getNeonAiGatewayConfig({}, { NEON_AI_GATEWAY_TOKEN: TEST_TOKEN })).toBeNull();
    expect(getNeonAiGatewayConfig({}, { NEON_AI_GATEWAY_BASE_URL: TEST_BASE_URL })).toBeNull();
    expect(
      getNeonAiGatewayConfig(
        {},
        {
          NEON_AI_GATEWAY_BASE_URL: `${TEST_BASE_URL}/v1/`,
          NEON_AI_GATEWAY_TOKEN: `  ${TEST_TOKEN}  `,
        },
      ),
    ).toEqual({
      baseUrl: TEST_BASE_URL,
      token: TEST_TOKEN,
    });

    const headers = buildNeonAiGatewayHeaders(TEST_TOKEN);
    expect(headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TEST_TOKEN}`,
    });
    expect(headers['HTTP-Referer']).toBeUndefined();
    expect(headers['X-Title']).toBeUndefined();
  });
});

describe('extractGatewayText & streaming block normalization', () => {
  test('extracts string content verbatim and ignores reasoning blocks in array content', () => {
    expect(extractGatewayText('plain text response')).toBe('plain text response');
    expect(extractGatewayText(' leading space ')).toBe(' leading space ');

    const geminiBlocks = [
      { type: 'text', text: '{"ok":', thoughtSignature: 'sig-1' },
      { type: 'text', text: 'true}', thoughtSignature: 'sig-2' },
    ];
    expect(extractGatewayText(geminiBlocks)).toBe('{"ok":true}');

    const claudeReasoningAndText = [
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Let me think...' }] },
      { type: 'reasoning', text: 'Should never leak into JSON' },
      { type: 'text', text: '{"title":"Architecture","nodes":[]}' },
    ];
    expect(extractGatewayText(claudeReasoningAndText)).toBe('{"title":"Architecture","nodes":[]}');
    expect(JSON.parse(extractGatewayText(claudeReasoningAndText))).toEqual({
      title: 'Architecture',
      nodes: [],
    });

    expect(extractGatewayText(null)).toBe('');
    expect(extractGatewayText(undefined)).toBe('');
  });

  test('readGatewayStreamingDelta handles both string and array delta chunks', () => {
    expect(
      readGatewayStreamingDelta({
        choices: [{ delta: { content: 'chunk-1 ' } }],
      }),
    ).toBe('chunk-1 ');

    expect(
      readGatewayStreamingDelta({
        choices: [
          {
            delta: {
              content: [
                { type: 'reasoning', summary: [{ text: 'hidden' }] },
                { type: 'text', text: 'chunk-2', thoughtSignature: 'abc' },
              ],
            },
          },
        ],
      }),
    ).toBe('chunk-2');
  });
});

describe('Parameter compatibility sanitization', () => {
  test('strips parallel_tool_calls: false and OpenRouter-only keys', () => {
    const sanitized = sanitizeNeonAiChatRequestBody({
      model: 'gemini-3-flash',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.4,
      parallel_tool_calls: false,
      provider: { order: ['Google'] },
      transforms: ['middle-out'],
      route: 'fallback',
      modalities: ['image', 'text'],
      image_config: { aspect_ratio: '1:1' },
    });

    expect(sanitized).toEqual({
      model: 'gemini-3-flash',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.4,
    });
    expect('parallel_tool_calls' in sanitized).toBe(false);
    expect('provider' in sanitized).toBe(false);
    expect('transforms' in sanitized).toBe(false);
    expect('route' in sanitized).toBe(false);
    expect('modalities' in sanitized).toBe(false);
    expect('image_config' in sanitized).toBe(false);
  });

  test('omits temperature and reasoning_effort for gemini-4-argon and gemini-4-carbon', () => {
    for (const model of ['gemini-4-argon', 'gemini-4-carbon']) {
      const body = buildNeonAiChatRequestBody({
        model,
        messages: [{ role: 'user', content: 'plan' }],
        temperature: 0.7,
        reasoningEffort: 'high',
        parallelToolCalls: false,
        stream: false,
      });

      expect(body.model).toBe(model);
      expect('temperature' in body).toBe(false);
      expect('reasoning_effort' in body).toBe(false);
      expect('parallel_tool_calls' in body).toBe(false);
    }

    const normalBody = buildNeonAiChatRequestBody({
      model: 'gemini-3-flash',
      messages: [{ role: 'user', content: 'plan' }],
      temperature: 0.2,
      reasoningEffort: 'medium',
      stream: false,
    });
    expect(normalBody.temperature).toBe(0.2);
    expect(normalBody.reasoning_effort).toBe('medium');
  });
});

describe('Image generation request building & response parsing', () => {
  const sampleBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

  test('uses native Gemini generateContent route for gemini-* image models with aspectRatio, imageSize, and referenceImages', () => {
    const req = buildNeonAiImageRequest(`${TEST_BASE_URL}/v1/`, TEST_TOKEN, {
      prompt: 'Isometric neon diagram',
      size: '1536x1024',
      imageSize: '2K',
      model: 'gemini-3-1-flash-image',
      referenceImages: [{ mimeType: 'image/png', base64: sampleBase64 }],
    });

    expect(req.route).toBe('gemini_generate_content');
    expect(req.url).toBe(
      `${TEST_BASE_URL}/gemini/v1beta/models/gemini-3-1-flash-image:generateContent`,
    );
    expect(req.init.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TEST_TOKEN}`,
    });

    const parsedBody = JSON.parse(req.init.body) as {
      contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
      generationConfig: {
        responseModalities: string[];
        imageConfig: { imageSize: string; aspectRatio: string };
      };
    };
    expect(parsedBody.contents[0].role).toBe('user');
    expect(parsedBody.contents[0].parts).toEqual([
      { inlineData: { mimeType: 'image/png', data: sampleBase64 } },
      { text: 'Isometric neon diagram' },
    ]);
    expect(parsedBody.generationConfig).toEqual({
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: { imageSize: '2K', aspectRatio: '3:2' },
    });
  });

  test('filters thought: true draft inlineData parts and extracts final image from Gemini generateContent', () => {
    const responsePayload = {
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: 'sketching composition...' },
              {
                thought: true,
                inlineData: { mimeType: 'image/png', data: 'RFJBRlRfVEhPVUdIVF9JTUFHRQ==' },
              },
              { text: 'Final rendered illustration.' },
              {
                inlineData: { mimeType: 'image/webp', data: sampleBase64 },
              },
            ],
          },
        },
      ],
    };

    expect(extractGatewayImageUrl(responsePayload)).toBe(`data:image/webp;base64,${sampleBase64}`);
  });

  test('uses Chat Completions route for non-Gemini image models and parses content[] image_url blocks', async () => {
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> | null = null;

    const result = await callAiGatewayImage({
      baseUrl: TEST_BASE_URL,
      token: TEST_TOKEN,
      model: 'custom-image-model',
      prompt: 'Clean minimalist vector icon',
      fetchImpl: (async (url, init) => {
        capturedUrl = String(url);
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            model: 'custom-image-model',
            choices: [
              {
                message: {
                  content: [
                    { type: 'text', text: 'Here is your image.' },
                    {
                      type: 'image_url',
                      image_url: { url: `data:image/png;base64,${sampleBase64}` },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    expect(capturedUrl).toBe(`${TEST_BASE_URL}/v1/chat/completions`);
    expect(capturedBody).toEqual({
      model: 'custom-image-model',
      messages: [{ role: 'user', content: 'Clean minimalist vector icon' }],
    });
    expect(result).toEqual({
      imageUrl: `data:image/png;base64,${sampleBase64}`,
      model: 'custom-image-model',
    });
  });

  test('callAiGatewayImage calls native Gemini endpoint for default gemini-3-1-flash-image', async () => {
    let capturedUrl = '';
    const result = await callAiGatewayImage({
      baseUrl: `${TEST_BASE_URL}/v1`,
      token: TEST_TOKEN,
      prompt: 'Minimalist blueprint',
      size: '1024x1536',
      fetchImpl: (async (url) => {
        capturedUrl = String(url);
        return new Response(
          JSON.stringify({
            modelVersion: 'gemini-3-1-flash-image',
            candidates: [
              {
                content: {
                  parts: [
                    { thought: true, inlineData: { mimeType: 'image/png', data: 'QUJD' } },
                    { inlineData: { mimeType: 'image/png', data: sampleBase64 } },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    expect(capturedUrl).toBe(
      `${TEST_BASE_URL}/gemini/v1beta/models/gemini-3-1-flash-image:generateContent`,
    );
    expect(result.imageUrl).toBe(`data:image/png;base64,${sampleBase64}`);
    expect(result.model).toBe('gemini-3-1-flash-image');
  });
});

describe('Error response parsing & status / Retry-After preservation', () => {
  test('parses both { error: { message } } and flat { error_code, message } payloads', () => {
    expect(
      parseGatewayErrorText(
        JSON.stringify({ error: { message: 'unknown model deepseek/deepseek-v4-flash' } }),
        400,
      ),
    ).toEqual({
      message: 'unknown model deepseek/deepseek-v4-flash',
    });

    expect(
      parseGatewayErrorText(
        JSON.stringify({
          error_code: 'REQUEST_LIMIT_EXCEEDED',
          message: 'Workspace request quota exceeded',
        }),
        429,
      ),
    ).toEqual({
      message: 'Workspace request quota exceeded',
      errorCode: 'REQUEST_LIMIT_EXCEEDED',
    });

    expect(
      extractGatewayErrorDetails({
        error_code: 'REQUEST_LIMIT_EXCEEDED',
      }),
    ).toEqual({
      message: 'REQUEST_LIMIT_EXCEEDED',
      errorCode: 'REQUEST_LIMIT_EXCEEDED',
    });

    expect(resolveGatewayErrorHttpStatus(401)).toBe(401);
    expect(resolveGatewayErrorHttpStatus(403)).toBe(403);
    expect(resolveGatewayErrorHttpStatus(413)).toBe(413);
    expect(resolveGatewayErrorHttpStatus(429)).toBe(429);
    expect(resolveGatewayErrorHttpStatus(502)).toBe(502);
    expect(resolveGatewayErrorHttpStatus(500)).toBe(502);
  });

  test('callAiGatewayChat handles reasoning+text non-streaming response and 429 REQUEST_LIMIT_EXCEEDED with Retry-After', async () => {
    const okResult = await callAiGatewayChat({
      baseUrl: `${TEST_BASE_URL}/v1/`,
      token: TEST_TOKEN,
      model: 'gemini-4-argon',
      temperature: 0.9,
      reasoningEffort: 'high',
      parallelToolCalls: false,
      messages: [{ role: 'user', content: 'Return JSON' }],
      fetchImpl: (async (url, init) => {
        expect(String(url)).toBe(`${TEST_BASE_URL}/v1/chat/completions`);
        const reqBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        expect('temperature' in reqBody).toBe(false);
        expect('reasoning_effort' in reqBody).toBe(false);
        expect('parallel_tool_calls' in reqBody).toBe(false);
        return new Response(
          JSON.stringify({
            model: 'gemini-4-argon',
            choices: [
              {
                message: {
                  content: [
                    { type: 'reasoning', summary: [{ text: 'thinking' }] },
                    { type: 'text', text: '{"answer":42}', thoughtSignature: 'ts-1' },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    expect(okResult.content).toBe('{"answer":42}');

    let rateLimitErr: unknown;
    try {
      await callAiGatewayChat({
        baseUrl: TEST_BASE_URL,
        token: TEST_TOKEN,
        messages: [{ role: 'user', content: 'hello' }],
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              error_code: 'REQUEST_LIMIT_EXCEEDED',
              message: 'Too many requests for endpoint',
            }),
            {
              status: 429,
              headers: {
                'Content-Type': 'application/json',
                'Retry-After': '7',
              },
            },
          )) as typeof fetch,
      });
    } catch (err) {
      rateLimitErr = err;
    }

    expect(rateLimitErr).toBeInstanceOf(AiGatewayRetryableError);
    expect((rateLimitErr as AiGatewayRetryableError).status).toBe(429);
    expect((rateLimitErr as AiGatewayRetryableError).retryAfterMs).toBe(7000);
    expect((rateLimitErr as AiGatewayRetryableError).errorCode).toBe('REQUEST_LIMIT_EXCEEDED');
    expect((rateLimitErr as AiGatewayRetryableError).message).toContain('REQUEST_LIMIT_EXCEEDED');

    // Non-retryable 413 payload too large aborts immediately
    await expect(
      callAiGatewayChat({
        baseUrl: TEST_BASE_URL,
        token: TEST_TOKEN,
        messages: [{ role: 'user', content: 'huge' }],
        fetchImpl: (async () =>
          new Response(JSON.stringify({ error: { message: 'Payload too large' } }), {
            status: 413,
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(AbortTaskRunError);
  });

  test('sync Hono AI route preserves 429 status, Retry-After header, and parsed error_code', async () => {
    const app = new Hono();
    app.post(
      '/boards/ai-cluster',
      createAiClusterHandler({
        authenticate: async () => ({ ok: true as const, scope: TEST_SCOPE }),
        getGatewayConfig: () => ({ baseUrl: TEST_BASE_URL, token: TEST_TOKEN }),
        moderate: async () => 'allow',
        enforceUsage: async () => undefined,
        callAiGateway: async () =>
          new Response(
            JSON.stringify({
              error_code: 'REQUEST_LIMIT_EXCEEDED',
              message: 'Quota exceeded for this branch',
            }),
            {
              status: 429,
              headers: {
                'Content-Type': 'application/json',
                'Retry-After': '12',
              },
            },
          ),
      }),
    );

    const res = await app.request('/boards/ai-cluster', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ id: 's1', text: 'Improve onboarding' }],
      }),
    });

    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('12');
    const json = (await res.json()) as { error: string; code?: string; detail?: string };
    expect(json.error).toBe('Canvas clustering failed');
    expect(json.code).toBe('REQUEST_LIMIT_EXCEEDED');
    expect(json.detail).toBe('Quota exceeded for this branch');
  });
});
