import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { caminhoQr, criancasSemOPediatra, esquecerConvite, linhaDoPediatra, linkConsultorio, matrizQr, type PediatraConvite } from "../lib/consultorio";
import { compartilharPdf } from "../lib/pdf";
import type { Sessao } from "../lib/store";

/** Quem convidou (dados profissionais públicos). null = convite inválido ou não carregou. */
function usePediatraConvite(id: string | null): PediatraConvite | null | undefined {
  const [p, setP] = useState<PediatraConvite | null | undefined>(id ? undefined : null);
  useEffect(() => {
    if (!id) return;
    let vivo = true;
    api.get<{ pediatra: PediatraConvite }>(`/api/publico/pediatra/${id}`)
      .then((r) => vivo && setP(r.pediatra))
      .catch((e: Error & { status?: number }) => {
        if (!vivo) return;
        if (e.status === 404) esquecerConvite();
        setP(null);
      });
    return () => {
      vivo = false;
    };
  }, [id]);
  return p;
}

/** Na tela de entrada: a família chegou pelo QR do consultório. */
export function ConviteNaEntrada({ id }: { id: string }) {
  const p = usePediatraConvite(id);
  if (!p) return null;
  return (
    <div className="card" style={{ borderColor: "var(--luz)", borderWidth: 2 }}>
      <p className="muted pequeno" style={{ margin: 0, fontWeight: 700 }}>CONVITE DO CONSULTÓRIO</p>
      <h2 style={{ margin: 0 }}>{p.nome}</h2>
      <p className="muted" style={{ margin: 0 }}>{linhaDoPediatra(p)}{p.local ? ` · ${p.local}` : ""}</p>
      <p style={{ margin: 0 }}>Crie sua conta e cadastre a criança. Depois é só tocar em <b>Aceitar</b> para este pediatra acompanhar pelo app.</p>
    </div>
  );
}

/** No início: liga as crianças ao pediatra do convite, com o aceite da família. */
export function ConviteNoInicio({ id, sessao, recarregar }: { id: string; sessao: Sessao; recarregar: () => Promise<void> }) {
  const p = usePediatraConvite(id);
  const faltam = criancasSemOPediatra(sessao.criancas, id);
  const [marcadas, setMarcadas] = useState<string[] | null>(null);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const proprio = id === sessao.conta.id;
  const jaLigado = sessao.criancas.length > 0 && faltam.length === 0;
  useEffect(() => {
    if (proprio || jaLigado) esquecerConvite();
  }, [proprio, jaLigado]);
  if (proprio || jaLigado || !p || faltam.length === 0) return null;
  const sel = marcadas ?? faltam.map((k) => k.id);

  const aceitar = async () => {
    setErro("");
    setEnviando(true);
    try {
      for (const k of sel) await api.post(`/api/criancas/${k}/pediatra`, { pediatraId: id });
      esquecerConvite();
      await recarregar();
    } catch (e) {
      setErro((e as Error).message);
      setEnviando(false);
    }
  };

  return (
    <div className="card" style={{ borderColor: "var(--luz)", borderWidth: 2 }}>
      <h3>Acompanhar com {p.nome}?</h3>
      <p className="muted">{linhaDoPediatra(p)}. Você abriu o convite do consultório. Ao aceitar, este pediatra vê as vacinas, medidas, diário e perguntas das crianças que você marcar. Dá para tirar quando quiser, em Ajustes.</p>
      {faltam.map((k) => (
        <label key={k.id} className="sinal" style={{ borderWidth: 1, padding: "8px 12px" }}>
          <input type="checkbox" checked={sel.includes(k.id)} onChange={() => setMarcadas(sel.includes(k.id) ? sel.filter((x) => x !== k.id) : [...sel, k.id])} />
          <span>{k.crianca.nome}</span>
        </label>
      ))}
      {erro && <p className="pequeno" style={{ color: "var(--ps)" }}>{erro}</p>}
      <div className="grade2">
        <button className="btn sec" onClick={() => { esquecerConvite(); void recarregar(); }}>Agora não</button>
        <button className="btn" disabled={sel.length === 0 || enviando} onClick={() => void aceitar()}>{enviando ? "Aguarde…" : "Aceitar"}</button>
      </div>
    </div>
  );
}

