// Cartaz (A4) e cartões (10 por folha A4) com o QR do consultório. O QR leva ao link
// fixo do pediatra; a família cria a conta, cadastra a criança e aceita no app.
// Sem promessa de resultado (CFM, Res. 2.336/2023): nome, título, CRM e RQE do médico,
// o que o app faz e o 192.

import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, type PDFPage } from "pdf-lib";
import { linhaDoPediatra, matrizQr } from "../src/lib/consultorio";
import { BRANCO, bytesFontes, coruja, CREME, hex, LINHA, LUZ, MUDO, NOITE, PLUMA, quebrar, type Fontes } from "./documento-pdf";

export type PediatraCartaz = { nome: string; titulo: string | null; registro: string | null };
export type ModeloConvite = "cartaz" | "cartoes";

const VERMELHO = hex("#C0392B");
const L = 595.28;
const A = 841.89;

/** QR com margem clara de 4 módulos; (x, y) é o canto inferior esquerdo, lado = tamanho total. */
function desenharQr(p: PDFPage, link: string, x: number, y: number, lado: number) {
  const m = matrizQr(link);
  const n = m.length + 8;
  const t = lado / n;
  p.drawRectangle({ x, y, width: lado, height: lado, color: BRANCO });
  m.forEach((linha, i) => {
    let j = 0;
    while (j < linha.length) {
      if (!linha[j]) { j++; continue; }
      let k = j;
      while (k < linha.length && linha[k]) k++;
      // Um retângulo por trecho escuro da linha, com sobra mínima para não abrir frestas na impressão.
      p.drawRectangle({ x: x + (4 + j) * t, y: y + lado - (4 + i + 1) * t - 0.05, width: (k - j) * t + 0.05, height: t + 0.1, color: NOITE });
      j = k;
    }
  });
}

function centro(p: PDFPage, texto: string, y: number, fonte: Fontes[keyof Fontes], tam: number, cor = NOITE, cx = L / 2) {
  p.drawText(texto, { x: cx - fonte.widthOfTextAtSize(texto, tam) / 2, y, size: tam, font: fonte, color: cor });
}

function cartaz(pdf: PDFDocument, f: Fontes, med: PediatraCartaz, link: string, enderecoCurto: string) {
  const p = pdf.addPage([L, A]);
  p.drawRectangle({ x: 0, y: 0, width: L, height: A, color: CREME });
  // Topo azul-noite com a coruja.
  const topo = 240;
  p.drawRectangle({ x: 0, y: A - topo, width: L, height: topo, color: NOITE });
  p.drawRectangle({ x: 0, y: A - topo, width: L, height: 5, color: LUZ });
  // Coruja sobre um disco claro, para não sumir no azul-noite.
  p.drawCircle({ x: L / 2, y: A - 86, size: 58, color: PLUMA });
  coruja(p, L / 2 - 46, A - 38, 92);
  centro(p, "Tranquilim", A - 184, f.marca, 40, PLUMA);
  centro(p, "Orientação em saúde infantil, na hora da dúvida", A - 210, f.medio, 14, PLUMA);

  // Quem convida.
  let y = A - topo - 52;
  centro(p, "Acompanhe seu filho com", y, f.medio, 15, MUDO);
  y -= 34;
  let tamNome = 30;
  while (f.marca.widthOfTextAtSize(med.nome, tamNome) > L - 100 && tamNome > 18) tamNome -= 1;
  centro(p, med.nome, y, f.marca, tamNome);
  const reg = linhaDoPediatra({ titulo: med.titulo ?? undefined, registro: med.registro ?? "" });
  if (reg) { y -= 22; centro(p, reg, y, f.medio, 12, MUDO); }

  // QR.
  const lado = 230;
  y -= 24 + lado;
  p.drawRectangle({ x: L / 2 - lado / 2 - 10, y: y - 10, width: lado + 20, height: lado + 20, color: BRANCO, borderColor: LUZ, borderWidth: 3 });
  desenharQr(p, link, L / 2 - lado / 2, y, lado);
  y -= 30;
  centro(p, enderecoCurto, y, f.texto, 9.5, MUDO);

  // Passos.
  const passos = ["Aponte a câmera do celular para o código", "Crie sua conta e cadastre a criança", "Toque em Aceitar para ligar ao pediatra"];
  const larg = (L - 96) / 3;
  y -= 40;
  passos.forEach((t, i) => {
    const cx = 48 + larg * i + larg / 2;
    p.drawCircle({ x: cx, y: y + 4, size: 13, color: LUZ });
    centro(p, String(i + 1), y - 1, f.forte, 14, NOITE, cx);
    quebrar(t, f.medio, 11.5, larg - 18).forEach((l, j) => centro(p, l, y - 30 - j * 15, f.medio, 11.5, NOITE, cx));
  });

  // O que tem no app, sem promessa.
  y -= 92;
  quebrar("Carteira de vacinação, curva de crescimento, aulas curtas e o que fazer quando aparece febre ou outro susto. O app orienta e não substitui a consulta.", f.texto, 11, L - 140)
    .forEach((l, j) => centro(p, l, y - j * 16, f.texto, 11, MUDO));

  // 192 sempre à vista.
  p.drawRectangle({ x: 0, y: 0, width: L, height: 46, color: VERMELHO });
  centro(p, "Emergência: ligue 192 (SAMU)", 17, f.forte, 15, BRANCO);
}

