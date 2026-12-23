import { randomUUID } from 'node:crypto'
import type { Batch, BatchStatus, Task, TaskStatus } from '../../shared/types'
import type { SqliteDatabase } from './db'

interface BatchRow {
  id: string
  name: string
  status: string
  total_count: number
  completed_count: number
  failed_count: number
  started_at: string | null
  finished_at: string | null
}

interface TaskRow {
  id: string
  batch_id: string
  profile_id: string
  pair_index: number
  status: string
  planned_duration_sec: number | null
  error_message: string | null
  started_at: string | null
  closed_at: string | null
}

function mapBatch(row: BatchRow): Batch {
  return {
    id: row.id,
    name: row.name,
    status: row.status as BatchStatus,
    totalCount: row.total_count,
    completedCount: row.completed_count,
    failedCount: row.failed_count,
    startedAt: row.started_at,
    finishedAt: row.finished_at
  }
}

function mapTask(row: TaskRow): Task {
  return {
    id: row.id,
    batchId: row.batch_id,
    profileId: row.profile_id,
    pairIndex: row.pair_index,
    status: row.status as TaskStatus,
    plannedDurationSec: row.planned_duration_sec,
    errorMessage: row.error_message,
    startedAt: row.started_at,
    closedAt: row.closed_at
  }
}

export class QueueRepo {
  constructor(private readonly db: SqliteDatabase) {}

  listBatches(): Batch[] {
    const rows = this.db
      .prepare('SELECT * FROM batches ORDER BY COALESCE(started_at, finished_at) DESC, name ASC')
      .all() as BatchRow[]
    return rows.map(mapBatch)
  }

  getBatch(id: string): Batch | null {
    const row = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(id) as BatchRow | undefined
    return row ? mapBatch(row) : null
  }

  getActiveBatch(): Batch | null {
    const row = this.db
      .prepare(`SELECT * FROM batches WHERE status IN ('RUNNING', 'PAUSED') ORDER BY started_at DESC LIMIT 1`)
      .get() as BatchRow | undefined
    return row ? mapBatch(row) : null
  }

  createBatch(name: string, profileIds: string[]): { batch: Batch; tasks: Task[] } {
    const batchId = randomUUID()
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO batches (id, name, status, total_count, completed_count, failed_count, started_at, finished_at)
           VALUES (?, ?, 'DRAFT', ?, 0, 0, NULL, NULL)`
        )
        .run(batchId, name, profileIds.length)

      const insertTask = this.db.prepare(
        `INSERT INTO tasks (id, batch_id, profile_id, pair_index, status, planned_duration_sec, error_message, started_at, closed_at)
         VALUES (?, ?, ?, ?, 'PENDING', NULL, NULL, NULL, NULL)`
      )

      profileIds.forEach((profileId, index) => {
        insertTask.run(randomUUID(), batchId, profileId, Math.floor(index / 2))
      })
    })
    tx()

    const batch = this.getBatch(batchId)
    if (!batch) {
      throw new Error('Не удалось создать партию')
    }
    return { batch, tasks: this.listTasks(batchId) }
  }

  listTasks(batchId: string): Task[] {
    const rows = this.db
      .prepare('SELECT * FROM tasks WHERE batch_id = ? ORDER BY pair_index ASC, rowid ASC')
      .all(batchId) as TaskRow[]
    return rows.map(mapTask)
  }

  getTask(id: string): Task | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined
    return row ? mapTask(row) : null
  }

  updateBatch(
    id: string,
    patch: Partial<Pick<Batch, 'status' | 'completedCount' | 'failedCount' | 'startedAt' | 'finishedAt'>>
  ): Batch {
    const current = this.getBatch(id)
    if (!current) {
      throw new Error(`Партия ${id} не найдена`)
    }
    const next: Batch = {
      ...current,
      ...patch
    }
    this.db
      .prepare(
        `UPDATE batches
         SET status = ?, completed_count = ?, failed_count = ?, started_at = ?, finished_at = ?
         WHERE id = ?`
      )
      .run(next.status, next.completedCount, next.failedCount, next.startedAt, next.finishedAt, id)
    return next
  }

  recountBatch(id: string): Batch {
    const tasks = this.listTasks(id)
    const completedCount = tasks.filter((task) => task.status === 'CLOSED').length
    const failedCount = tasks.filter((task) => task.status === 'ERROR').length
    return this.updateBatch(id, { completedCount, failedCount })
  }

  updateTask(
    id: string,
    patch: Partial<Pick<Task, 'status' | 'plannedDurationSec' | 'errorMessage' | 'startedAt' | 'closedAt'>>
  ): Task {
    const current = this.getTask(id)
    if (!current) {
      throw new Error(`Задача ${id} не найдена`)
    }
    const next: Task = { ...current, ...patch }
    this.db
      .prepare(
        `UPDATE tasks
         SET status = ?, planned_duration_sec = ?, error_message = ?, started_at = ?, closed_at = ?
         WHERE id = ?`
      )
      .run(next.status, next.plannedDurationSec, next.errorMessage, next.startedAt, next.closedAt, id)
    return next
  }

  markPendingSkipped(batchId: string, closedAt: string): void {
    this.db
      .prepare(
        `UPDATE tasks
         SET status = 'SKIPPED', closed_at = ?, error_message = COALESCE(error_message, 'Остановлено аварийно')
         WHERE batch_id = ? AND status = 'PENDING'`
      )
      .run(closedAt, batchId)
  }
}
