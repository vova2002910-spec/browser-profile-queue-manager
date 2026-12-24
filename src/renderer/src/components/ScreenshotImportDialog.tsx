import type { ScreenshotCandidate } from '../../../shared/screenshotParser'

export interface EditableCandidate extends ScreenshotCandidate {
  selected: boolean
}

interface ScreenshotImportDialogProps {
  open: boolean
  imageUrl: string | null
  ocrText: string
  candidates: EditableCandidate[]
  confirming: boolean
  onChange: (candidates: EditableCandidate[]) => void
  onCancel: () => void
  onConfirm: () => void
}

export function ScreenshotImportDialog({
  open,
  imageUrl,
  ocrText,
  candidates,
  confirming,
  onChange,
  onCancel,
  onConfirm
}: ScreenshotImportDialogProps): JSX.Element | null {
  if (!open) {
    return null
  }

  const selectedCount = candidates.filter((item) => item.selected && item.id.trim()).length

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="border-b border-slate-800 px-6 py-4">
          <h3 className="text-lg font-semibold text-white">Подтверждение импорта из скриншота</h3>
          <p className="mt-1 text-sm text-slate-400">
            Отметьте только нужные ID. По умолчанию ничего не выбрано. Неотмеченные и отсутствующие на скриншоте ID в
            белый список не попадут.
          </p>
        </div>
        <div className="grid min-h-0 flex-1 gap-4 overflow-auto p-6 lg:grid-cols-2">
          <div>
            {imageUrl ? (
              <img src={imageUrl} alt="Скриншот для импорта" className="max-h-[60vh] w-full rounded-xl border border-slate-800 object-contain" />
            ) : (
              <div className="rounded-xl border border-slate-800 p-6 text-sm text-slate-500">Скриншот не загружен</div>
            )}
            <pre className="mt-3 max-h-32 overflow-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-400">{ocrText || 'OCR не вернул текст'}</pre>
          </div>
          <div className="space-y-2">
            {candidates.length === 0 ? (
              <div className="rounded-xl border border-slate-800 p-4 text-sm text-slate-400">
                На скриншоте не найдено profile_id. Можно закрыть окно и повторить OCR с другим regex.
              </div>
            ) : null}
            {candidates.map((candidate, index) => (
              <div key={`${candidate.sourceLine}-${index}`} className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    className="mt-2"
                    checked={candidate.selected}
                    onChange={(event) => {
                      const next = candidates.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, selected: event.target.checked } : item
                      )
                      onChange(next)
                    }}
                  />
                  <div className="grid flex-1 gap-2">
                    <input
                      value={candidate.id}
                      onChange={(event) => {
                        const next = candidates.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, id: event.target.value } : item
                        )
                        onChange(next)
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-sm text-slate-100"
                    />
                    <input
                      value={candidate.label ?? ''}
                      placeholder="Имя профиля, если видно рядом"
                      onChange={(event) => {
                        const next = candidates.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, label: event.target.value } : item
                        )
                        onChange(next)
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100"
                    />
                  </div>
                </label>
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-slate-800 px-6 py-4">
          <div className="text-sm text-slate-400">Выбрано: {selectedCount}</div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800"
            >
              Отмена
            </button>
            <button
              type="button"
              disabled={selectedCount === 0 || confirming}
              onClick={onConfirm}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-40"
            >
              {confirming ? 'Сохранение…' : 'Подтвердить выбранные'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
