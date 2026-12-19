const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');

// Bundle the real adapters and shared registry, replacing only the Obsidian host.
function load(source, host = {}) {
  const { outputFiles } = buildSync({
    stdin: { contents: source, resolveDir: process.cwd() },
    external: ['obsidian'], bundle: true, format: 'cjs', write: false,
  });
  const mod = {};
  new Function('module', 'require', outputFiles[0].text)(mod, (name) => {
    assert.equal(name, 'obsidian');
    return host;
  });
  return mod.exports;
}

test('VE review scan bounds concurrent reads and retains index order and SM2 state', async () => {
  const { CalloutReviewRepository } = load("export * from './src/adapters/storage/callout-review-repository'", {
    normalizePath: p => p, TFile: class {},
  });
  const ids = Array.from({ length: 18 }, (_, i) => 'id' + i);
  let active = 0, peak = 0;
  const repo = new CalloutReviewRepository({ vault: { getAbstractFileByPath: () => null, adapter: {
    exists: async path => path !== 'id2.md',
    stat: async () => null,
    read: async path => {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, path === 'id0.md' ? 6 : 1));
      active--;
      if (path !== 'id1.md') return 'new note';
      const state = { noteId: 'id1', repetition: 5, interval: 3, easeFactor: 2.5, nextReview: '2024-01-01' };
      return '> [!srs]- review\n> ```json\n> ' + JSON.stringify(state) + '\n> ```';
    },
  } } });
  repo.setEmbeddingsReader({
    isAvailable: async () => true,
    readIndex: async () => ({ notes: Object.fromEntries(ids.map(id => [id, { path: id + '.md' }])) }),
  });
  const cards = await repo.getAllCards();
  assert.deepEqual(cards.map(c => c.noteId), ids.filter(id => id !== 'id2'));
  assert.equal(cards[0].sm2State.repetition, 0);
  assert.equal(cards[1].sm2State.repetition, 5);
  assert.ok(peak > 1 && peak <= 8, 'peak reads ' + peak);
});

test('settings save retains current review progress and clears a stale AI provider', async () => {
  const { Plugin, getAIService } = load(`
    export { default as Plugin } from './src/main';
    export * from './src/core/application/services/ai-service';
  `, { Plugin: class {}, PluginSettingTab: class {}, Modal: class {}, ItemView: class {} });
  const plugin = new Plugin();
  const key = 'srs-session-data';
  let data = { [key]: { reviewedTodayIds: [] }, ai: { provider: 'openai', apiKeys: { openai: 'fixture' } } };
  plugin.loadData = async () => structuredClone(data);
  plugin.saveData = async value => { data = structuredClone(value); };
  await plugin.loadSettings();
  plugin.initializeAI();
  assert.ok(getAIService().hasApiKey());
  plugin.sessionManager = { getPersistedData: () => ({ reviewedTodayIds: ['done'] }) };
  await plugin.saveSessionData();
  plugin.settings.ai.provider = 'claude';
  await plugin.saveSettings();
  assert.deepEqual(data[key].reviewedTodayIds, ['done']);
  assert.equal(getAIService(), null);
});

test('loaded provider models and UI options follow the active registry', () => {
  const { migrateSettings, PROVIDER_MODELS, AI_PROVIDERS, getModelsByProvider } = load(`
    export * from './src/settings/settings';
    export * from 'obsidian-llm-shared';
  `);
  for (const [provider, config] of Object.entries(AI_PROVIDERS)) {
    const ids = getModelsByProvider(provider).filter(m => !m.deprecated).map(m => m.id);
    assert.deepEqual(PROVIDER_MODELS[provider].map(m => m.id), ids);
    assert.ok(ids.includes(config.defaultModel));
    const other = AI_PROVIDERS[provider === 'openai' ? 'claude' : 'openai'].defaultModel;
    for (const model of [undefined, '', 'retired', other, ...ids]) {
      const saved = { ai: { provider, model, apiKeys: { [provider]: 'fixture' } } };
      const result = migrateSettings(saved);
      assert.equal(result.ai.model, ids.includes(model) ? model : config.defaultModel);
      assert.deepEqual(result.ai.apiKeys, saved.ai.apiKeys);
      assert.equal(saved.ai.model, model);
    }
  }
});

test('each provider validates without generation and sends its shared default', async () => {
  const calls = [];
  const api = load(`
    export * from './src/adapters/llm';
    export * from 'obsidian-llm-shared';
  `, { requestUrl: async req => {
    calls.push(req);
    return { json: {
      data: [], models: [], choices: [{ message: { content: 'ok' } }],
      content: [{ type: 'text', text: 'ok' }],
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
    } };
  } });
  const messages = [{ role: 'system', content: 'system' }, { role: 'user', content: 'prompt' }];
  for (const [id, type] of Object.entries({ claude: 'Claude', openai: 'OpenAI', grok: 'Grok', gemini: 'Gemini' })) {
    const { endpoint, defaultModel } = api.AI_PROVIDERS[id];
    calls.length = 0;
    const adapter = new api[type + 'Provider']();
    adapter.setModel(defaultModel);
    adapter.setApiKey('fixture');
    assert.equal(await adapter.testApiKey('fixture'), true);
    const response = await adapter.generate(messages);
    assert.equal(response.content, 'ok');
    assert.deepEqual(calls.map(r => r.method), ['GET', 'POST']);
    assert.equal(calls[0].url.split('?')[0], endpoint + '/models');
    const request = calls[1];
    const payload = JSON.parse(request.body);
    if (id === 'gemini') {
      assert.equal(request.url, api.getGeminiGenerateUrl(defaultModel, 'fixture'));
      assert.equal(payload.systemInstruction.parts[0].text, 'system');
    } else {
      assert.equal(payload.model, defaultModel);
      assert.equal(request.url, endpoint + (id === 'claude' ? '/messages' : '/chat/completions'));
      assert.equal(request.headers[id === 'claude' ? 'x-api-key' : 'Authorization'],
        id === 'claude' ? 'fixture' : 'Bearer fixture');
      if (id === 'claude') assert.equal(payload.system, 'system');
      else assert.deepEqual(payload.messages, messages);
    }
  }
});
