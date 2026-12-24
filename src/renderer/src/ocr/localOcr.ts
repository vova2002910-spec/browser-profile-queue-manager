import { createWorker } from 'tesseract.js'

function assetUrl(path: string): string {
  return new URL(path, window.location.href).href.replace(/\/$/, '')
}

export async function recognizeScreenshot(image: Blob | string): Promise<string> {
  const worker = await createWorker(['eng', 'rus'], 1, {
    workerPath: assetUrl('./tesseract/worker.min.js'),
    corePath: assetUrl('./tesseract/core'),
    langPath: assetUrl('./tesseract/lang'),
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none'
  })

  try {
    const result = await worker.recognize(image)
    return result.data.text ?? ''
  } finally {
    await worker.terminate()
  }
}
