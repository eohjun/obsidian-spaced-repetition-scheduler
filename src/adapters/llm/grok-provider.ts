/** Grok requests use the shared chat completions contract. */

import type {
  LLMMessage,
  LLMResponse,
  LLMGenerateOptions,
} from '../../core/domain/interfaces/llm-provider.interface';
import { BaseProvider } from './base-provider';
import {
  AI_PROVIDERS,
  getGrokHeaders,
  buildGrokBody,
  parseGrokResponse,
} from 'obsidian-llm-shared';

const GROK_API_ENDPOINT = `${AI_PROVIDERS.grok.endpoint}/chat/completions`;

export class GrokProvider extends BaseProvider {
  constructor(private readonly reasoningEffort?: 'none') {
    super();
  }

  readonly name = 'Grok';

  async generate(
    messages: LLMMessage[],
    options?: LLMGenerateOptions
  ): Promise<LLMResponse> {
    if (!this.isAvailable()) {
      return { success: false, content: '', error: 'API 키가 설정되지 않았습니다.' };
    }

    try {
      const body = buildGrokBody(messages, this.model, {
        reasoningEffort: this.reasoningEffort,
        maxTokens: options?.maxTokens,
        temperature: options?.temperature,
      });

      const json = await this.makeRequest<Record<string, unknown>>({
        url: GROK_API_ENDPOINT,
        method: 'POST',
        headers: getGrokHeaders(this.apiKey),
        body: JSON.stringify(body),
      });

      const result = parseGrokResponse(json);
      if (!result.success) {
        return { success: false, content: '', error: result.error };
      }

      return {
        success: true,
        content: result.text,
        usage: {
          promptTokens: result.usage.inputTokens,
          completionTokens: result.usage.outputTokens,
          totalTokens: result.usage.totalTokens,
        },
      };
    } catch (error) {
      return this.handleError(error);
    }
  }

  async testApiKey(apiKey: string): Promise<boolean> {
    try {
      const response = await this.makeRequest<{ data?: unknown[] }>({
        url: `${AI_PROVIDERS.grok.endpoint}/models`,
        method: 'GET',
        headers: getGrokHeaders(apiKey),
      });
      return Array.isArray(response?.data);
    } catch {
      return false;
    }
  }
}
