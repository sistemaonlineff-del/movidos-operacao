import { jsPDF } from "jspdf";
import { closingDate, closingMoney, isSunday, REGULAR_CENTS, SUNDAY_CENTS, type ClosingDriver } from "./lastMileClosingData.js";

export function driverPdf(driver: ClosingDriver, days: string[], period: string) {
  const pdf = new jsPDF();
  pdf.setFontSize(17);
  pdf.text("Fechamento quinzenal - Last Mile Várzea", 15, 20);
  pdf.setFontSize(11);
  const label = pdf.splitTextToSize(`${driver.name} | Código JMS: ${driver.code}`, 180);
  pdf.text(label, 15, 30);
  const start = 32 + label.length * 5;
  pdf.text(period, 15, start);
  pdf.setFont("helvetica", "bold");
  pdf.text("Data", 15, start + 10);
  pdf.text("Pacotes", 105, start + 10, { align: "right" });
  pdf.text("Valor por pacote", 150, start + 10, { align: "right" });
  pdf.text("Subtotal", 195, start + 10, { align: "right" });
  pdf.setFont("helvetica", "normal");
  days.forEach((day, index) => {
    const y = start + 18 + index * 7;
    const count = driver.days[day] ?? 0;
    const cents = isSunday(day) ? SUNDAY_CENTS : REGULAR_CENTS;
    pdf.text(closingDate(day), 15, y);
    pdf.text(String(count), 105, y, { align: "right" });
    pdf.text(closingMoney(cents), 150, y, { align: "right" });
    pdf.text(closingMoney(count * cents), 195, y, { align: "right" });
  });
  const end = start + 21 + days.length * 7;
  pdf.setFont("helvetica", "bold");
  pdf.text(`Total bruto: ${driver.regular + driver.sunday} pacotes | ${closingMoney(driver.grossCents)}`, 15, end);
  pdf.setFont("helvetica", "normal");
  pdf.text(`Descontos PNR: ${closingMoney(driver.pnrCents)}`, 15, end + 8);
  pdf.setFont("helvetica", "bold");
  pdf.text(`Total líquido: ${closingMoney(driver.cents)}`, 15, end + 16);
  return pdf;
}
