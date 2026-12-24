import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CONVERTER_PROXY_TYPES,
  DEFAULT_CONVERTER_SETTINGS,
  convertAccountText,
  normalizeConverterSettings,
  type ConverterProxyType,
  type ConverterSettings
} from '../../../shared/accountConverter'

const SETTINGS_KEY = 'profile-queue-manager.converter-settings'

export function ConverterPage(): JSX.Element {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [input, setInput] = useState('')
  const [settings, setSettings] = useState<ConverterSettings>(() => loadSettings())
  const [notice, setNotice] = useState('')
  const [dragOver, setDragOver] = useState(false)

  const result = useMemo(() => convertAccountText(input, settings), [input, settings])

  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  }, [settings])

  useEffect(() => {
    if (!notice) {
      return
    }
    const timer = window.setTimeout(() => setNotice(''), 2500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const updateSetting = <K extends keyof ConverterSettings>(key: K, value: ConverterSettings[K]): void => {
    setSettings((current) => normalizeConverterSettings({ ...current, [key]: value }))
  }

  const readFile = async (file: File): Promise<void> => {
    if (!file.name.toLowerCase().endsWith('.txt') && file.type !== 'text/plain') {
      setNotice('Поддерживаются только файлы .txt')
      return
    }
    setInput(await file.text())
  }

  const download = (): void => {
    if (!result.output) {
      setNotice('Нет валидных строк для скачивания')
      return
    }
    const blob = new Blob([result.output], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'converted-profiles.txt'
    link.click()
    URL.revokeObjectURL(url)
    setNotice('Файл сохранён локально')
  }

  const copy = async (): Promise<void> => {
    if (!result.output) {
      setNotice('Нет валидных строк для копирования')
      return
    }
    await navigator.clipboard.writeText(result.output)
    setNotice('Скопировано')
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Конвертер</h1>
        <p className="mt-1 text-sm text-slate-400">
          Локальная конвертация строк username|password|cookies_json|user_agent|uid. Пароли и cookie не пишутся в журнал и никуда не отправляются.
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <div
            className={`rounded-2xl border border-dashed p-5 ${
              dragOver ? 'border-sky-400 bg-sky-950/40' : 'border-slate-700 bg-slate-900/80'
            }`}
            onDragOver={(event) => {
              event.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragOver(false)
              const file = [...event.dataTransfer.files].find(
                (item) => item.name.toLowerCase().endsWith('.txt') || item.type === 'text/plain'
              )
              if (file) {
                void readFile(file)
              } else {
                setNotice('Перетащите файл .txt')
              }
            }}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-slate-300">Вход</h2>
                <p className="mt-1 text-sm text-slate-500">Вставьте текст или перетащите .txt. Обработка только на этом компьютере.</p>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
              >
                Выбрать .txt
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,text/plain"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) {
                  void readFile(file)
                }
                event.target.value = ''
              }}
            />
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              rows={12}
              placeholder="username|password|cookies_json|user_agent|uid"
              className="mt-4 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
            />
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
              <span className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-slate-300">
                Найдено строк: {result.foundCount}
              </span>
              <span className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-slate-300">
                Валидных: {result.validCount}
              </span>
              <span
                className={`rounded-lg border px-3 py-1 ${
                  result.invalidCount > 0
                    ? 'border-rose-800 bg-rose-950/60 text-rose-200'
                    : 'border-slate-700 bg-slate-950 text-slate-300'
                }`}
              >
                Некорректных: {result.invalidCount}
              </span>
            </div>
            {result.issues.length > 0 ? (
              <div className="mt-3 rounded-xl border border-rose-900 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
                <div>
                  Некорректные строки:{' '}
                  {result.issues.map((issue) => issue.lineNumber).join(', ')}
                </div>
                <ul className="mt-2 space-y-1">
                  {result.issues.map((issue) => (
                    <li key={issue.lineNumber} className="rounded-md bg-rose-900/50 px-2 py-1">
                      Строка {issue.lineNumber}: {issue.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
            <h2 className="mb-4 text-sm font-medium text-slate-300">Настройки конвертера</h2>
            <div className="grid gap-3 md:grid-cols-2">
              <Field
                label="Префикс имени"
                value={settings.namePrefix}
                onChange={(namePrefix) => updateSetting('namePrefix', namePrefix)}
              />
              <Field
                label="Стартовый номер"
                value={String(settings.startIndex)}
                onChange={(value) => updateSetting('startIndex', Number(value))}
                type="number"
              />
              <Field
                label="Platform"
                value={settings.platform}
                onChange={(platform) => updateSetting('platform', platform)}
              />
              <label className="text-sm text-slate-400">
                Proxy type
                <select
                  value={settings.proxyType}
                  onChange={(event) => updateSetting('proxyType', event.target.value as ConverterProxyType)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                >
                  {CONVERTER_PROXY_TYPES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
              <Field label="Proxy" value={settings.proxy} onChange={(proxy) => updateSetting('proxy', proxy)} />
              <Field label="Fakey" value={settings.fakey} onChange={(fakey) => updateSetting('fakey', fakey)} />
            </div>
            <label className="mt-3 block text-sm text-slate-400">
              Tab по умолчанию
              <textarea
                value={settings.tabTemplate}
                onChange={(event) => updateSetting('tabTemplate', event.target.value)}
                rows={3}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
              />
            </label>
            <p className="mt-2 text-xs text-slate-500">Плейсхолдер {'{uid}'} подставляется в tab. Настройки сохраняются локально.</p>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-medium text-slate-300">Предпросмотр</h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void copy()}
                className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
              >
                Копировать
              </button>
              <button
                type="button"
                onClick={download}
                className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-500"
              >
                Скачать .txt
              </button>
            </div>
          </div>
          {notice ? <div className="mb-3 text-sm text-emerald-300">{notice}</div> : null}
          <textarea
            readOnly
            value={result.output}
            rows={28}
            placeholder="Здесь появится результат конвертации валидных строк"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
          />
        </div>
      </div>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  type = 'text'
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
}): JSX.Element {
  return (
    <label className="text-sm text-slate-400">
      {label}
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
      />
    </label>
  )
}

function loadSettings(): ConverterSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) {
      return DEFAULT_CONVERTER_SETTINGS
    }
    return normalizeConverterSettings(JSON.parse(raw) as Partial<ConverterSettings>)
  } catch {
    return DEFAULT_CONVERTER_SETTINGS
  }
}
