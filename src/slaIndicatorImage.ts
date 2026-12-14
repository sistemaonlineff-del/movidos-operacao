import { slaRate, slaWeekDates, visibleSlaProblems, type SlaSummary } from './jtSlaData'

type Report = { day: string; weekStart: string; rates: (number | null)[]; summary: SlaSummary }
const dateLabel = (day: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${day}T12:00:00Z`))
export const formatSla = (value: number) => `${value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`

export function renderSlaImage({ day, weekStart, rates, summary }: Report): HTMLCanvasElement {
  const problems = visibleSlaProblems(summary)
  const canvas = document.createElement('canvas')
  canvas.width = 1100
  canvas.height = 685 + problems.length * 38
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Não foi possível gerar a imagem neste navegador.')
  const red = '#ff0000'
  const rect = (color: string, x: number, y: number, w: number, h: number) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h) }
  const text = (value: string, x: number, y: number, font = '22px Arial', color = '#222', max?: number) => {
    ctx.font = font; ctx.fillStyle = color
    if (max === undefined) ctx.fillText(value, x, y)
    else ctx.fillText(value, x, y, max)
  }
  rect('#fff', 0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = red; ctx.lineWidth = 4; ctx.strokeRect(14, 14, 1072, 360)
  ctx.lineWidth = 2; ctx.strokeRect(22, 22, 1056, 344)
  rect(red, 34, 34, 620, 66)
  text('TOTAL GERAL SLA', 52, 80, 'bold 43px Arial', '#fff')
  text('J&T Express', 823, 79, 'bold 34px Arial', red)
  text('F VZPA-SP', 52, 153, 'bold 34px Arial', red)
  text(formatSla(slaRate(summary)), 49, 260, 'bold 100px Arial', red)
  text(dateLabel(day), 56, 328, 'bold 24px Arial', red)
  ctx.beginPath(); ctx.roundRect(677, 112, 373, 230, 24); ctx.fillStyle = red; ctx.fill()
  slaWeekDates(weekStart).forEach((date, index) => {
    const y = 146 + index * 29
    text(dateLabel(date), 704, y, 'bold 19px Arial', '#fff')
    text(rates[index] == null ? '—' : formatSla(rates[index]), 930, y, 'bold 19px Arial', '#fff')
  })
  rect(red, 34, 395, 1032, 47)
  text('TIPOS DE PROBLEMA', 54, 427, 'bold 25px Arial', '#fff')
  text(`Total geral · Quantidade total de pacotes (qtd a entregar): ${summary.total.toLocaleString('pt-BR')}`, 45, 482, 'bold 24px Arial')
  text(`Qtd. de entregas no prazo*: ${summary.delivered.toLocaleString('pt-BR')}`, 45, 519)
  text(`Fora do prazo*: ${summary.withoutDeliveryTime.toLocaleString('pt-BR')}`, 45, 551)
  text('* Critério deste relatório: ter ou não horário no JMS. Não compara com o prazo prometido.', 45, 581, '18px Arial')
  rect(red, 34, 599, 1032, 37)
  text('Tipo problemático', 52, 625, 'bold 20px Arial', '#fff')
  text('Quantidade', 922, 625, 'bold 20px Arial', '#fff')
  problems.forEach(({ name, count }, index) => {
    const y = 663 + index * 38
    if (index % 2 === 0) rect('#f6f0f0', 34, y - 24, 1032, 36)
    text(name, 52, y, '20px Arial', '#222', 850)
    text(count.toLocaleString('pt-BR'), 954, y, 'bold 20px Arial', red)
  })
  if (!problems.length) text('Nenhum tipo de problema informado.', 52, 663, '20px Arial', '#555')
  return canvas
}
