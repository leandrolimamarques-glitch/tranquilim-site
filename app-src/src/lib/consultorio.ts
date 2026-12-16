import { encode } from "uqr";

// Convite do consultório: um link fixo de cada pediatra (vira QR no cartaz, no cartão
// e na tela do celular). A família abre, cria a conta, cadastra a criança e aceita;
// só então o pediatra passa a acompanhar. O link não dá acesso a nada sozinho.

export const CHAVE_CONVITE = "tq:consultorio";
const PREFIXO = "#/acompanhar/";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O convite guardado no aparelho vale 30 dias (dá tempo de confirmar o e-mail e cadastrar a criança). */
const VALIDADE_MS = 30 * 24 * 60 * 60 * 1000;

export type PediatraConvite = { id: string; nome: string; titulo?: string; registro: string; local?: string };

export function idValido(id: unknown): id is string {
  return typeof id === "string" && UUID.test(id);
}

export function linkConsultorio(base: string, pediatraId: string): string {
  return `${base.replace(/\/+$/, "")}/${PREFIXO}${pediatraId}`;
}

/** Id do pediatra no endereço aberto pela família, ou null. */
export function idDoEndereco(hash: string): string | null {
  if (!hash.startsWith(PREFIXO)) return null;
  const id = hash.slice(PREFIXO.length).split(/[/?&]/)[0];
  return idValido(id) ? id.toLowerCase() : null;
}

type Armazem = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function guardarConvite(id: string, agora = Date.now(), armazem: Armazem = localStorage) {
  try {
    armazem.setItem(CHAVE_CONVITE, JSON.stringify({ id, em: agora }));
  } catch {
    // sem armazenamento: a família ainda pode escolher o pediatra em Ajustes
  }
}

export function lerConvite(agora = Date.now(), armazem: Armazem = localStorage): string | null {
  try {
    const v = JSON.parse(armazem.getItem(CHAVE_CONVITE) ?? "null") as { id?: unknown; em?: unknown } | null;
    if (!v || !idValido(v.id) || typeof v.em !== "number" || agora - v.em > VALIDADE_MS) return null;
    return v.id;
  } catch {
    return null;
  }
}

export function esquecerConvite(armazem: Armazem = localStorage) {
  try {
    armazem.removeItem(CHAVE_CONVITE);
  } catch {
    // nada a fazer
  }
}

/** Crianças da conta que ainda não estão com este pediatra. */
export function criancasSemOPediatra<K extends { id: string; pediatras: { id: string }[] }>(criancas: K[], pediatraId: string): K[] {
  return criancas.filter((k) => !k.pediatras.some((p) => p.id === pediatraId));
}

/** "Médico pediatra · CRM-SP 000000 · RQE 000000". */
export function linhaDoPediatra(p: Pick<PediatraConvite, "titulo" | "registro">): string {
  return [p.titulo, p.registro].filter(Boolean).join(" · ");
}

/** Matriz do QR (true = módulo escuro), sem margem. Correção M: aguenta cartaz amassado. */
export function matrizQr(texto: string): boolean[][] {
  return encode(texto, { ecc: "M", border: 0 }).data;
}

/** Caminho SVG com um quadrado por módulo escuro (viewBox 0 0 n n). */
export function caminhoQr(m: boolean[][]): string {
  let d = "";
  m.forEach((linha, y) => linha.forEach((escuro, x) => {
    if (escuro) d += `M${x} ${y}h1v1h-1z`;
  }));
  return d;
}