function cartoes(pdf: PDFDocument, f: Fontes, med: PediatraCartaz, link: string) {
  const p = pdf.addPage([L, A]);
  const w = 85 * 2.8346; // 85 x 55 mm, cartão de visita
  const h = 55 * 2.8346;
  const x0 = (L - 2 * w) / 2;
  const y0 = (A - 5 * h) / 2;
  // Linhas de corte, bem claras.
  for (let i = 0; i <= 2; i++) p.drawLine({ start: { x: x0 + i * w, y: y0 - 12 }, end: { x: x0 + i * w, y: y0 + 5 * h + 12 }, thickness: 0.4, color: LINHA, dashArray: [3, 3] });
  for (let j = 0; j <= 5; j++) p.drawLine({ start: { x: x0 - 12, y: y0 + j * h }, end: { x: x0 + 2 * w + 12, y: y0 + j * h }, thickness: 0.4, color: LINHA, dashArray: [3, 3] });
  for (let c = 0; c < 2; c++) {
    for (let r = 0; r < 5; r++) {
      const x = x0 + c * w;
      const y = y0 + r * h;
      p.drawRectangle({ x, y: y + h - 4, width: w, height: 4, color: NOITE });
      p.drawRectangle({ x, y: y + h - 4, width: 46, height: 4, color: LUZ });
      const q = 112;
      desenharQr(p, link, x + 12, y + (h - q) / 2 - 2, q);
      const tx = x + 12 + q + 10;
      const larg = x + w - 12 - tx;
      let ty = y + h - 30;
      coruja(p, tx, ty + 14, 18);
      p.drawText("Tranquilim", { x: tx + 21, y: ty, size: 12, font: f.marca, color: NOITE });
      ty -= 18;
      for (const l of quebrar("Aponte a câmera, crie a conta e aceite para ligar ao pediatra.", f.texto, 7.2, larg)) {
        p.drawText(l, { x: tx, y: ty, size: 7.2, font: f.texto, color: NOITE });
        ty -= 9.5;
      }
      ty -= 4;
      let tam = 9.5;
      while (f.marca.widthOfTextAtSize(med.nome, tam) > larg && tam > 7) tam -= 0.5;
      for (const l of quebrar(med.nome, f.marca, tam, larg)) {
        p.drawText(l, { x: tx, y: ty, size: tam, font: f.marca, color: NOITE });
        ty -= tam + 2;
      }
      for (const l of [med.titulo, med.registro].filter((x): x is string => !!x).flatMap((t) => quebrar(t, f.medio, 6.3, larg))) {
        p.drawText(l, { x: tx, y: ty, size: 6.3, font: f.medio, color: MUDO });
        ty -= 8;
      }
      p.drawText("Emergência: 192", { x: tx, y: y + 10, size: 7.5, font: f.forte, color: VERMELHO });
    }
  }
}

export async function gerarPdfConvite(modelo: ModeloConvite, med: PediatraCartaz, link: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(modelo === "cartaz" ? `Cartaz do consultório - ${med.nome}` : `Cartões do consultório - ${med.nome}`);
  pdf.setAuthor(med.nome);
  pdf.setCreator("Tranquilim");
  pdf.setProducer("Tranquilim");
  const b = bytesFontes();
  const f: Fontes = {
    texto: await pdf.embedFont(b.texto, { subset: true }),
    medio: await pdf.embedFont(b.medio, { subset: true }),
    forte: await pdf.embedFont(b.forte, { subset: true }),
    marca: await pdf.embedFont(b.marca, { subset: true }),
  };
  const enderecoCurto = link.replace(/^https?:\/\//, "").split("/")[0];
  if (modelo === "cartaz") cartaz(pdf, f, med, link, enderecoCurto);
  else cartoes(pdf, f, med, link);
  return pdf.save();
}
