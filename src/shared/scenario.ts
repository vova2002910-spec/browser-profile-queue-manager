import type {
  CheckSessionConfig,
  PageInspectResult,
  ScenarioConfig,
  ScenarioPresetId,
  SessionIssueKind,
  TaskStep
} from './types'

export const DEFAULT_CHECK_SESSION: CheckSessionConfig = {
  loginSelectors: [
    'input[name="email"]',
    '#email',
    'input[name="pass"]',
    '#pass',
    '#login_form',
    'form[action*="login"]'
  ],
  loginPhrases: ['Log in', 'Log Into', 'Войти', 'Вход в Facebook', 'Log in to Facebook'],
  loginUrlIncludes: ['/login', 'login.php', '/login.php'],
  checkpointSelectors: [
    '#checkpointSubmitButton',
    'form[action*="checkpoint"]',
    '[data-testid="checkpoint"]',
    'form[action*="recover"]'
  ],
  checkpointPhrases: [
    'checkpoint',
    'Confirm your identity',
    'We suspended',
    'account has been locked',
    'Подтвердите личность',
    'Мы заблокировали'
  ],
  checkpointUrlIncludes: ['/checkpoint', '/recover', 'checkpoint/']
}

function stepId(prefix: string, index: number): string {
  return `${prefix}-${index}`
}

export function buildSessionWarmupSteps(pauseMinMs: number, pauseMaxMs: number): TaskStep[] {
  return [
    {
      id: stepId('warmup', 1),
      type: 'goto',
      url: 'https://www.facebook.com/profile.php?id={uid}'
    },
    { id: stepId('warmup', 2), type: 'checkSession' },
    { id: stepId('warmup', 3), type: 'wait', minMs: pauseMinMs, maxMs: pauseMaxMs },
    {
      id: stepId('warmup', 4),
      type: 'goto',
      url: 'https://adsmanager.facebook.com/adsmanager'
    },
    { id: stepId('warmup', 5), type: 'checkSession' },
    { id: stepId('warmup', 6), type: 'wait', minMs: pauseMinMs, maxMs: pauseMaxMs }
  ]
}

export function buildManualConfirmSteps(targetUrl: string, targetSelector: string, timeoutMs: number): TaskStep[] {
  return [
    { id: stepId('manual', 1), type: 'goto', url: targetUrl },
    {
      id: stepId('manual', 2),
      type: 'waitForSelector',
      selector: targetSelector,
      timeoutMs,
      scrollIntoView: true
    },
    {
      id: stepId('manual', 3),
      type: 'pauseForManual',
      message: 'Подтвердите целевой экран и выберите действие для слота'
    }
  ]
}

export const DEFAULT_SCENARIO: ScenarioConfig = {
  enabled: false,
  presetId: 'session-warmup',
  name: 'Проверка и прогрев сессии',
  steps: buildSessionWarmupSteps(800, 1600),
  targetUrl: 'https://www.facebook.com/profile.php?id={uid}',
  targetSelector: '[role="main"]',
  pauseMinMs: 800,
  pauseMaxMs: 1600,
  defaultTimeoutMs: 15000,
  checkSession: {
    loginSelectors: [...DEFAULT_CHECK_SESSION.loginSelectors],
    loginPhrases: [...DEFAULT_CHECK_SESSION.loginPhrases],
    loginUrlIncludes: [...DEFAULT_CHECK_SESSION.loginUrlIncludes],
    checkpointSelectors: [...DEFAULT_CHECK_SESSION.checkpointSelectors],
    checkpointPhrases: [...DEFAULT_CHECK_SESSION.checkpointPhrases],
    checkpointUrlIncludes: [...DEFAULT_CHECK_SESSION.checkpointUrlIncludes]
  }
}

export function applyScenarioPreset(
  presetId: Exclude<ScenarioPresetId, 'custom'>,
  current: ScenarioConfig
): ScenarioConfig {
  if (presetId === 'session-warmup') {
    return {
      ...current,
      presetId,
      name: 'Проверка и прогрев сессии',
      steps: buildSessionWarmupSteps(current.pauseMinMs, current.pauseMaxMs)
    }
  }
  return {
    ...current,
    presetId,
    name: 'Ручное подтверждение на целевом экране',
    steps: buildManualConfirmSteps(current.targetUrl, current.targetSelector, current.defaultTimeoutMs)
  }
}

export function mergeScenarioConfig(raw: Partial<ScenarioConfig> | undefined): ScenarioConfig {
  const source = raw ?? {}
  const check = source.checkSession
  return {
    ...DEFAULT_SCENARIO,
    ...source,
    steps: Array.isArray(source.steps) && source.steps.length > 0 ? source.steps : DEFAULT_SCENARIO.steps,
    checkSession: {
      loginSelectors: check?.loginSelectors ?? DEFAULT_SCENARIO.checkSession.loginSelectors,
      loginPhrases: check?.loginPhrases ?? DEFAULT_SCENARIO.checkSession.loginPhrases,
      loginUrlIncludes: check?.loginUrlIncludes ?? DEFAULT_SCENARIO.checkSession.loginUrlIncludes,
      checkpointSelectors: check?.checkpointSelectors ?? DEFAULT_SCENARIO.checkSession.checkpointSelectors,
      checkpointPhrases: check?.checkpointPhrases ?? DEFAULT_SCENARIO.checkSession.checkpointPhrases,
      checkpointUrlIncludes: check?.checkpointUrlIncludes ?? DEFAULT_SCENARIO.checkSession.checkpointUrlIncludes
    }
  }
}

export function resolveProfileUid(profile: { id: string; uid?: string | null }): string {
  const explicit = profile.uid?.trim() ?? ''
  if (explicit) {
    return explicit
  }
  return /^\d+$/.test(profile.id) ? profile.id : ''
}

export function interpolateScenarioUrl(
  template: string,
  values: { uid: string; name: string }
): string {
  return template.replaceAll('{uid}', encodeURIComponent(values.uid)).replaceAll('{name}', encodeURIComponent(values.name))
}

export function assertHttpUrl(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`Некорректный URL шага goto: ${url}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Шаг goto разрешает только http и https')
  }
}

function includesAny(haystack: string, needles: string[]): boolean {
  const normalized = haystack.toLowerCase()
  return needles.some((needle) => needle.trim() !== '' && normalized.includes(needle.trim().toLowerCase()))
}

export function detectSessionIssue(
  page: PageInspectResult,
  config: CheckSessionConfig
): SessionIssueKind | null {
  const matched = new Set(page.matchedSelectors)
  const blob = `${page.title}\n${page.text}`
  const checkpointHit =
    includesAny(page.url, config.checkpointUrlIncludes) ||
    config.checkpointSelectors.some((selector) => matched.has(selector)) ||
    includesAny(blob, config.checkpointPhrases)
  if (checkpointHit) {
    return 'CHECKPOINT'
  }
  const loginHit =
    includesAny(page.url, config.loginUrlIncludes) ||
    config.loginSelectors.some((selector) => matched.has(selector)) ||
    includesAny(blob, config.loginPhrases)
  if (loginHit) {
    return 'AUTH_REQUIRED'
  }
  return null
}

export function scenarioSelectors(config: CheckSessionConfig): string[] {
  return [...new Set([...config.checkpointSelectors, ...config.loginSelectors].filter((item) => item.trim()))]
}
