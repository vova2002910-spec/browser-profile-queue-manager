import { useEffect, useMemo, useState } from 'react'
import { StatusBadge } from '../components/StatusBadge'
import { useAppStore } from '../store/useAppStore'

export function QueuePage(): JSX.Element {
  const profiles = useAppStore((state) => state.profiles)
  const batches = useAppStore((state) => state.batches)
  const snapshot = useAppStore((state) => state.snapshot)
  const refreshBatches = useAppStore((state) => state.refreshBatches)
  const setError = useAppStore((state) => state.setError)
  const enabled = profiles.filter((profile) => profile.enabledForQueue)
  const [name, setName] = useState('QA партия')
  const [selected, setSelected] = useState<string[]>([])
  const [openedBatchId, setOpenedBatchId] = useState<string | null>(null)

  const pairs = useMemo(() => {
    const chunks: string[][] = []
    for (let i = 0; i < selected.length; i += 2) {
      chunks.push(selected.slice(i, i + 2))
    }
    return chunks
  }, [selected])

  const toggle = (id: string): void => {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }

  const create = async (): Promise<void> => {
    try {
      await window.api.batches.create({ name, profileIds: selected })
      setSelected([])
      await refreshBatches()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось создать партию')
    }
  }

  const opened = batches.find((batch) => batch.id === openedBatchId) ?? snapshot?.batch ?? batches[0] ?? null
  const openedTasks =
    snapshot?.batch?.id === opened?.id ? snapshot.tasks : openedBatchId && snapshot?.batch?.id === openedBatchId ? snapshot.tasks : []

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Очередь партий</h1>
        <p className="mt-1 text-sm text-slate-400">
          Профили группируются парами. Новая пара не стартует, пока предыдущая полностью не закрыта.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
        <div className="grid gap-3 md:grid-cols-[1fr_auto]">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
          />
          <button
            type="button"
            onClick={() => void create()}
            disabled={selected.length === 0}
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-40"
          >
            Создать партию
          </button>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {enabled.map((profile) => (
            <button
              key={profile.id}
              type="button"
              onClick={() => toggle(profile.id)}
              className={`rounded-full border px-3 py-1 text-sm ${
                selected.includes(profile.id)
                  ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {profile.label}
            </button>
          ))}
        </div>
        <div className="mt-4 grid gap-2 md:grid-cols-2">
          {pairs.map((pair, index) => (
            <div key={pair.join('-')} className="rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3 text-sm">
              <div className="text-xs uppercase tracking-wide text-slate-500">Пара {index + 1}</div>
              <div className="mt-1 text-slate-200">{pair.join(' + ')}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="space-y-2">
          {batches.map((batch) => (
            <button
              key={batch.id}
              type="button"
              onClick={() => setOpenedBatchId(batch.id)}
              className="w-full rounded-xl border border-slate-800 bg-slate-900/80 px-4 py-3 text-left hover:border-slate-600"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-white">{batch.name}</span>
                <StatusBadge value={batch.status} />
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {batch.completedCount}/{batch.totalCount} закрыто · ошибок {batch.failedCount}
              </div>
            </button>
          ))}
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
          {opened ? (
            <>
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <div className="text-lg font-semibold text-white">{opened.name}</div>
                  <div className="text-xs text-slate-500">{opened.id}</div>
                </div>
                <div className="flex gap-2">
                  <StatusBadge value={opened.status} />
                  {opened.status === 'DRAFT' ? (
                    <button
                      type="button"
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm text-white"
                      onClick={() =>
                        void window.api.queue
                          .start(opened.id)
                          .then((next) => useAppStore.getState().applySnapshot(next))
                          .catch((error: unknown) =>
                            setError(error instanceof Error ? error.message : 'Старт не удался')
                          )
                      }
                    >
                      Запустить
                    </button>
                  ) : null}
                </div>
              </div>
              <TaskPairs batchId={opened.id} fallbackTasks={openedTasks} />
            </>
          ) : (
            <div className="text-sm text-slate-500">Партий пока нет.</div>
          )}
        </div>
      </div>
    </div>
  )
}

function TaskPairs({
  batchId,
  fallbackTasks
}: {
  batchId: string
  fallbackTasks: Array<{ id: string; profileId: string; pairIndex: number; status: string }>
}): JSX.Element {
  const snapshot = useAppStore((state) => state.snapshot)
  const tasks = snapshot?.batch?.id === batchId ? snapshot.tasks : fallbackTasks
  const [loaded, setLoaded] = useState<typeof fallbackTasks>([])

  useEffect(() => {
    let cancelled = false
    void window.api.batches.get(batchId).then((result) => {
      if (!cancelled && result) {
        setLoaded(result.tasks)
      }
    })
    return () => {
      cancelled = true
    }
  }, [batchId, snapshot?.batch?.status, snapshot?.tasks])

  const rows = tasks.length > 0 ? tasks : loaded
  const pairIndexes = [...new Set(rows.map((task) => task.pairIndex))]

  return (
    <div className="space-y-3">
      {pairIndexes.map((pairIndex) => (
        <div key={pairIndex} className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="mb-2 text-xs uppercase tracking-wide text-slate-500">Пара {pairIndex + 1}</div>
          <div className="grid gap-2 md:grid-cols-2">
            {rows
              .filter((task) => task.pairIndex === pairIndex)
              .map((task) => (
                <div key={task.id} className="flex items-center justify-between rounded-lg bg-slate-900 px-3 py-2">
                  <span className="font-mono text-sm text-slate-200">{task.profileId}</span>
                  <StatusBadge value={task.status} />
                </div>
              ))}
          </div>
        </div>
      ))}
    </div>
  )
}
