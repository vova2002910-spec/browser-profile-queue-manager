import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { closeDatabase, openDatabase } from './storage/db'
import { createRuntime, registerIpcHandlers, unregisterIpcHandlers, type AppRuntime } from './ipc/handlers'

let runtime: AppRuntime | null = null

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#070b16',
    autoHideMenuBar: true,
    title: 'Local Browser Profile Queue Manager',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  const db = openDatabase(join(app.getPath('userData'), 'queue-manager.sqlite'))
  runtime = createRuntime(db, join(app.getPath('userData'), 'screenshots'))
  registerIpcHandlers(runtime)
  runtime.logs.insert({
    level: 'INFO',
    category: 'app',
    message: 'Приложение запущено. Dry-Run Mode читается из настроек.'
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  unregisterIpcHandlers()
  if (runtime) {
    closeDatabase(runtime.db)
    runtime = null
  }
})
