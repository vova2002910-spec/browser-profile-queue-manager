import { useState } from 'react'
import type { AllowedProfile, ProxyType } from '../../../shared/types'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { StatusBadge } from '../components/StatusBadge'
import { useAppStore } from '../store/useAppStore'

const emptyForm = {
  id: '',
  label: '',
  proxyHost: '',
  proxyPort: '',
  proxyType: 'http' as ProxyType,
  proxyUser: '',
  proxyPass: '',
  enabledForQueue: true
}

export function ProfilesPage(): JSX.Element {
  const profiles = useAppStore((state) => state.profiles)
  const refreshProfiles = useAppStore((state) => state.refreshProfiles)
  const setError = useAppStore((state) => state.setError)
  const [form, setForm] = useState(emptyForm)
  const [importText, setImportText] = useState('')
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)

  const save = async (): Promise<void> => {
    try {
      const payload = {
        id: form.id.trim(),
        label: form.label.trim() || form.id.trim(),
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

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
          <h2 className="mb-4 text-sm font-medium text-slate-300">Добавить или изменить профиль</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="profile_id" value={form.id} onChange={(id) => setForm({ ...form, id })} />
            <Field label="Метка" value={form.label} onChange={(label) => setForm({ ...form, label })} />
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
