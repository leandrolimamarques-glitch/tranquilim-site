import { describe, expect, it } from "vitest";
import { caminhoQr, criancasSemOPediatra, esquecerConvite, guardarConvite, idDoEndereco, idValido, lerConvite, linhaDoPediatra, linkConsultorio, matrizQr } from "./consultorio";

const ID = "9f9081ec-7457-4fe9-a2e7-b8a518b002a8";

function armazem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe("convite do consultório", () => {
  it("monta o link e lê o id de volta", () => {
    const link = linkConsultorio("https://app.tranquilim.com.br/", ID);
    expect(link).toBe(`https://app.tranquilim.com.br/#/acompanhar/${ID}`);
    expect(idDoEndereco(new URL(link).hash)).toBe(ID);
    expect(idDoEndereco(`#/acompanhar/${ID.toUpperCase()}`)).toBe(ID);
  });

  it("ignora endereço que não é convite ou id inválido", () => {
    expect(idDoEndereco("#/pediatra")).toBeNull();
    expect(idDoEndereco("#/acompanhar/abc")).toBeNull();
    expect(idDoEndereco("#/acompanhar/' or 1=1")).toBeNull();
    expect(idValido(ID)).toBe(true);
    expect(idValido(42)).toBe(false);
  });

  it("guarda o convite no aparelho por 30 dias", () => {
    const a = armazem();
    guardarConvite(ID, 1000, a);
    expect(lerConvite(1000 + 29 * 86_400_000, a)).toBe(ID);
    expect(lerConvite(1000 + 31 * 86_400_000, a)).toBeNull();
    esquecerConvite(a);
    expect(lerConvite(1000, a)).toBeNull();
  });

  it("não quebra com lixo guardado", () => {
    const a = armazem();
    a.setItem("tq:consultorio", "{não é json");
    expect(lerConvite(0, a)).toBeNull();
    a.setItem("tq:consultorio", JSON.stringify({ id: "x", em: 0 }));
    expect(lerConvite(0, a)).toBeNull();
  });

  it("só oferece as crianças que ainda não estão com o pediatra", () => {
    const ks = [
      { id: "a", pediatras: [{ id: ID }] },
      { id: "b", pediatras: [] },
      { id: "c", pediatras: [{ id: "outro" }] },
    ];
    expect(criancasSemOPediatra(ks, ID).map((k) => k.id)).toEqual(["b", "c"]);
  });

  it("linha do pediatra com título, CRM e RQE", () => {
    expect(linhaDoPediatra({ titulo: "Médico pediatra", registro: "CRM-SP 199456 · RQE 155505" })).toBe("Médico pediatra · CRM-SP 199456 · RQE 155505");
    expect(linhaDoPediatra({ registro: "CRM-SP 1" })).toBe("CRM-SP 1");
  });

  it("gera um QR quadrado, com os três quadrados de canto", () => {
    const m = matrizQr(linkConsultorio("https://app.tranquilim.com.br", ID));
    const n = m.length;
    expect(n).toBeGreaterThanOrEqual(21);
    expect(m.every((l) => l.length === n)).toBe(true);
    // Canto: borda 7x7 escura com miolo 3x3 escuro e anel claro.
    for (const [x0, y0] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      expect(m[y0][x0]).toBe(true);
      expect(m[y0 + 6][x0 + 6]).toBe(true);
      expect(m[y0 + 1][x0 + 1]).toBe(false);
      expect(m[y0 + 3][x0 + 3]).toBe(true);
    }
    expect(caminhoQr([[true, false], [false, true]])).toBe("M0 0h1v1h-1zM1 1h1v1h-1z");
  });
});
