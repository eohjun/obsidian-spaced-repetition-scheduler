/**
 * SRS Plugin Settings
 * Plugin settings types and default values
 */

import type { QuestionType } from '../core/domain/entities/quiz';
import type { AIProvider } from '../core/application/services/ai-service';
import { AI_PROVIDERS, getModelsByProvider, isDeprecatedModel, getModelConfig, getProviderConfig } from 'obsidian-llm-shared';

// =============================================================================
// Settings Interface
// =============================================================================

export interface SRSSettings {
  // LLM settings
  ai: AISettings;

  // Review settings
  review: ReviewSettings;

  // Quiz settings
  quiz: QuizSettings;

  // Notification settings
  notifications: NotificationSettings;

  // Exclude folders
  excludeFolders: string[];

  // Advanced settings
  advanced: AdvancedSettings;
}

export interface AISettings {
  provider: AIProvider;
  apiKeys: Partial<Record<AIProvider, string>>;
  model: string;
}

export interface ReviewSettings {
  dailyLimit: number;           // Max daily reviews (default 20)
  newCardsPerDay: number;       // New cards per day (default 10)
  groupSimilar: boolean;        // Group similar notes (default true)
  similarityThreshold: number;  // Similarity threshold (default 0.7)
  // Auto-registration not needed due to VE integration (autoRegister removed)
}

export interface QuizSettings {
  enabled: boolean;
  questionCount: number;
  types: QuestionType[];
  language: 'en' | 'ko';
  difficulty: 'easy' | 'medium' | 'hard' | 'mixed';
}

export interface NotificationSettings {
  enabled: boolean;
  reminderTime: string;         // "09:00" format
  showBadge: boolean;           // Show today's review count badge
}

export interface AdvancedSettings {
  debugMode: boolean;
  cacheEmbeddings: boolean;
  maxHistorySize: number;       // Max history entries to store
}

// =============================================================================
// Default Settings
// =============================================================================

export const DEFAULT_SETTINGS: SRSSettings = {
  ai: {
    provider: 'openai',
    apiKeys: {},
    model: AI_PROVIDERS.openai.defaultModel,
  },

  review: {
    dailyLimit: 20,
    newCardsPerDay: 10,
    groupSimilar: true,
    similarityThreshold: 0.7,
  },

  quiz: {
    enabled: true,
    questionCount: 5,
    types: ['multiple_choice', 'true_false', 'open_ended'],
    language: 'ko',
    difficulty: 'mixed',
  },

  notifications: {
    enabled: true,
    reminderTime: '09:00',
    showBadge: true,
  },

  excludeFolders: ['templates', 'attachments'],

  advanced: {
    debugMode: false,
    cacheEmbeddings: true,
    maxHistorySize: 20,
  },
};

// =============================================================================
// Provider Models
// =============================================================================

export interface ModelOption {
  id: string;
  name: string;
  description?: string;
}

function modelOptions(provider: AIProvider): ModelOption[] {
  return getModelsByProvider(provider)
    .filter((model) => !model.deprecated)
    .map((model) => ({
      id: model.id,
      name: model.displayName,
      description: `$${model.inputCostPer1M}/$${model.outputCostPer1M} per 1M input/output tokens`,
    }));
}

export const PROVIDER_MODELS: Record<AIProvider, ModelOption[]> = {
  claude: modelOptions('claude'),
  openai: modelOptions('openai'),
  gemini: modelOptions('gemini'),
  grok: modelOptions('grok'),
};

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Validate settings
 */
export function validateSettings(settings: SRSSettings): string[] {
  const errors: string[] = [];

  // Validate review settings
  if (settings.review.dailyLimit < 1 || settings.review.dailyLimit > 100) {
    errors.push('Daily review limit must be between 1-100.');
  }

  if (settings.review.similarityThreshold < 0.5 || settings.review.similarityThreshold > 1) {
    errors.push('Similarity threshold must be between 0.5-1.0.');
  }

  // Validate quiz settings
  if (settings.quiz.enabled && settings.quiz.questionCount < 1) {
    errors.push('Quiz question count must be at least 1.');
  }

  // Validate notification settings
  if (settings.notifications.enabled) {
    const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
    if (!timeRegex.test(settings.notifications.reminderTime)) {
      errors.push('Reminder time format is invalid (HH:MM).');
    }
  }

  return errors;
}

/**
 * Migrate settings (for version upgrades)
 *
 * Drops deprecated model ids (e.g. gemini-2.0-flash retiring 2026-06-01)
 * by swapping in the lib's current default for that provider.
 */
export function migrateSettings(oldSettings: Partial<SRSSettings>): SRSSettings {
  const merged: SRSSettings = {
    ...DEFAULT_SETTINGS,
    ...oldSettings,
    ai: {
      ...DEFAULT_SETTINGS.ai,
      ...oldSettings.ai,
      apiKeys: { ...DEFAULT_SETTINGS.ai.apiKeys, ...oldSettings.ai?.apiKeys },
    },
    review: { ...DEFAULT_SETTINGS.review, ...oldSettings.review },
    quiz: { ...DEFAULT_SETTINGS.quiz, ...oldSettings.quiz },
    notifications: { ...DEFAULT_SETTINGS.notifications, ...oldSettings.notifications },
    advanced: { ...DEFAULT_SETTINGS.advanced, ...oldSettings.advanced },
  };
  if (isDeprecatedModel(merged.ai.model) || getModelConfig(merged.ai.model)?.provider !== merged.ai.provider) {
    const fallback = getProviderConfig(merged.ai.provider)?.defaultModel;
    if (fallback) {
      console.warn(`[srs] Migrated invalid model ${merged.ai.model} → ${fallback}`);
      merged.ai.model = fallback;
    }
  }
  return merged;
}
