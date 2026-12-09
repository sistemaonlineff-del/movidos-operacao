import { createWorker, OEM } from 'tesseract.js'
import workerUrl from 'tesseract.js/dist/worker.min.js?url'
import coreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'
import languageUrl from '@tesseract.js-data/por/4.0.0/por.traineddata.gz?url'

export async function recognizeTicketImages(files: File[], onProgress: (done: number, total: number) => void): Promise<string[]> {
  const languagePath = new URL('ticket-language/', import.meta.url).href
  const resolvedWorker = new URL(workerUrl, location.href).href
  const resolvedCore = new URL(coreUrl, location.href).href
  const resolvedLanguage = new URL(languageUrl, location.href).href
  const wrapper = URL.createObjectURL(new Blob([`
    const nativeFetch = self.fetch.bind(self);
    self.fetch = (input, init) => nativeFetch(
      typeof input === 'string' && input.endsWith('/por.traineddata.gz')
        ? ${JSON.stringify(resolvedLanguage)} : input, init);
    importScripts(${JSON.stringify(resolvedWorker)});
  `], { type: 'text/javascript' }))
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined
  try {
    worker = await createWorker('por', OEM.LSTM_ONLY, {
      workerPath: wrapper, workerBlobURL: false, corePath: resolvedCore,
      langPath: languagePath, cacheMethod: 'none',
      errorHandler: () => { /* createWorker also rejects the failed job */ },
    })
    const texts: string[] = []
    for (const file of files) {
      texts.push((await worker.recognize(file)).data.text)
      onProgress(texts.length, files.length)
    }
    return texts
  } finally {
    await worker?.terminate()
    URL.revokeObjectURL(wrapper)
  }
}
