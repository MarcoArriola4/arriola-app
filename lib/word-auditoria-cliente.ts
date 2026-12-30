// Reporte para el cliente en Word (.docx), vertical y con lo esencial. El Word completo del Reporte 2 está en word-auditoria.ts.
import { readFile } from "fs/promises";
import path from "path";
import { AlignmentType, BorderStyle, Document, Footer, HeadingLevel, ImageRun, Packer, PageNumber, Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, VerticalAlign, WidthType } from "docx";
import { COLUMNAS_CLIENTE, cifrasCliente, vigenciaTxt, type ReporteCliente, type TonoCliente } from "./auditoria-cliente";

const OSCURO = "1F1F1F";
const COLOR: Record<TonoCliente, string> = { verde: "1B5E20", azul: "0D47A1", ambar: "8A5A00", rojo: "B71C1C", gris: "555555" };
const ANCHO = 10512; // carta con márgenes de 0.6"
const ANCHOS = [3150, 1700, 1650, 1450, 2562];
const nada = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const raya = { style: BorderStyle.SINGLE, size: 4, color: "E2E2E2" };
const sinBordes = { top: nada, bottom: nada, left: nada, right: nada, insideHorizontal: nada, insideVertical: nada };
const t = (text: string, o: { bold?: boolean; size?: number; color?: string } = {}) => new TextRun({ text, font: "Calibri", size: o.size ?? 19, bold: o.bold, color: o.color ?? "222222" });
const p = (...children: TextRun[]) => new Paragraph({ children, spacing: { after: 20 } });
const celda = (children: Paragraph[], ancho: number, fondo?: string) => new TableCell({ children, verticalAlign: VerticalAlign.CENTER, width: { size: ancho, type: WidthType.DXA }, shading: fondo ? { type: ShadingType.CLEAR, color: "auto", fill: fondo } : undefined, margins: { top: 90, bottom: 90, left: 110, right: 110 } });
const tabla = (anchos: number[], rows: TableRow[], borders: ConstructorParameters<typeof Table>[0]["borders"]) => new Table({ width: { size: ANCHO, type: WidthType.DXA }, columnWidths: anchos, layout: TableLayoutType.FIXED, borders, rows });

export async function auditoriaClienteEnWord({ cliente, fecha, reporte: x }: { cliente: string; fecha: string; reporte: ReporteCliente }) {
  const logo = await readFile(path.join(process.cwd(), "public", "logo.png")).catch(() => null);
  const mitad = ANCHO / 2, cuarto = ANCHO / 4;
  const doc = new Document({
    creator: "Arriola Abogados",
    title: `Reporte de marcas · ${cliente}`,
    styles: { default: { document: { run: { font: "Calibri", size: 19 } } } },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 720, bottom: 720, left: 864, right: 864 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [t(`Arriola Abogados · Información del IMPI consultada el ${fecha} · Página `, { size: 15, color: "888888" }), new TextRun({ children: [PageNumber.CURRENT], font: "Calibri", size: 15, color: "888888" })] })] }) },
      children: [
        tabla([mitad, mitad], [new TableRow({ children: [
          celda([new Paragraph({ children: logo ? [new ImageRun({ type: "png", data: logo, transformation: { width: 165, height: 60 } })] : [t("ARRIOLA ABOGADOS", { bold: true, size: 30, color: "8DC63F" })] })], mitad, OSCURO),
          celda([new Paragraph({ alignment: AlignmentType.RIGHT, children: [t("Reporte de marcas", { bold: true, size: 30, color: "FFFFFF" })] }), new Paragraph({ alignment: AlignmentType.RIGHT, children: [t(fecha, { color: "BBBBBB" })] })], mitad, OSCURO),
        ] })], sinBordes),
        new Paragraph({ spacing: { before: 320, after: 200 }, children: [t(cliente, { bold: true, size: 34 })] }),
        tabla([cuarto, cuarto, cuarto, cuarto], [new TableRow({ children: cifrasCliente(x).map((c) => celda([p(t(String(c.n), { bold: true, size: 36, color: COLOR[c.tono] })), p(t(c.t, { size: 17, color: "666666" }))], cuarto, "F7F7F7")) })], sinBordes),
        // Un encabezado por titular y debajo una sola tabla con sus marcas, separadas por estatus
        ...x.grupos.flatMap((g) => [
          new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { before: 400, after: 20 }, children: [t("Titular", { size: 17, color: "666666" })] }),
          new Paragraph({ keepNext: true, spacing: { after: 120 }, children: [t(g.titular, { bold: true, size: 25, color: OSCURO }), t(`   ${g.total} ${g.total === 1 ? "marca" : "marcas"}`, { size: 19, color: "888888" })] }),
          tabla(ANCHOS, [
            new TableRow({ tableHeader: true, cantSplit: true, children: COLUMNAS_CLIENTE.map((h, i) => celda([p(t(h, { bold: true, size: 16, color: "666666" }))], ANCHOS[i], "F7F7F7")) }),
            ...g.secciones.flatMap((s) => [
              new TableRow({ cantSplit: true, children: [new TableCell({ columnSpan: ANCHOS.length, margins: { top: 140, bottom: 60, left: 110, right: 110 }, children: [new Paragraph({ keepNext: true, children: [t(s.titulo, { bold: true, size: 20, color: OSCURO }), t(`  ${s.filas.length}`, { size: 18, color: "888888" })] })] })] }),
              ...s.filas.map((f) => new TableRow({ cantSplit: true, children: [
                [p(t(f.marca, { bold: true, size: 21 })), p(t(f.clase, { size: 16, color: "666666" }))],
                [p(t(f.expediente)), ...(f.registro ? [p(t(`Registro ${f.registro}`, { size: 16, color: "666666" }))] : [])],
                [p(t(f.estatus, { bold: true, color: COLOR[f.tono] }))],
                [p(t(vigenciaTxt(s.id, f)))],
                [p(t(f.sigue, { bold: f.atencion, color: f.atencion ? COLOR[f.tono] : "333333" }))],
              ].map((c, i) => celda(c, ANCHOS[i])) })),
            ]),
          ], { ...sinBordes, top: raya, bottom: raya, insideHorizontal: raya }),
        ]),
        ...(x.total ? [] : [new Paragraph({ spacing: { before: 300 }, children: [t("No se encontraron marcas en el IMPI a nombre de los titulares consultados.", { color: "666666" })] })]),
        ...x.glosario.map((g, i) => new Paragraph({ spacing: { before: i ? 0 : 360, after: 60 }, keepLines: true, children: [t(`${g.termino}: `, { bold: true, size: 17 }), t(g.texto, { size: 17, color: "555555" })] })),
      ],
    }],
  });
  return Packer.toBuffer(doc);
}
