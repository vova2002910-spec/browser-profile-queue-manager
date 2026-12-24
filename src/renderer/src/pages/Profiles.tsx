import { useEffect, useRef, useState } from 'react'
import { DEFAULT_SCREENSHOT_ID_REGEX } from '../../../shared/constants'
import { applyCandidateEdits, parseScreenshotText } from '../../../shared/screenshotParser'
import type { AllowedProfile, ProxyType } from '../../../shared/types'
import { ConfirmDialog } from '../components/ConfirmDialog'
import {
  ScreenshotImportDialog,
  type EditableCandidate
} from '../components/ScreenshotImportDialog'
import { StatusBadge } from '../components/StatusBadge'
import { recognizeScreenshot } from '../ocr/localOcr'
import { useAppStore } from '../store/useAppStore'

const emptyForm = {
  id: '',
  label: '',
  uid: '',
  proxyHost: '',
  proxyPort: '',
  proxyType: 'http' as ProxyType,
  proxyUser: '',
  proxyPass: '',
  enabledForQueue: true
}

export function ProfilesPage(): JSX.Element {
  const profiles = useAppStore((state) => state.profiles)
  const settings = useAppStore((state) => state.settings)
  const refreshProfiles = useAppStore((state) => state.refreshProfiles)
  const setError = useAppStore((state) => state.setError)
  const [form, setForm] = useState(emptyForm)
  const [importText, setImportText] = useState('')
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [regex, setRegex] = useState(settings?.screenshotIdRegex ?? DEFAULT_SCREENSHOT_ID_REGEX)
  const [ocrBusy, setOcrBusy] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [ocrText, setOcrText] = useState('')
  const [candidates, setCandidates] = useState<EditableCandidate[]>([])
  const [modalOpen, setModalOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [importedIds, setImportedIds] = useState<string[]>([])
  const [apiAvailable, setApiAvailable] = useState(false)
  const [syncMessage, setSyncMessage] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (settings?.screenshotIdRegex) {
      setRegex(settings.screenshotIdRegex)
    }
  }, [settings?.screenshotIdRegex])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'))
      if (file) {
        event.preventDefault()
        void handleScreenshot(file)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [regex])

  const handleScreenshot = async (file: File): Promise<void> => {
    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(file.type) && !/\.(png|jpe?g)$/i.test(file.name)) {
      setError('Поддерживаются только PNG и JPG')
      return
    }
    setOcrBusy(true)
    setError(null)
    try {
      const url = URL.createObjectURL(file)
      setPreviewUrl((current) => {
        if (current) URL.revokeObjectURL(current)
        return url
      })
      const text = await recognizeScreenshot(file)
      const parsed = parseScreenshotText(text, regex)
      setOcrText(text)
      setCandidates(parsed.map((item) => ({ ...item, selected: false })))
      setModalOpen(true)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Локальный OCR не удался')
    } finally {
      setOcrBusy(false)
    }
  }

  const confirmImport = async (): Promise<void> => {
    const items = applyCandidateEdits(candidates)
    if (items.length === 0) {
      setError('Не выбрано ни одного profile_id')
      return
    }
    setConfirming(true)
    try {
      const saved = await window.api.profiles.confirmScreenshot(items)
      setImportedIds(saved.map((item) => item.id))
      setModalOpen(false)
      await refreshProfiles()
      const availability = await window.api.api.availability()
      setApiAvailable(availability.ok)
      setSyncMessage('')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Импорт из скриншота не удался')
    } finally {
      setConfirming(false)
    }
  }

  const save = async (): Promise<void> => {
    try {
      const payload = {
        id: form.id.trim(),
        label: form.label.trim() || form.id.trim(),
        uid: form.uid.trim() || null,
        proxyHost: form.proxyHost.trim() || null,
        proxyPort: form.proxyPort ? Number(form.proxyPort) : null,
        proxyType: form.proxyHost.trim() ? form.proxyType : null,
        proxyUser: form.proxyUser.trim() || null,
        proxyPass: form.proxyPass || null,
        enabledForQueue: form.enabledForQueue
      }
      const exists = profiles.some((profile) => profile.id === payload.id)
      if (exists) {
        await window.api.profiles.update(payload)
      } else {
        await window.api.profiles.add(payload)
      }
      setForm(emptyForm)
      await refreshProfiles()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось сохранить профиль')
    }
  }

  const edit = (profile: AllowedProfile): void => {
    setForm({
      id: profile.id,
      label: profile.label,
      uid: profile.uid ?? '',
      proxyHost: profile.proxyHost ?? '',
      proxyPort: profile.proxyPort ? String(profile.proxyPort) : '',
      proxyType: profile.proxyType ?? 'http',
      proxyUser: profile.proxyUser ?? '',
      proxyPass: profile.proxyPass ?? '',
      enabledForQueue: profile.enabledForQueue
    })
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Белый список профилей</h1>
        <p className="mt-1 text-sm text-slate-400">
          Очередь и Local API принимают только profile_id из таблицы allowed_profiles.
        </p>
      </div>

      <div
        className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/80 p-5"
        onDragOver={(event) => {
          event.preventDefault()
        }}
        onDrop={(event) => {
          event.preventDefault()
          const file = [...event.dataTransfer.files].find((item) => item.type.startsWith('image/') || /\.(png|jpe?g)$/i.test(item.name))
          if (file) {
            void handleScreenshot(file)
          }
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium text-slate-300">Импорт из скриншота</h2>
            <p className="mt-1 text-sm text-slate-500">
              PNG, JPG или Ctrl+V. OCR выполняется только локально через tesseract.js, скриншот никуда не отправляется.
            </p>
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded-lg bg-fuchsia-600 px-4 py-2 text-sm font-medium text-white hover:bg-fuchsia-500"
          >
            {ocrBusy ? 'Распознавание…' : 'Импорт из скриншота'}
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) {
              void handleScreenshot(file)
            }
            event.target.value = ''
          }}
        />
        <label className="mt-4 block text-sm text-slate-400">
          Regex для profile_id
          <input
            value={regex}
            onChange={(event) => setRegex(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
          />
        </label>
        <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/50 px-4 py-6 text-center text-sm text-slate-500">
          Перетащите скриншот AdsPower сюда
        </div>
        {importedIds.length > 0 && apiAvailable ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
              onClick={() =>
                void window.api.profiles
                  .syncMetadata(importedIds)
                  .then((results) => {
                    const ok = results.filter((item) => item.ok).length
                    setSyncMessage(`Синхронизировано ${ok} из ${results.length}`)
                    return refreshProfiles()
                  })
                  .catch((error: unknown) =>
                    setError(error instanceof Error ? error.message : 'Синхронизация метаданных не удалась')
                  )
              }
            >
              Синхронизировать метаданные
            </button>
            {syncMessage ? <span className="text-sm text-slate-400">{syncMessage}</span> : null}
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
          <h2 className="mb-4 text-sm font-medium text-slate-300">Добавить или изменить профиль</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="profile_id" value={form.id} onChange={(id) => setForm({ ...form, id })} />
            <Field label="Метка" value={form.label} onChange={(label) => setForm({ ...form, label })} />
            <Field label="uid для {uid}" value={form.uid} onChange={(uid) => setForm({ ...form, uid })} />
            <Field label="Proxy host" value={form.proxyHost} onChange={(proxyHost) => setForm({ ...form, proxyHost })} />
            <Field label="Proxy port" value={form.proxyPort} onChange={(proxyPort) => setForm({ ...form, proxyPort })} />
            <label className="text-sm text-slate-400">
              Тип прокси
              <select
                value={form.proxyType}
                onChange={(event) => setForm({ ...form, proxyType: event.target.value as ProxyType })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              >
                <option value="http">http</option>
                <option value="https">https</option>
                <option value="socks5">socks5</option>
              </select>
            </label>
            <Field label="Proxy user" value={form.proxyUser} onChange={(proxyUser) => setForm({ ...form, proxyUser })} />
            <Field
              label="Proxy password"
              value={form.proxyPass}
              onChange={(proxyPass) => setForm({ ...form, proxyPass })}
              type="password"
            />
            <label className="flex items-center gap-2 pt-6 text-sm text-slate-300">
              <input
                type="checkbox"
                checked={form.enabledForQueue}
                onChange={(event) => setForm({ ...form, enabledForQueue: event.target.checked })}
              />
              Участвует в очереди
            </label>
          </div>
          <button
            type="button"
            onClick={() => void save()}
            className="mt-4 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
          >
            Сохранить
          </button>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
          <h2 className="mb-4 text-sm font-medium text-slate-300">Импорт ID списком, CSV или JSON</h2>
          <textarea
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            rows={10}
            placeholder={'profile-a\nprofile-b\nили CSV: id,label,proxy_host,proxy_port,proxy_type'}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
          />
          <button
            type="button"
            onClick={() =>
              void window.api.profiles
                .importText(importText)
                .then(() => {
                  setImportText('')
                  return refreshProfiles()
                })
                .catch((error: unknown) =>
                  setError(error instanceof Error ? error.message : 'Импорт не удался')
                )
            }
            className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
          >
            Импортировать
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-900 text-slate-400">
            <tr>
              <th className="px-4 py-3">Профиль</th>
              <th className="px-4 py-3">Прокси</th>
              <th className="px-4 py-3">IP</th>
              <th className="px-4 py-3">Статус</th>
              <th className="px-4 py-3">Очередь</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {profiles.map((profile) => (
              <tr key={profile.id} className="border-t border-slate-800 bg-slate-950/60">
                <td className="px-4 py-3">
                  <div className="font-medium text-white">{profile.label}</div>
                  <div className="font-mono text-xs text-slate-500">{profile.id}</div>
                  {profile.uid ? <div className="font-mono text-xs text-slate-500">uid {profile.uid}</div> : null}
                  {profile.lastStatus ? <div className="mt-1 text-xs text-slate-400">{profile.lastStatus}</div> : null}
                </td>
                <td className="px-4 py-3 text-slate-300">
                  {profile.proxyHost ? `${profile.proxyType}://${profile.proxyHost}:${profile.proxyPort}` : 'напрямую'}
                </td>
                <td className="px-4 py-3 font-mono text-slate-300">{profile.lastIp ?? '—'}</td>
                <td className="px-4 py-3">
                  <StatusBadge value={profile.proxyStatus} />
                </td>
                <td className="px-4 py-3 text-slate-300">{profile.enabledForQueue ? 'да' : 'нет'}</td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
                      onClick={() =>
                        void window.api.profiles
                          .checkProxy(profile.id)
                          .then(() => refreshProfiles())
                          .catch((error: unknown) =>
                            setError(error instanceof Error ? error.message : 'Проверка прокси не удалась')
                          )
                      }
                    >
                      Проверить
                    </button>
                    <button
                      type="button"
                      className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
                      onClick={() => edit(profile)}
                    >
                      Изменить
                    </button>
                    <button
                      type="button"
                      className="rounded-md border border-rose-800 px-2 py-1 text-xs text-rose-300 hover:bg-rose-950"
                      onClick={() => setPendingDelete(profile.id)}
                    >
                      Удалить
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {profiles.length === 0 ? (
              <tr>
                <td className="px-4 py-6 text-slate-500" colSpan={6}>
                  Белый список пуст. Добавьте profile_id вручную или импортом.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <ScreenshotImportDialog
        open={modalOpen}
        imageUrl={previewUrl}
        ocrText={ocrText}
        candidates={candidates}
        confirming={confirming}
        onChange={setCandidates}
        onCancel={() => setModalOpen(false)}
        onConfirm={() => void confirmImport()}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Удалить профиль из белого списка"
        message={`Профиль ${pendingDelete ?? ''} больше нельзя будет запускать из этого приложения.`}
        confirmLabel="Удалить"
        danger
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const id = pendingDelete
          setPendingDelete(null)
          if (!id) return
          void window.api.profiles
            .remove(id)
            .then(() => refreshProfiles())
            .catch((error: unknown) => setError(error instanceof Error ? error.message : 'Удаление не удалось'))
        }}
      />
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
