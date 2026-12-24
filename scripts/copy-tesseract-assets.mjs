import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dest = join(root, 'src/renderer/public/tesseract')
const coreDest = join(dest, 'core')
const langDest = join(dest, 'lang')

mkdirSync(coreDest, { recursive: true })
mkdirSync(langDest, { recursive: true })

copyFileSync(join(root, 'node_modules/tesseract.js/dist/worker.min.js'), join(dest, 'worker.min.js'))

const coreFiles = readdirSync(join(root, 'node_modules/tesseract.js-core')).filter(
  (file) => file.startsWith('tesseract-core') && (file.endsWith('.js') || file.endsWith('.wasm'))
)

for (const file of coreFiles) {
  copyFileSync(join(root, 'node_modules/tesseract.js-core', file), join(coreDest, file))
}

for (const file of ['eng.traineddata.gz', 'rus.traineddata.gz']) {
  const source = join(root, 'vendor/tessdata', file)
  if (!existsSync(source)) {
    throw new Error(`Нет локальных языковых данных: ${source}`)
  }
  copyFileSync(source, join(langDest, file))
}

const copied = readdirSync(coreDest)
if (coreFiles.some((file) => !copied.includes(file))) {
  throw new Error('Не все локальные файлы tesseract.js-core скопированы')
}

console.log('Локальные файлы Tesseract скопированы в src/renderer/public/tesseract')
