import { slaWeekDates, type SlaSummary } from './jtSlaData'

type Report = { day: string; weekStart: string; rate: number; rates: (number | null)[]; summary: SlaSummary }
const dateLabel = (day: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${day}T12:00:00Z`))
const percent = (value: number | null) => value === null ? '—' : `${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`

function canvas(width: number, height: number, title: string, day: string) {
  const element = document.createElement('canvas')
  element.width = width; element.height = height
  const context = element.getContext('2d')
  if (!context) throw new Error('Não foi possível gerar a imagem neste navegador.')
  context.fillStyle = '#fff'; context.fillRect(0, 0, width, height)
  context.fillStyle = '#ad1723'; context.fillRect(0, 0, width, 105)
  context.fillStyle = '#fff'; context.font = 'bold 34px Arial'; context.fillText(title, 44, 58)
  context.font = '20px Arial'; context.fillText(`J&T Express  ·  ${dateLabel(day)}`, 44, 87)
  return { element, context }
}

function text(context: CanvasRenderingContext2D, value: string, x: number, y: number, font = '22px Arial', color = '#222', width?: number) {
  context.font = font; context.fillStyle = color; context.fillText(value, x, y, width)
}

export function renderSlaImages(report: Report): { sla: HTMLCanvasElement; problems: HTMLCanvasElement } {
  const dates = slaWeekDates(report.weekStart)
  const sla = canvas(1100, 680, 'SLA DIÁRIO', report.day)
  text(sla.context, 'SLA informado pelo operador', 44, 162, '23px Arial')
  text(sla.context, percent(report.rate), 44, 258, 'bold 90px Arial', '#ad1723')
  text(sla.context, 'Semana de referência', 44, 326, 'bold 24px Arial')
  dates.forEach((date, index) => {
    const y = 375 + index * 39
    if (index % 2 === 0) { sla.context.fillStyle = '#f6f0f0'; sla.context.fillRect(44, y - 28, 1012, 36) }
    text(sla.context, dateLabel(date), 58, y, '21px Arial')
    text(sla.context, percent(report.rates[index]), 830, y, 'bold 21px Arial', '#ad1723')
  })

  const height = Math.max(580, 355 + report.summary.problems.length * 38)
  const problems = canvas(1100, height, 'TIPOS DE PROBLEMA', report.day)
  text(problems.context, `Remessas: ${report.summary.total.toLocaleString('pt-BR')}`, 44, 158, 'bold 29px Arial')
  text(problems.context, `Com horário de entrega: ${report.summary.delivered.toLocaleString('pt-BR')}`, 44, 202)
  text(problems.context, `Sem horário de entrega: ${report.summary.withoutDeliveryTime.toLocaleString('pt-BR')}`, 44, 240)
  problems.context.fillStyle = '#ad1723'; problems.context.fillRect(44, 263, 1012, 42)
  text(problems.context, 'Tipo problemático', 58, 292, 'bold 21px Arial', '#fff')
  text(problems.context, 'Quantidade', 902, 292, 'bold 21px Arial', '#fff')
  report.summary.problems.forEach(({ name, count }, index) => {
    const y = 335 + index * 38
    if (index % 2 === 0) { problems.context.fillStyle = '#f6f0f0'; problems.context.fillRect(44, y - 25, 1012, 36) }
    text(problems.context, name, 58, y, '20px Arial', '#222', 810)
    text(problems.context, count.toLocaleString('pt-BR'), 940, y, 'bold 20px Arial', '#ad1723')
  })
  text(problems.context, 'Sem horário é uma pendência de horário, não prova de atraso.', 44, height - 31, '19px Arial', '#555')
  return { sla: sla.element, problems: problems.element }
}
