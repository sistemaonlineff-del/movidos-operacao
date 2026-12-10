import { createWorker, OEM, PSM } from 'tesseract.js'
import workerUrl from 'tesseract.js/dist/worker.min.js?url'
import coreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'
import languageUrl from '@tesseract.js-data/por/4.0.0/por.traineddata.gz?url'
import englishUrl from '@tesseract.js-data/eng/4.0.0/eng.traineddata.gz?url'
import { emptyTicket, extractTicket, recipientPhone, ticketDriverPhone, ticketDriverPhoneSpan } from './jtTicketData'
import { driverPhoneBox, extractTicketRegions, firstTableRow, ticketRegions, type Box, type TicketExtraction, type TicketLayout } from './jtTicketLayout'

function numberContrast(canvas: HTMLCanvasElement, box: Box, gain: number): HTMLCanvasElement {
  const crop = document.createElement('canvas')
  crop.width = box.x1 - box.x0; crop.height = box.y1 - box.y0
  const ctx = crop.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('O navegador não permite conferir os números do print.')
  ctx.drawImage(canvas, box.x0, box.y0, crop.width, crop.height, 0, 0, crop.width, crop.height)
  const image = ctx.getImageData(0, 0, crop.width, crop.height)
  const original = new Uint8ClampedArray(image.data)
  const radius = Math.max(2, Math.min(8, Math.round(crop.height / 24)))
  // Remove the local gray background left by highlights, without replacing OCR characters.
  for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
    let maximum = 0
    for (let dy = Math.max(0, y - radius); dy <= Math.min(crop.height - 1, y + radius); dy += 2) {
      for (let dx = Math.max(0, x - radius); dx <= Math.min(crop.width - 1, x + radius); dx += 2) maximum = Math.max(maximum, original[(dy * crop.width + dx) * 4])
    }
    const index = (y * crop.width + x) * 4
    image.data[index] = image.data[index + 1] = image.data[index + 2] = 255 - (maximum - original[index]) * gain
  }
  ctx.putImageData(image, 0, 0)
  return crop
}

async function prepareTicketImage(file: File): Promise<{ canvas: HTMLCanvasElement; source: { left: number; top: number; width: number; height: number } }> {
  const image = await createImageBitmap(file)
  try {
    if (image.width * image.height > 24_000_000) throw new Error('Print muito grande. Reduza a imagem para até 24 megapixels.')
    const original = document.createElement('canvas')
    original.width = image.width; original.height = image.height
    const ctx = original.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('O navegador não permite preparar os prints.')
    ctx.drawImage(image, 0, 0)
    const pixels = ctx.getImageData(0, 0, original.width, original.height).data
    const isLight = (offset: number) => Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) > 220
    const rows: number[] = [], columns: number[] = []
    for (let y = 0; y < original.height; y++) {
      let count = 0
      for (let x = 0; x < original.width; x++) if (isLight((y * original.width + x) * 4)) count++
      if (count / original.width > .65) rows.push(y)
    }
    const top = rows[0] ?? 0, bottom = rows[rows.length - 1] ?? original.height - 1
    for (let x = 0; x < original.width; x++) {
      let count = 0
      for (let y = top; y <= bottom; y++) if (isLight((y * original.width + x) * 4)) count++
      if (count / (bottom - top + 1) > .65) columns.push(x)
    }
    const left = columns[0] ?? 0, right = columns[columns.length - 1] ?? original.width - 1
    const width = right - left + 1, height = bottom - top + 1
    const scale = Math.min(4, 4800 / width, Math.sqrt(16_000_000 / (width * height)))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale)
    const output = canvas.getContext('2d', { willReadFrequently: true })
    if (!output) throw new Error('O navegador não permite ampliar os prints.')
    output.drawImage(image, left, top, width, height, 0, 0, canvas.width, canvas.height)
    const data = output.getImageData(0, 0, canvas.width, canvas.height)
    for (let index = 0; index < data.data.length; index += 4) {
      const [r, g, b] = [data.data[index], data.data[index + 1], data.data[index + 2]]
      // Remove yellow/green annotations without erasing red JMS field headings.
      const highlighted = (g > r + 40 && g > b + 40) || (r > 140 && g > 140 && b < g * .85)
      const value = highlighted ? Math.max(r, g, b) : Math.round(.299 * r + .587 * g + .114 * b)
      data.data[index] = data.data[index + 1] = data.data[index + 2] = value
    }
    output.putImageData(data, 0, 0)
    original.width = 0; original.height = 0
    return { canvas, source: { left, top, width, height } }
  } finally { image.close() }
}