function Qr({ texto, rotulo }: { texto: string; rotulo: string }) {
  const m = matrizQr(texto);
  const n = m.length + 8;
  return (
    <svg viewBox={`-4 -4 ${n} ${n}`} role="img" aria-label={rotulo} style={{ width: "100%", height: "auto", background: "#fff", borderRadius: 12, display: "block" }} shapeRendering="crispEdges">
      <path d={caminhoQr(m)} fill="#1E2A47" />
    </svg>
  );
}

/** Painel do pediatra: o QR fixo do consultório, para mostrar, mandar e imprimir. */
export function QrDoConsultorio({ pediatraId }: { pediatraId: string }) {
  const link = linkConsultorio(location.origin, pediatraId);
  const [grande, setGrande] = useState(false);
  const [msg, setMsg] = useState("");
  const pdf = (modelo: "cartaz" | "cartoes") => {
    setMsg("");
    compartilharPdf(`/api/pediatra/convite.pdf?modelo=${modelo}`, modelo === "cartaz" ? "tranquilim-cartaz.pdf" : "tranquilim-cartoes.pdf").catch((e: Error) => setMsg(e.message));
  };
  const mandarLink = async () => {
    setMsg("");
    const texto = `Acompanhe seu filho comigo pelo Tranquilim. Abra o link, crie a conta, cadastre a criança e toque em Aceitar: ${link}`;
    const nav = navigator as Navigator & { share?: (d: { text: string }) => Promise<void> };
    try {
      if (nav.share) await nav.share({ text: texto });
      else {
        await navigator.clipboard.writeText(texto);
        setMsg("Mensagem com o link copiada.");
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setMsg("Não consegui compartilhar. Copie o link abaixo.");
    }
  };

  if (grande) {
    return (
      <div className="card" style={{ alignItems: "center", textAlign: "center" }}>
        <p style={{ margin: 0 }}><b>Aponte a câmera do celular</b></p>
        <div style={{ width: "100%", maxWidth: 340 }}><Qr texto={link} rotulo="QR do consultório" /></div>
        <p className="muted pequeno" style={{ margin: 0 }}>A família cria a conta, cadastra a criança e toca em Aceitar.</p>
        <button className="btn sec bloco" onClick={() => setGrande(false)}>Fechar</button>
      </div>
    );
  }
  return (
    <div className="card">
      <h3>QR do consultório</h3>
      <p className="muted">A família aponta a câmera, cria a conta e aceita: a criança aparece aqui na sua lista. O código é sempre o mesmo, pode imprimir.</p>
      <div style={{ display: "grid", gridTemplateColumns: "96px 1fr", gap: 12, alignItems: "center" }}>
        <button onClick={() => setGrande(true)} aria-label="Mostrar o QR grande" style={{ padding: 0, border: 0, background: "none", minHeight: 44 }}>
          <Qr texto={link} rotulo="QR do consultório" />
        </button>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <button className="btn" onClick={() => setGrande(true)}>Mostrar na tela</button>
          <button className="btn sec" onClick={() => void mandarLink()}>Mandar o link</button>
        </div>
      </div>
      <div className="grade2">
        <button className="btn contorno" onClick={() => pdf("cartaz")}>Cartaz A4</button>
        <button className="btn contorno" onClick={() => pdf("cartoes")}>10 cartões</button>
      </div>
      <p className="pequeno muted" style={{ margin: 0, wordBreak: "break-all" }}>{link}</p>
      {msg && <p className="pequeno">{msg}</p>}
    </div>
  );
}
