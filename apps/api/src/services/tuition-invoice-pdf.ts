import { createRequire } from "node:module";
import PdfPrinter from "pdfmake";
import type { TDocumentDefinitions } from "pdfmake/interfaces.js";
import {
  formatFinalizationDate,
  type loadInvoiceForPdf,
} from "./tuition-export.js";

const require = createRequire(import.meta.url);
const fontFiles = require("pdfmake/build/vfs_fonts.js") as Record<
  string,
  string
>;
const printer = new PdfPrinter({
  Roboto: {
    normal: Buffer.from(fontFiles["Roboto-Regular.ttf"], "base64"),
    bold: Buffer.from(fontFiles["Roboto-Medium.ttf"], "base64"),
  },
});
const currency = new Intl.NumberFormat("en-GB");
const money = (amount: bigint | number) => currency.format(amount);

export function renderInvoicePdf(
  invoice: Awaited<ReturnType<typeof loadInvoiceForPdf>>,
): Promise<Buffer> {
  const tableHeader = [
    "Class",
    "Attended",
    "Free trial",
    "Billable",
    "Rate (VND)",
    "Amount (VND)",
  ];
  const definition: TDocumentDefinitions = {
    info: { title: `ClassFlow tuition invoice ${invoice.invoiceNumber}` },
    pageSize: "A4",
    pageMargins: [36, 38, 36, 44],
    defaultStyle: { font: "Roboto", fontSize: 10, color: "#172339" },
    footer: (page, count) => ({
      text: `ClassFlow   |   Page ${page} of ${count}`,
      alignment: "right",
      color: "#52637b",
      fontSize: 8,
      margin: [36, 12, 36, 0],
    }),
    content: [
      { text: "ClassFlow", color: "#52429a", bold: true, fontSize: 13 },
      {
        text: "Tuition invoice",
        bold: true,
        fontSize: 25,
        margin: [0, 5, 0, 15],
      },
      {
        stack: [
          { text: invoice.studentNameSnapshot, bold: true, fontSize: 14 },
          { text: `Student code: ${invoice.studentCodeSnapshot}` },
          { text: `Invoice number: ${invoice.invoiceNumber}` },
          {
            text: `Billing month: ${invoice.billingMonth}   |   Finalized: ${formatFinalizationDate(invoice.finalizedAt)}`,
          },
        ],
        margin: [0, 0, 0, 16],
      },
      {
        stack: [
          { text: `Subtotal: ${money(invoice.subtotalVnd)} VND` },
          {
            text: `Discount: ${money(invoice.discountAmountVnd)} VND${invoice.redemption ? ` (${invoice.redemption.codeSnapshot})` : ""}`,
          },
          {
            text: `Total: ${money(invoice.totalVnd)} VND`,
            bold: true,
            color: "#52429a",
            fontSize: 15,
            margin: [0, 5, 0, 0],
          },
        ],
        unbreakable: true,
        alignment: "right",
        margin: [0, 0, 0, 16],
      },
      ...(invoice.items.length
        ? [
            {
              table: {
                headerRows: 1,
                dontBreakRows: true,
                widths: ["*", 42, 40, 38, 76, 88],
                body: [
                  tableHeader.map((text) => ({
                    text,
                    bold: true,
                    fillColor: "#edeaf8",
                  })),
                  ...invoice.items.map((item) => [
                    item.classNameSnapshot,
                    {
                      text: String(item.attendedSessions),
                      alignment: "right" as const,
                    },
                    {
                      text: String(item.freeTrialSessions),
                      alignment: "right" as const,
                    },
                    {
                      text: String(item.billableSessions),
                      alignment: "right" as const,
                    },
                    {
                      text:
                        item.ratePerSessionVnd === null
                          ? "—"
                          : money(item.ratePerSessionVnd),
                      alignment: "right" as const,
                    },
                    {
                      text: money(item.amountVnd),
                      alignment: "right" as const,
                    },
                  ]),
                ],
              },
              layout: "lightHorizontalLines",
            },
          ]
        : [
            { text: "No attended sessions in this invoice.", color: "#52637b" },
          ]),
    ],
  };

  return new Promise((resolve, reject) => {
    const doc = printer.createPdfKitDocument(definition);
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.once("error", reject);
    doc.once("end", () => resolve(Buffer.concat(chunks)));
    doc.end();
  });
}