export async function recognizeTicketImages(files: File[], onProgress: (done: number, total: number) => void, layout: TicketLayout = 'auto'): Promise<TicketExtraction[]> {
  const languagePath = new URL('.', location.href).href
  const resolvedWorker = new URL(workerUrl, location.href).href
  const resolvedCore = new URL(coreUrl, location.href).href
  const resolvedLanguage = new URL(languageUrl, location.href).href
  const resolvedEnglish = new URL(englishUrl, location.href).href
  const wrapper = URL.createObjectURL(new Blob([`
    const nativeFetch = self.fetch.bind(self);
    self.fetch = (input, init) => nativeFetch(
      typeof input === 'string' && input.endsWith('/por.traineddata.gz')
        ? ${JSON.stringify(resolvedLanguage)}
        : typeof input === 'string' && input.endsWith('/eng.traineddata.gz')
          ? ${JSON.stringify(resolvedEnglish)} : input, init);
    importScripts(${JSON.stringify(resolvedWorker)});
  `], { type: 'text/javascript' }))
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined
  try {
    worker = await createWorker(['por', 'eng'], OEM.LSTM_ONLY, {
      workerPath: wrapper, workerBlobURL: false, corePath: resolvedCore,
      langPath: languagePath, cacheMethod: 'none',
      errorHandler: () => { /* createWorker also rejects the failed job */ },
    })
    let activeLanguage = 'por+eng'
    const useLanguage = async (language: string) => {
      if (language !== activeLanguage) {
        await worker!.reinitialize(language)
        activeLanguage = language
      }
    }
    const results: TicketExtraction[] = []
    for (const file of files) {
      const { canvas, source } = await prepareTicketImage(file)
      await useLanguage('por')
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, tessedit_char_whitelist: '' })
      const full = (await worker.recognize(canvas, {}, { text: true, blocks: true })).data
      const lines = full.blocks?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines.map(line => line.words))) ?? []
      const plan = ticketRegions(lines, canvas.width, canvas.height, layout)
      if (!plan.regions.length) {
        const looksLikeJms = plan.layout !== 'auto' || /\bJMS\b|remetente|destinat[aá]rio|trajet[oó]ria/i.test(full.text)
        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, tessedit_char_whitelist: '' })
        const values = looksLikeJms ? emptyTicket() : extractTicket((await worker.recognize(file)).data.text)
        values.cliente = ''
        results.push({ values, layout: 'labels', warnings: [
          'Layout JMS não reconhecido com segurança. Confira os campos ou selecione o modelo do print; não foram usados números da barra do navegador.',
        ] })
      } else {
        const readings = []
        let driverPhoneRecovered = false
        const imageData = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
        const row = plan.table ? firstTableRow(imageData.data, canvas.width, plan.table) : null
        for (const region of plan.regions) {
          if (region.firstRow) {
            if (!row) continue
            region.box = { ...region.box, ...row }
          }
          const date = region.key === 'registro' || region.key === 'vencimento'
          await useLanguage(region.digits || date || ['telCliente', 'valor'].includes(region.key) || (region.key === 'tipo' && plan.layout === 'tiktok') ? 'eng' : 'por')
          await worker.setParameters({ tessedit_pageseg_mode: region.digits || date || region.key === 'valor' ? PSM.SINGLE_LINE : PSM.SINGLE_BLOCK, tessedit_char_whitelist: region.digits ? '0123456789' : date ? '0123456789-: ' : region.key === 'valor' ? '0123456789.,' : '' })
          let data = (await worker.recognize(canvas, { rectangle: {
            left: region.box.x0, top: region.box.y0, width: region.box.x1 - region.box.x0, height: region.box.y1 - region.box.y0,
          } }, { text: true, blocks: region.key === 'ultimaBipagem' })).data
          if (region.key === 'ultimaBipagem') {
            const contact = ticketDriverPhoneSpan(data.text)
            const words = data.blocks?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words))) ?? []
            const box = driverPhoneBox(words)
            let confirmedPhone: string | null = null
            if (contact && box) {
              const margin = Math.max(2, Math.round((box.y1 - box.y0) * .15))
              const cropBox = { x0: Math.max(region.box.x0, box.x0), y0: Math.max(region.box.y0, box.y0 - margin),
                x1: Math.min(region.box.x1, box.x1), y1: Math.min(region.box.y1, box.y1 + margin) }
              if (cropBox.x1 > cropBox.x0 && cropBox.y1 > cropBox.y0) {
                await useLanguage('eng')
                await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: '0123456789' })
                const crop = document.createElement('canvas')
                crop.width = cropBox.x1 - cropBox.x0; crop.height = cropBox.y1 - cropBox.y0
                const cropContext = crop.getContext('2d')
                if (!cropContext) throw new Error('O navegador não permite recortar o telefone do motorista.')
                const original = await createImageBitmap(file)
                try {
                  cropContext.drawImage(original, source.left, source.top, source.width, source.height, -cropBox.x0, -cropBox.y0, canvas.width, canvas.height)
                } finally { original.close() }
                const phones: (string | null)[] = []
                for (const scale of [1, 3]) {
                  const padded = document.createElement('canvas')
                  padded.width = crop.width * scale + 48; padded.height = crop.height * scale + 48
                  const ctx = padded.getContext('2d')
                  if (!ctx) throw new Error('O navegador não permite conferir o telefone do motorista.')
                  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, padded.width, padded.height)
                  ctx.imageSmoothingEnabled = false
                  ctx.drawImage(crop, 24, 24, crop.width * scale, crop.height * scale)
                  const text = (await worker.recognize(padded)).data.text.replace(/\s/g, '')
                  phones.push(/^\d+$/.test(text) ? recipientPhone(text) : null)
                  padded.width = 0; padded.height = 0
                }
                crop.width = 0; crop.height = 0
                if (phones[0] && phones[0] === phones[1]) {
                  confirmedPhone = phones[0]
                } else {
                  const originalPhone = ticketDriverPhone(data.text)
                  if (originalPhone && phones.includes(originalPhone)) confirmedPhone = originalPhone
                }
              }
              if (contact) {
                driverPhoneRecovered = Boolean(confirmedPhone && confirmedPhone !== ticketDriverPhone(data.text))
                data = { ...data, text: data.text.slice(0, contact.start) + (confirmedPhone || '[telefone ilegível]') + data.text.slice(contact.end) }
              }
            }
          }
          const validReading = (reading: { text: string; confidence: number }) => extractTicketRegions([{ region, ...reading }], plan.layout).values[region.key]
          if (region.key === 'endereco') {
            await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
            const confirmation = (await worker.recognize(canvas, { rectangle: {
              left: region.box.x0, top: region.box.y0, width: region.box.x1 - region.box.x0, height: region.box.y1 - region.box.y0,
            } })).data
            const first = validReading(data), second = validReading(confirmation)
            data = first && first.toLocaleLowerCase() === second.toLocaleLowerCase()
              ? { ...data, confidence: Math.min(data.confidence, confirmation.confidence) }
              : { ...data, text: '', confidence: 0 }
          }
          if (region.key === 'valor' && !validReading(data)) {
            const words = lines.flat().filter(word => word.bbox.x0 >= region.box.x0 && word.bbox.x1 <= region.box.x1 && word.bbox.y0 >= region.box.y0 && word.bbox.y1 <= region.box.y1)
            const sparse = { text: words.map(word => word.text).join(' '), confidence: Math.min(79, ...words.map(word => word.confidence)) }
            if (validReading(sparse)) data = { ...data, ...sparse }
          }
          if ((region.digits || region.key === 'valor') && !validReading(data)) {
            const alternatives = []
            for (const gain of [3, 6]) {
              const crop = numberContrast(canvas, region.box, gain)
              alternatives.push((await worker.recognize(crop)).data)
              crop.width = 0; crop.height = 0
            }
            if (validReading(alternatives[0]) && validReading(alternatives[0]) === validReading(alternatives[1])) {
              data = { ...alternatives[0], confidence: Math.min(alternatives[0].confidence, alternatives[1].confidence) }
            }
          }
          readings.push({ region, text: data.text, confidence: data.confidence })
        }
        const result = extractTicketRegions(readings, plan.layout)
        if (driverPhoneRecovered) result.warnings.push('Telefone do motorista relido no recorte numérico da última bipagem. Confira o número no print.')
        if (plan.table && !row) result.warnings.push('Não foi possível separar a primeira linha da trajetória. Confira a bipagem e o motorista manualmente.')
        results.push(result)
      }
      canvas.width = 0; canvas.height = 0
      onProgress(results.length, files.length)
    }
    return results
  } finally {
    await worker?.terminate()
    URL.revokeObjectURL(wrapper)
  }
}
