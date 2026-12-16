import { VERSAO_TERMOS } from "../src/conteudo/versao-termos";
import express, { type NextFunction, type Request, type Response } from "express";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import type { Banco } from "./banco";
import type { LeitorCarteira } from "./leitura";
import { mensagem, type Carteiro } from "./email";
import { assinaturaConfere, segredoLembretes } from "./lembretes";
import { rotasDocumentosFamilia, rotasProntuario } from "./prontuario";
import { TEMAS_RAPIDOS, TEM_DOSE } from "../src/lib/respostas";
import { mascarar } from "../src/lib/anonimizar";
import { emergenciaDe, type Assistente } from "./pergunta";
import { docValido, juntarDocs, type Doc } from "../src/lib/sinc";
import { docInicial, docParaVista, type Crianca } from "../src/lib/familia";
import { alertasDaCrianca } from "../src/lib/alertas";
import { hojeIso, idadeTexto } from "../src/lib/idade";
import { dataValida, telefoneBr } from "../src/lib/convite";
import { idValido, linkConsultorio } from "../src/lib/consultorio";
import { gerarPdfConvite } from "./convite-pdf";

// Um login para todos. Toda conta é família; o dono (primeira conta criada)
// ativa quem é pediatra. Pediatra acompanha uma criança quando a família o
// escolhe na lista da rede ou aceita o pedido que ele fez pelo e-mail dela.

export type Opcoes = {
  banco: Banco;
  leitor?: LeitorCarteira;
  assistente?: Assistente;
  limitePerguntas?: number;
  cookieSeguro: boolean;
  pastaPublica?: string;
  carteiro?: Carteiro;
  /** Endereço do app nos links dos e-mails. */
  urlBase?: string;
};

export type Conta = { id: string; email: string; nome: string; dono: boolean; pediatra: boolean; registro: string | null; titulo: string | null; whatsapp: string | null; telefone: string | null; local: string | null; consentimento_versao?: string | null; lembretes?: boolean };
export type Req = Request & { conta?: Conta };

const COOKIE = "tq";
const DIAS_SESSAO = 365;
const MIMES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : typeof v === "string" ? v : null);
const comoJson = <T>(v: unknown): T => (typeof v === "string" ? (JSON.parse(v) as T) : (v as T));
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
/** Como texto(), mas mantém as quebras de linha. */
const textoLongo = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const emailDe = (v: unknown) => texto(v, 120).toLowerCase();
const emailOk = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

class Erro extends Error {
  constructor(public status: number, mensagem: string) {
    super(mensagem);
  }
}

function lerCookie(req: Request): string | null {
  for (const parte of (req.headers.cookie ?? "").split(";")) {
    const i = parte.indexOf("=");
    if (i > 0 && parte.slice(0, i).trim() === COOKIE) return decodeURIComponent(parte.slice(i + 1).trim());
  }
  return null;
}

function validarCrianca(c: Partial<Crianca> | undefined): Crianca {
  const nome = texto(c?.nome, 60);
  if (!nome) throw new Erro(400, "Informe o nome da criança.");
  if (!dataValida(c?.nascimento)) throw new Erro(400, "Data de nascimento inválida.");
  if (c?.sexo !== "menina" && c?.sexo !== "menino") throw new Erro(400, "Informe menina ou menino.");
  const sg = c.semanasGestacao;
  if (sg !== undefined && sg !== null && !(Number.isInteger(sg) && sg >= 22 && sg <= 42)) throw new Erro(400, "Semanas de gestação: um número de 22 a 42.");
  return { nome, nascimento: c.nascimento as string, sexo: c.sexo, ...(typeof sg === "number" ? { semanasGestacao: sg } : {}) };
}

function validarTelefone(v: unknown): string | null {
  const t = texto(v, 30);
  if (t && !telefoneBr(t)) throw new Erro(400, "Telefone com DDD e número.");
  return t || null;
}

/** O que outras pessoas veem de um pediatra. */
export function pediatraPublico(c: Pick<Conta, "id" | "nome" | "registro" | "titulo" | "whatsapp" | "telefone" | "local">) {
  const s: Record<string, string> = { id: c.id, nome: c.nome, registro: c.registro ?? "" };
  if (c.titulo) s.titulo = c.titulo;
  if (c.whatsapp) s.whatsapp = c.whatsapp;
  if (c.telefone) s.telefone = c.telefone;
  if (c.local) s.local = c.local;
  return s;
}

export function criarApp(o: Opcoes) {
  const { banco } = o;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);
  const json = express.json({ limit: "3mb" });

  const rota =
    (f: (req: Req, res: Response) => Promise<unknown>) =>
    (req: Req, res: Response, next: NextFunction) => {
      f(req, res)
        .then((r) => {
          if (!res.headersSent) res.json(r ?? { ok: true });
        })
        .catch(next);
    };

  // ---------- sessão ----------
  async function abrirSessao(res: Response, contaId: string) {
    const t = randomBytes(32).toString("base64url");
    const expira = new Date(Date.now() + DIAS_SESSAO * 86400_000);
    await banco.q(`insert into sessoes (hash, conta_id, expira_em) values ($1,$2,$3)`, [sha(t), contaId, expira.toISOString()]);
    res.cookie(COOKIE, t, { httpOnly: true, secure: o.cookieSeguro, sameSite: "lax", path: "/", expires: expira });
  }

  async function novoToken(contaId: string, tipo: "confirmar" | "senha", horas: number): Promise<string> {
    const t = randomBytes(24).toString("base64url");
    await banco.q(`insert into tokens (hash, conta_id, tipo, expira_em) values ($1,$2,$3,$4)`, [sha(t), contaId, tipo, new Date(Date.now() + horas * 3600_000).toISOString()]);
    return t;
  }

  async function usarToken(t: unknown, tipo: "confirmar" | "senha"): Promise<string> {
    if (typeof t !== "string" || t.length < 20) throw new Erro(400, "Link inválido.");
    const [r] = await banco.q<{ conta_id: string }>(
      `update tokens set usado_em = now() where hash = $1 and tipo = $2 and usado_em is null and expira_em > now() returning conta_id`,
      [sha(t), tipo],
    );
    if (!r) throw new Erro(400, "Este link expirou ou já foi usado. Peça outro.");
    return r.conta_id;
  }

  async function enviarConfirmacao(contaId: string, email: string, nome: string) {
    if (!o.carteiro) return;
    const t = await novoToken(contaId, "confirmar", 72);
    const m = mensagem(`Olá, ${nome.split(" ")[0]}! Confirme seu e-mail`, ["Falta só um passo para usar o Tranquilim com tudo funcionando: confirmar que este e-mail é seu."], { texto: "Confirmar meu e-mail", url: `${o.urlBase ?? ""}/#/confirmar/${t}` });
    await o.carteiro({ para: email, assunto: "Confirme seu e-mail no Tranquilim", ...m }).catch((e) => console.error("e-mail de confirmação falhou", e));
  }

  async function contaDa(req: Request): Promise<Conta | null> {
    const t = lerCookie(req);
    if (!t) return null;
    const [c] = await banco.q<Conta>(
      `select c.id, c.email, c.nome, c.dono, c.pediatra, c.registro, c.titulo, c.whatsapp, c.telefone, c.local, c.email_verificado_em, c.consentimento_versao, c.lembretes
         from sessoes s join contas c on c.id = s.conta_id where s.hash = $1 and s.expira_em > now()`,
      [sha(t)],
    );
    return c ?? null;
  }

  const logado = async (req: Req, _res: Response, next: NextFunction) => {
    try {
      req.conta = (await contaDa(req)) ?? undefined;
      if (!req.conta) throw new Erro(401, "Entre na sua conta.");
      next();
    } catch (e) {
      next(e);
    }
  };
  const soPediatra = (req: Req, _res: Response, next: NextFunction) => next(req.conta?.pediatra ? undefined : new Erro(403, "Função de pediatra não ativada."));
  const soDono = (req: Req, _res: Response, next: NextFunction) => next(req.conta?.dono ? undefined : new Erro(403, "Só o administrador."));

  // ---------- documentos ----------
  async function lerDoc(chave: string): Promise<Doc> {
    const [r] = await banco.q<{ doc: unknown }>(`select doc from documentos where chave = $1`, [chave]);
    return r?.doc ? comoJson<Doc>(r.doc) : {};
  }

  async function juntarDoc(chave: string, entrada: Doc): Promise<Doc> {
    for (let i = 0; i < 6; i++) {
      const [r] = await banco.q<{ doc: unknown; versao: number }>(`select doc, versao from documentos where chave = $1`, [chave]);
      const atual = r ? comoJson<Doc>(r.doc) : {};
      const junto = juntarDocs(atual, entrada);
      if (r && typeof r.doc !== "string" && JSON.stringify(junto) === JSON.stringify(atual)) return junto;
      const linhas = r
        ? await banco.q(`update documentos set doc = $1::text::jsonb, versao = versao + 1, atualizado_em = now() where chave = $2 and versao = $3 returning chave`, [JSON.stringify(junto), chave, r.versao])
        : await banco.q(`insert into documentos (chave, doc) values ($1, $2::text::jsonb) on conflict (chave) do nothing returning chave`, [chave, JSON.stringify(junto)]);
      if (linhas.length) return junto;
    }
    throw new Erro(409, "Muitas mudanças ao mesmo tempo. Tente de novo.");
  }

  const docDoCorpo = (req: Request): Doc => {
    const d = (req.body as { doc?: unknown })?.doc;
    if (!docValido(d)) throw new Erro(400, "Documento inválido.");
    if (JSON.stringify(d).length > 3_000_000) throw new Erro(413, "Documento grande demais.");
    return d;
  };

  /** Respostas rápidas publicadas pelo pediatra que acompanha a criança (o primeiro que tiver). */
  async function respostasDaCrianca(criancaId: string) {
    const linhas = await banco.q<{ pid: string; nome: string; whatsapp: string | null; tema: string; texto: string }>(
      `select p.id as pid, p.nome, p.whatsapp, r.tema, r.texto from acompanhamentos x
         join contas p on p.id = x.pediatra_id and p.pediatra
         join respostas_rapidas r on r.pediatra_id = p.id and r.publicado
        where x.crianca_id = $1 order by x.desde, r.tema`,
      [criancaId],
    );
    if (!linhas.length) return { pediatra: null, respostas: {} as Record<string, string> };
    const pid = linhas[0].pid;
    const doPrimeiro = linhas.filter((l) => l.pid === pid);
    return { pediatra: { nome: linhas[0].nome, whatsapp: linhas[0].whatsapp }, respostas: Object.fromEntries(doPrimeiro.map((l) => [l.tema, l.texto])) };
  }

  // ---------- exclusão (LGPD) ----------
  /** Apaga de vez uma criança e tudo dela. */
  async function apagarCrianca(id: string) {
    await banco.q(`delete from carteiras where crianca_id = $1`, [id]);
    await banco.q(`delete from perguntas where crianca_id = $1`, [id]);
    await banco.q(`delete from acompanhamentos where crianca_id = $1`, [id]);
    await banco.q(`delete from responsaveis where crianca_id = $1`, [id]);
    await banco.q(`delete from documentos where chave = $1`, [`crianca:${id}`]);
    await banco.q(`delete from criancas where id = $1`, [id]);
  }

  async function apagarConta(c: Conta) {
    const minhas = await banco.q<{ id: string }>(`select crianca_id as id from responsaveis where conta_id = $1`, [c.id]);
    await banco.q(`delete from responsaveis where conta_id = $1`, [c.id]);
    for (const k of minhas) {
      const resta = await banco.q(`select 1 from responsaveis where crianca_id = $1`, [k.id]);
      if (!resta.length) await apagarCrianca(k.id);
    }
    // Crianças que continuam com outro responsável ficam com os registros; só some o vínculo com esta conta.
    await banco.q(`delete from perguntas where conta_id = $1`, [c.id]);
    await banco.q(`update carteiras set enviado_por = null where enviado_por = $1`, [c.id]);
    await banco.q(`update criancas set criado_por = null where criado_por = $1`, [c.id]);
    await banco.q(`delete from acompanhamentos where pediatra_id = $1`, [c.id]);
    await banco.q(`delete from pedidos where pediatra_id = $1 or email = $2`, [c.id, c.email]);
    await banco.q(`delete from documentos where chave = $1`, [`financeiro:${c.id}`]);
    await banco.q(`delete from respostas_rapidas where pediatra_id = $1`, [c.id]);
    await banco.q(`delete from sessoes where conta_id = $1`, [c.id]);
    await banco.q(`delete from tokens where conta_id = $1`, [c.id]);
    await banco.q(`delete from contas where id = $1`, [c.id]);
  }

  // ---------- acesso a uma criança ----------
  type Acesso = { id: string; nome: string; nascimento: string; sexo: "menina" | "menino"; como: "familia" | "pediatra" };
  async function acessoACrianca(conta: Conta, criancaId: unknown): Promise<Acesso> {
    if (typeof criancaId !== "string" || !/^[0-9a-f-]{36}$/.test(criancaId)) throw new Erro(404, "Criança não encontrada.");
    const [c] = await banco.q<{ id: string; nome: string; nascimento: string; sexo: "menina" | "menino"; resp: boolean; ped: boolean }>(
      `select k.id, k.nome, k.nascimento::text as nascimento, k.sexo,
              exists(select 1 from responsaveis r where r.crianca_id = k.id and r.conta_id = $2) as resp,
              exists(select 1 from acompanhamentos a where a.crianca_id = k.id and a.pediatra_id = $2) as ped
         from criancas k where k.id = $1 and k.removido_em is null`,
      [criancaId, conta.id],
    );
    if (!c || (!c.resp && !(c.ped && conta.pediatra))) throw new Erro(404, "Criança não encontrada.");
    return { id: c.id, nome: c.nome, nascimento: c.nascimento, sexo: c.sexo, como: c.resp ? "familia" : "pediatra" };
  }

  // ---------- erros do aparelho e sugestões ----------
  const limiteErros = new Map<string, { n: number; desde: number }>();
  app.post("/api/erro", json, rota(async (req) => {
    const ip = String(req.ip ?? "");
    const agora = Date.now();
    const l = limiteErros.get(ip);
    if (!l || agora - l.desde > 10 * 60_000) limiteErros.set(ip, { n: 1, desde: agora });
    else if (++l.n > 30) return { ok: true };
    const b = (req.body ?? {}) as Record<string, unknown>;
    const mensagem = texto(b.mensagem, 500);
    if (!mensagem) return { ok: true };
    const c = await contaDa(req).catch(() => null);
    await banco.q(`insert into erros (conta_id, onde, mensagem, pilha, navegador) values ($1, $2, $3, $4, $5)`, [
      c?.id ?? null, texto(b.onde, 200), mensagem, textoLongo(b.pilha, 3000), texto(req.get("user-agent"), 200),
    ]);
    // Guarda 90 dias.
    if (Math.random() < 0.05) await banco.q(`delete from erros where em < now() - interval '90 days'`);
    return { ok: true };
  }));

  app.post("/api/sugestao", logado, json, rota(async (req) => {
    const t = textoLongo((req.body as { texto?: unknown })?.texto, 4000);
    if (t.length < 3) throw new Erro(400, "Escreva a sugestão.");
    await banco.q(`insert into sugestoes (conta_id, texto) values ($1, $2)`, [req.conta!.id, t]);
    return { ok: true };
  }));

  /** Link "parar de receber" do e-mail de lembrete: funciona sem entrar na conta. */
  app.get("/api/lembretes/parar", rota(async (req, res) => {
    const id = String(req.query.c ?? "");
    const t = String(req.query.t ?? "");
    const ok = /^[0-9a-f-]{36}$/.test(id) && assinaturaConfere(await segredoLembretes(banco), id, t);
    if (ok) await banco.q(`update contas set lembretes = false where id = $1`, [id]);
    res.type("html").send(`<!doctype html><html lang="pt-BR"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tranquilim</title>
<body style="font-family:Arial,sans-serif;background:#FBF7F0;color:#1E2A47;padding:24px;max-width:480px;margin:0 auto">
<h2>${ok ? "Pronto. Você não vai mais receber lembretes de vacina." : "Link inválido."}</h2>
<p>${ok ? "Se mudar de ideia, ligue de novo no app, em Ajustes." : "Desligue os lembretes no app, em Ajustes."}</p>
<p><a href="${o.urlBase ?? "/"}">Abrir o Tranquilim</a></p></body></html>`);
  }));

  // ---------- saúde ----------
  app.get("/api/saude", (_req, res) => {
    res.json({ ok: true });
  });

  // ---------- conta ----------
  const tentativas = new Map<string, { n: number; ate: number }>();
  function limitar(chave: string) {
    const agora = Date.now();
    const t = tentativas.get(chave);
    if (t && t.ate > agora && t.n >= 8) throw new Erro(429, "Muitas tentativas. Espere 15 minutos.");
    tentativas.set(chave, t && t.ate > agora ? { n: t.n + 1, ate: t.ate } : { n: 1, ate: agora + 15 * 60_000 });
  }

  app.post("/api/conta/cadastro", json, rota(async (req, res) => {
    const b = req.body as Record<string, unknown>;
    const email = emailDe(b.email);
    const nome = texto(b.nome, 80);
    const senha = typeof b.senha === "string" ? b.senha : "";
    if (nome.length < 2) throw new Erro(400, "Informe seu nome.");
    if (!emailOk(email)) throw new Erro(400, "E-mail inválido.");
    if (senha.length < 8) throw new Erro(400, "A senha precisa de pelo menos 8 caracteres.");
    if (b.aceite !== VERSAO_TERMOS) throw new Erro(400, "Para criar a conta, leia e aceite a Política de privacidade e os Termos de uso.");
    if ((await banco.q(`select 1 from contas where email = $1`, [email])).length) throw new Erro(409, "Já existe uma conta com este e-mail. Use Entrar.");
    const [{ n }] = await banco.q<{ n: number }>(`select count(*)::int as n from contas`);
    const primeira = Number(n) === 0;
    const id = randomUUID();
    await banco.q(`insert into contas (id, email, senha_hash, nome, dono, pediatra, consentimento_em, consentimento_versao) values ($1,$2,$3,$4,$5,$5,now(),$6)`, [id, email, await bcrypt.hash(senha, 10), nome, primeira, VERSAO_TERMOS]);
    await abrirSessao(res, id);
    void enviarConfirmacao(id, email, nome);
    return { ok: true };
  }));

  app.get("/api/publico", (_req, res) => {
    res.json({ email: !!o.carteiro });
  });

  /** Convite do consultório: quem convida, para a tela de entrada (sem login). Só dados profissionais. */
  app.get("/api/publico/pediatra/:id", rota(async (req) => {
    const id = req.params.id;
    if (!idValido(id)) throw new Erro(404, "Convite não encontrado.");
    const [c] = await banco.q<Conta>(`select id, nome, registro, titulo, local from contas where id = $1 and pediatra`, [id.toLowerCase()]);
    if (!c) throw new Erro(404, "Convite não encontrado.");
    const cidade = (c.local ?? "").split(/[·,]/)[0].trim();
    return { pediatra: { id: c.id, nome: c.nome, registro: c.registro ?? "", ...(c.titulo ? { titulo: c.titulo } : {}), ...(cidade ? { local: cidade } : {}) } };
  }));

  app.post("/api/conta/confirmar", json, rota(async (req) => {
    const id = await usarToken((req.body as { token?: unknown }).token, "confirmar");
    await banco.q(`update contas set email_verificado_em = coalesce(email_verificado_em, now()) where id = $1`, [id]);
    return { ok: true };
  }));

  /** Sempre responde igual, para não revelar quem tem conta. */
  app.post("/api/conta/esqueci", json, rota(async (req) => {
    const email = emailDe((req.body as { email?: unknown }).email);
    limitar(`esqueci|${req.ip}`);
    if (!o.carteiro) throw new Erro(503, "Envio de e-mail ainda não ligado. Peça ao administrador uma senha provisória.");
    const [c] = await banco.q<{ id: string; nome: string }>(`select id, nome from contas where email = $1`, [email]);
    if (c) {
      const t = await novoToken(c.id, "senha", 2);
      const m = mensagem("Criar uma senha nova", [`Olá, ${c.nome.split(" ")[0]}. Alguém (esperamos que você) pediu para trocar a senha do Tranquilim. O link vale por 2 horas.`, "Se não foi você, é só ignorar este e-mail: nada muda."], { texto: "Criar senha nova", url: `${o.urlBase ?? ""}/#/redefinir/${t}` });
      await o.carteiro({ para: email, assunto: "Sua senha nova do Tranquilim", ...m }).catch((e) => console.error("e-mail de senha falhou", e));
    }
    return { ok: true };
  }));

  app.post("/api/conta/redefinir", json, rota(async (req, res) => {
    const b = req.body as { token?: unknown; senha?: unknown };
    if (typeof b.senha !== "string" || b.senha.length < 8) throw new Erro(400, "A senha precisa de pelo menos 8 caracteres.");
    const id = await usarToken(b.token, "senha");
    await banco.q(`update contas set senha_hash = $1, email_verificado_em = coalesce(email_verificado_em, now()) where id = $2`, [await bcrypt.hash(b.senha, 10), id]);
    await banco.q(`delete from sessoes where conta_id = $1`, [id]);
    await abrirSessao(res, id);
    return { ok: true };
  }));

  app.post("/api/conta/entrar", json, rota(async (req, res) => {
    const b = req.body as Record<string, unknown>;
    const email = emailDe(b.email);
    limitar(`${req.ip}|${email}`);
    const [c] = await banco.q<{ id: string; senha_hash: string }>(`select id, senha_hash from contas where email = $1`, [email]);
    if (!c || !(await bcrypt.compare(typeof b.senha === "string" ? b.senha : "", c.senha_hash))) throw new Erro(401, "E-mail ou senha não conferem.");
    tentativas.delete(`${req.ip}|${email}`);
    await abrirSessao(res, c.id);
    return { ok: true };
  }));

  app.post("/api/conta/sair", rota(async (req, res) => {
    const t = lerCookie(req);
    if (t) await banco.q(`delete from sessoes where hash = $1`, [sha(t)]);
    res.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  }));

  const conta = express.Router();
  conta.use(logado, json);

  /** Tudo que o app precisa ao abrir: a conta, as crianças e os pedidos pendentes. */
  conta.get("/", rota(async (req) => {
    const c = req.conta!;
    const criancas = await banco.q<Record<string, unknown>>(
      `select k.id, k.nome, k.nascimento::text as nascimento, k.sexo, k.semanas_gestacao from criancas k
         join responsaveis r on r.crianca_id = k.id where r.conta_id = $1 and k.removido_em is null order by k.nascimento desc`,
      [c.id],
    );
    const peds = criancas.length
      ? await banco.q<Record<string, unknown>>(
          `select a.crianca_id, p.id, p.nome, p.registro, p.titulo, p.whatsapp, p.telefone, p.local from acompanhamentos a join contas p on p.id = a.pediatra_id
            where a.crianca_id = any(string_to_array($1, ',')::uuid[]) and p.pediatra`,
          [criancas.map((k) => k.id).join(",")],
        )
      : [];
    const pedidos = await banco.q<Record<string, unknown>>(
      `select d.id, p.id as pid, p.nome, p.registro, p.titulo, p.whatsapp, p.telefone, p.local, d.criado_em from pedidos d join contas p on p.id = d.pediatra_id
        where d.email = $1 and d.resolvido_em is null and p.pediatra order by d.criado_em`,
      [c.email],
    );
    return {
      emailLigado: !!o.carteiro,
      termos: { versao: VERSAO_TERMOS, aceito: c.consentimento_versao === VERSAO_TERMOS },
      conta: { id: c.id, email: c.email, nome: c.nome, dono: c.dono, pediatra: c.pediatra, emailVerificado: !!(c as Conta & { email_verificado_em?: unknown }).email_verificado_em, registro: c.registro, titulo: c.titulo, whatsapp: c.whatsapp, telefone: c.telefone, local: c.local, lembretes: c.lembretes !== false },
      criancas: criancas.map((k) => ({
        id: k.id,
        crianca: { nome: k.nome, nascimento: k.nascimento, sexo: k.sexo, ...(k.semanas_gestacao ? { semanasGestacao: Number(k.semanas_gestacao) } : {}) },
        pediatras: peds.filter((p) => p.crianca_id === k.id).map((p) => pediatraPublico(p as unknown as Conta)),
      })),
      pedidos: pedidos.map((d) => ({ id: d.id, pediatra: pediatraPublico({ ...(d as unknown as Conta), id: String(d.pid) }), criadoEm: iso(d.criado_em) })),
    };
  }));

  conta.post("/consentimento", rota(async (req) => {
    if ((req.body as { versao?: unknown }).versao !== VERSAO_TERMOS) throw new Erro(400, "Versão dos termos desatualizada. Recarregue o app.");
    await banco.q(`update contas set consentimento_em = now(), consentimento_versao = $1 where id = $2`, [VERSAO_TERMOS, req.conta!.id]);
    return { ok: true };
  }));

  /** LGPD (art. 18): cópia de tudo o que a conta guarda, num arquivo. */
  conta.get("/exportar", rota(async (req) => {
    const c = req.conta!;
    const [dados] = await banco.q<Record<string, unknown>>(
      `select nome, email, criado_em, email_verificado_em, consentimento_em, consentimento_versao, pediatra, registro, titulo, whatsapp, telefone, local from contas where id = $1`,
      [c.id],
    );
    const ks = await banco.q<{ id: string; nome: string; nascimento: string; sexo: string; semanas_gestacao: number | null; criado_em: unknown }>(
      `select k.id, k.nome, k.nascimento::text as nascimento, k.sexo, k.semanas_gestacao, k.criado_em from criancas k join responsaveis r on r.crianca_id = k.id where r.conta_id = $1`,
      [c.id],
    );
    const criancasExp = [];
    for (const k of ks) {
      const resp = await banco.q<{ nome: string; email: string }>(`select c.nome, c.email from responsaveis r join contas c on c.id = r.conta_id where r.crianca_id = $1`, [k.id]);
      const peds = await banco.q<{ nome: string; registro: string | null }>(`select c.nome, c.registro from acompanhamentos a join contas c on c.id = a.pediatra_id where a.crianca_id = $1`, [k.id]);
      const carts = await banco.q<{ mime: string; bytes: Buffer | Uint8Array; leitura: unknown; criado_em: unknown }>(`select mime, bytes, leitura, criado_em from carteiras where crianca_id = $1 order by criado_em`, [k.id]);
      const pergs = await banco.q<Record<string, unknown>>(`select pergunta, tipo, resposta, criado_em from perguntas where crianca_id = $1 order by criado_em`, [k.id]);
      criancasExp.push({
        nome: k.nome, nascimento: k.nascimento, sexo: k.sexo, semanasGestacao: k.semanas_gestacao, cadastradaEm: iso(k.criado_em),
        responsaveis: resp, pediatras: peds,
        registros: await lerDoc(`crianca:${k.id}`),
        carteiras: carts.map((x) => ({ tipo: x.mime, enviadaEm: iso(x.criado_em), leitura: x.leitura ? comoJson(x.leitura) : null, arquivoBase64: Buffer.from(x.bytes).toString("base64") })),
        perguntas: pergs.map((x) => ({ ...x, criado_em: iso(x.criado_em) })),
      });
    }
    const pacientes = c.pediatra
      ? await banco.q<Record<string, unknown>>(`select k.nome, k.nascimento::text as nascimento from acompanhamentos a join criancas k on k.id = a.crianca_id where a.pediatra_id = $1`, [c.id])
      : [];
    const sugestoes = await banco.q<Record<string, unknown>>(`select texto, em from sugestoes where conta_id = $1 order by em`, [c.id]);
    return {
      geradoEm: new Date().toISOString(),
      conta: { ...dados, criado_em: iso(dados.criado_em), email_verificado_em: dados.email_verificado_em ? iso(dados.email_verificado_em) : null, consentimento_em: dados.consentimento_em ? iso(dados.consentimento_em) : null },
      criancas: criancasExp,
      ...(c.pediatra ? { pacientesQueAcompanho: pacientes, financeiro: await lerDoc(`financeiro:${c.id}`), prontuario: await exportarProntuario(c.id) } : {}),
      sugestoes: sugestoes.map((x) => ({ texto: x.texto, em: iso(x.em) })),
    };
  }));

  async function exportarProntuario(pediatraId: string) {
    const ps = await banco.q<Record<string, unknown>>(`select id, nome, nascimento::text as nascimento, sexo, responsavel, telefone, alergias, antecedentes, semanas_gestacao, criado_em from prontuario_pacientes where pediatra_id = $1 order by nome`, [pediatraId]);
    const saida = [];
    for (const p of ps) {
      const regs = await banco.q<Record<string, unknown>>(`select tipo, referente_a, data::text as data, conteudo, criado_em, finalizado_em from prontuario_registros where paciente_id = $1 order by data, criado_em`, [p.id]);
      const docs = await banco.q<Record<string, unknown>>(`select tipo, conteudo, criado_em, enviado_em from prontuario_documentos where paciente_id = $1 order by criado_em`, [p.id]);
      saida.push({
        ...p, criado_em: iso(p.criado_em),
        registros: regs.map((g) => ({ ...g, conteudo: comoJson(g.conteudo), criado_em: iso(g.criado_em), finalizado_em: iso(g.finalizado_em) })),
        documentos: docs.map((d) => ({ ...d, conteudo: comoJson(d.conteudo), criado_em: iso(d.criado_em), enviado_em: iso(d.enviado_em) })),
      });
    }
    return saida;
  }

  /** LGPD (art. 18): excluir a conta. Crianças sem outro responsável são apagadas junto. */
  conta.post("/excluir", rota(async (req, res) => {
    const c = req.conta!;
    const [h] = await banco.q<{ senha_hash: string }>(`select senha_hash from contas where id = $1`, [c.id]);
    if (!(await bcrypt.compare(typeof (req.body as { senha?: unknown }).senha === "string" ? (req.body as { senha: string }).senha : "", h.senha_hash))) throw new Erro(400, "A senha não confere.");
    const [{ np }] = await banco.q<{ np: number }>(`select count(*)::int as np from prontuario_pacientes where pediatra_id = $1`, [c.id]);
    if (Number(np)) throw new Erro(400, "Você tem prontuários guardados, e a lei manda guardar por pelo menos 20 anos (Lei 13.787/2018). Baixe seus dados e fale com a administração do Tranquilim para combinar a guarda antes de excluir a conta.");
    if (c.dono) {
      const [{ n }] = await banco.q<{ n: number }>(`select count(*)::int as n from contas where dono and id <> $1`, [c.id]);
      if (!Number(n)) throw new Erro(400, "Você é o único administrador. Torne outra conta administradora antes de excluir a sua.");
    }
    await apagarConta(c);
    res.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  }));

  conta.put("/lembretes", rota(async (req) => {
    const ligado = (req.body as { ligado?: unknown }).ligado === true;
    await banco.q(`update contas set lembretes = $1 where id = $2`, [ligado, req.conta!.id]);
    return { ok: true, ligado };
  }));

  conta.post("/reenviar-confirmacao", rota(async (req) => {
    if (!o.carteiro) throw new Erro(503, "Envio de e-mail ainda não ligado.");
    await enviarConfirmacao(req.conta!.id, req.conta!.email, req.conta!.nome);
    return { ok: true };
  }));

  conta.put("/perfil", rota(async (req) => {
    const b = req.body as Record<string, unknown>;
    const nome = texto(b.nome, 80);
    if (nome.length < 2) throw new Erro(400, "Informe seu nome.");
    if (req.conta!.pediatra) {
      await banco.q(`update contas set nome=$1, registro=$2, titulo=$3, whatsapp=$4, telefone=$5, local=$6 where id=$7`, [
        nome, texto(b.registro, 40) || null, texto(b.titulo, 40) || null, validarTelefone(b.whatsapp), validarTelefone(b.telefone), texto(b.local, 120) || null, req.conta!.id,
      ]);
    } else await banco.q(`update contas set nome=$1 where id=$2`, [nome, req.conta!.id]);
    return { ok: true };
  }));

  conta.put("/senha", rota(async (req) => {
    const b = req.body as Record<string, unknown>;
    const [c] = await banco.q<{ senha_hash: string }>(`select senha_hash from contas where id = $1`, [req.conta!.id]);
    if (!(await bcrypt.compare(typeof b.atual === "string" ? b.atual : "", c.senha_hash))) throw new Erro(400, "A senha atual não confere.");
    if (typeof b.nova !== "string" || b.nova.length < 8) throw new Erro(400, "A senha nova precisa de pelo menos 8 caracteres.");
    await banco.q(`update contas set senha_hash = $1 where id = $2`, [await bcrypt.hash(b.nova, 10), req.conta!.id]);
    return { ok: true };
  }));

  // Pedido de acompanhamento feito por um pediatra: a família escolhe quais crianças.
  conta.post("/pedidos/:id/aceitar", rota(async (req) => {
    const [d] = await banco.q<{ pediatra_id: string }>(`select pediatra_id from pedidos where id = $1 and email = $2 and resolvido_em is null`, [req.params.id, req.conta!.email]);
    if (!d) throw new Erro(404, "Pedido não encontrado.");
    const ids = Array.isArray((req.body as { criancas?: unknown }).criancas) ? ((req.body as { criancas: unknown[] }).criancas) : [];
    if (!ids.length) throw new Erro(400, "Escolha pelo menos uma criança.");
    for (const id of ids) {
      const a = await acessoACrianca(req.conta!, id);
      if (a.como !== "familia") throw new Erro(404, "Criança não encontrada.");
      await banco.q(`insert into acompanhamentos (crianca_id, pediatra_id) values ($1,$2) on conflict do nothing`, [a.id, d.pediatra_id]);
    }
    await banco.q(`update pedidos set resolvido_em = now() where id = $1`, [req.params.id]);
    return { ok: true };
  }));

  conta.post("/pedidos/:id/recusar", rota(async (req) => {
    await banco.q(`update pedidos set resolvido_em = now() where id = $1 and email = $2`, [req.params.id, req.conta!.email]);
    return { ok: true };
  }));

  app.use("/api/conta", conta);

  // ---------- crianças (família) ----------
  const criancas = express.Router();
  criancas.use(logado, json);

  criancas.post("/", rota(async (req) => {
    const k = validarCrianca((req.body as { crianca?: Partial<Crianca> }).crianca);
    const id = randomUUID();
    await banco.q(`insert into criancas (id, nome, nascimento, sexo, criado_por, semanas_gestacao) values ($1,$2,$3,$4,$5,$6)`, [id, k.nome, k.nascimento, k.sexo, req.conta!.id, k.semanasGestacao ?? null]);
    await banco.q(`insert into responsaveis (crianca_id, conta_id) values ($1,$2)`, [id, req.conta!.id]);
    const doc = (req.body as { doc?: unknown }).doc;
    await juntarDoc(`crianca:${id}`, docValido(doc) ? juntarDocs(doc, docInicial(k)) : docInicial(k));
    return { id };
  }));

  criancas.put("/:id", rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.params.id);
    if (a.como !== "familia") throw new Erro(403, "Só a família edita os dados da criança.");
    const k = validarCrianca((req.body as { crianca?: Partial<Crianca> }).crianca);
    await banco.q(`update criancas set nome=$1, nascimento=$2, sexo=$3, semanas_gestacao=$4 where id=$5`, [k.nome, k.nascimento, k.sexo, k.semanasGestacao ?? null, a.id]);
    await juntarDoc(`crianca:${a.id}`, docInicial(k));
    return { ok: true };
  }));

  /** Tira a criança desta conta (se ninguém mais for responsável, ela some). */
  criancas.delete("/:id", rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.params.id);
    if (a.como !== "familia") throw new Erro(403, "Só a família.");
    await banco.q(`delete from responsaveis where crianca_id = $1 and conta_id = $2`, [a.id, req.conta!.id]);
    const resta = await banco.q(`select 1 from responsaveis where crianca_id = $1`, [a.id]);
    if (!resta.length) await apagarCrianca(a.id);
    return { ok: true };
  }));

  criancas.get("/:id/respostas", rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.params.id);
    return await respostasDaCrianca(a.id);
  }));

  criancas.get("/:id/doc", rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.params.id);
    return { doc: await lerDoc(`crianca:${a.id}`) };
  }));

  criancas.put("/:id/doc", rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.params.id);
    return { doc: await juntarDoc(`crianca:${a.id}`, docDoCorpo(req)) };
  }));

  /** Outro responsável (pai, mãe, avó) que já tem conta passa a ver a criança. */
  criancas.post("/:id/responsaveis", rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.params.id);
    if (a.como !== "familia") throw new Erro(403, "Só a família.");
    const email = emailDe((req.body as { email?: unknown }).email);
    const [c] = await banco.q<{ id: string; nome: string }>(`select id, nome from contas where email = $1`, [email]);
    if (!c) throw new Erro(404, "Não há conta com este e-mail. Peça para a pessoa criar a conta no Tranquilim primeiro.");
    await banco.q(`insert into responsaveis (crianca_id, conta_id) values ($1,$2) on conflict do nothing`, [a.id, c.id]);
    return { nome: c.nome };
  }));

  /** A família escolhe um pediatra da rede. */
  criancas.post("/:id/pediatra", rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.params.id);
    if (a.como !== "familia") throw new Erro(403, "Só a família.");
    const pid = (req.body as { pediatraId?: unknown }).pediatraId;
    const [p] = await banco.q(`select 1 from contas where id = $1 and pediatra`, [typeof pid === "string" ? pid : ""]);
    if (!p) throw new Erro(404, "Pediatra não encontrado.");
    await banco.q(`insert into acompanhamentos (crianca_id, pediatra_id) values ($1,$2) on conflict do nothing`, [a.id, pid]);
    return { ok: true };
  }));

  criancas.delete("/:id/pediatra/:pid", rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.params.id);
    if (a.como === "familia" || req.params.pid === req.conta!.id) await banco.q(`delete from acompanhamentos where crianca_id = $1 and pediatra_id = $2`, [a.id, req.params.pid]);
    else throw new Erro(403, "Sem permissão.");
    return { ok: true };
  }));

  app.use("/api/criancas", criancas);

  /** Pediatras da rede, para a família escolher. */
  app.get("/api/pediatras", logado, rota(async (req) => {
    const termo = `%${texto(req.query.busca, 60).toLowerCase()}%`;
    const linhas = await banco.q<Conta>(`select id, nome, registro, titulo, whatsapp, telefone, local from contas where pediatra and lower(nome) like $1 order by nome limit 30`, [termo]);
    return { pediatras: linhas.map(pediatraPublico) };
  }));

  // ---------- pediatra ----------
  const ped = express.Router();
  ped.use(logado, soPediatra, json);

  ped.get("/pacientes", rota(async (req) => {
    const linhas = await banco.q<Record<string, unknown>>(
      `select k.id, k.nome, k.nascimento::text as nascimento, k.sexo, k.semanas_gestacao, a.desde, d.doc, d.atualizado_em,
              (select string_agg(c.nome, ', ') from responsaveis r join contas c on c.id = r.conta_id where r.crianca_id = k.id) as responsaveis,
              (select c.email from responsaveis r join contas c on c.id = r.conta_id where r.crianca_id = k.id order by r.criado_em limit 1) as email
         from acompanhamentos a join criancas k on k.id = a.crianca_id
         left join documentos d on d.chave = 'crianca:' || k.id::text
        where a.pediatra_id = $1 and k.removido_em is null order by k.nome`,
      [req.conta!.id],
    );
    const hoje = hojeIso();
    const pedidos = await banco.q<Record<string, unknown>>(`select id, email, criado_em from pedidos where pediatra_id = $1 and resolvido_em is null order by criado_em desc`, [req.conta!.id]);
    return {
      pacientes: linhas.map((p) => {
        const crianca = { nome: String(p.nome), nascimento: String(p.nascimento), sexo: p.sexo as "menina" | "menino", ...(p.semanas_gestacao ? { semanasGestacao: Number(p.semanas_gestacao) } : {}) };
        const vista = docParaVista(p.doc ? comoJson<Doc>(p.doc) : {});
        return {
          id: p.id,
          crianca,
          responsaveis: p.responsaveis ?? "",
          email: p.email ?? "",
          desde: iso(p.desde),
          atualizadoEm: iso(p.atualizado_em),
          alertas: alertasDaCrianca({ ...vista, crianca }, hoje),
        };
      }),
      pedidos: pedidos.map((d) => ({ id: d.id, email: d.email, criadoEm: iso(d.criado_em) })),
    };
  }));

  /** O pediatra pede para acompanhar as crianças da família dona deste e-mail. */
  ped.post("/pedidos", rota(async (req) => {
    const email = emailDe((req.body as { email?: unknown }).email);
    if (!emailOk(email)) throw new Erro(400, "E-mail inválido.");
    if (email === req.conta!.email) throw new Erro(400, "Este é o seu e-mail. Suas crianças você vê como família.");
    const ja = await banco.q(`select 1 from pedidos where pediatra_id = $1 and email = $2 and resolvido_em is null`, [req.conta!.id, email]);
    if (!ja.length) await banco.q(`insert into pedidos (id, pediatra_id, email) values ($1,$2,$3)`, [randomUUID(), req.conta!.id, email]);
    const [c] = await banco.q(`select 1 from contas where email = $1`, [email]);
    return { temConta: !!c };
  }));

  ped.delete("/pedidos/:id", rota(async (req) => {
    await banco.q(`delete from pedidos where id = $1 and pediatra_id = $2`, [req.params.id, req.conta!.id]);
    return { ok: true };
  }));

  // Resposta rápida: o pediatra escreve, por tema, o que orienta fazer em casa.
  ped.get("/respostas", rota(async (req) => {
    const linhas = await banco.q<{ tema: string; texto: string; publicado: boolean; atualizado_em: unknown }>(`select tema, texto, publicado, atualizado_em from respostas_rapidas where pediatra_id = $1`, [req.conta!.id]);
    return { respostas: linhas.map((l) => ({ tema: l.tema, texto: l.texto, publicado: l.publicado, atualizadoEm: iso(l.atualizado_em) })) };
  }));
  ped.put("/respostas/:tema", rota(async (req) => {
    const tema = TEMAS_RAPIDOS.find((t) => t.id === req.params.tema);
    if (!tema) throw new Erro(404, "Tema não encontrado.");
    const b = req.body as { texto?: unknown; publicado?: unknown };
    const t = textoLongo(b.texto, 3000);
    if (TEM_DOSE.test(t)) throw new Erro(400, "Sem dose aqui: cada criança tem a dose pelo peso. Escreva, por exemplo, \"na dose da receita\".");
    if (b.publicado === true && t.length < 10) throw new Erro(400, "Escreva a orientação antes de mostrar às famílias.");
    await banco.q(
      `insert into respostas_rapidas (pediatra_id, tema, texto, publicado) values ($1,$2,$3,$4)
       on conflict (pediatra_id, tema) do update set texto = excluded.texto, publicado = excluded.publicado, atualizado_em = now()`,
      [req.conta!.id, tema.id, t, b.publicado === true],
    );
    return { ok: true };
  }));

  /** Cartaz ou cartões com o QR do consultório, para imprimir. */
  ped.get("/convite.pdf", rota(async (req, res) => {
    const modelo = req.query.modelo === "cartoes" ? "cartoes" : "cartaz";
    const c = req.conta!;
    const bytes = await gerarPdfConvite(modelo, { nome: c.nome, titulo: c.titulo ?? null, registro: c.registro ?? null }, linkConsultorio(o.urlBase ?? "https://app.tranquilim.com.br", c.id));
    res.setHeader("content-type", "application/pdf");
    res.setHeader("content-disposition", `inline; filename="tranquilim-${modelo}.pdf"`);
    res.setHeader("cache-control", "private, no-store");
    res.end(Buffer.from(bytes));
  }));

  ped.get("/financeiro", rota(async (req) => ({ doc: await lerDoc(`financeiro:${req.conta!.id}`) })));
  ped.put("/financeiro", rota(async (req) => ({ doc: await juntarDoc(`financeiro:${req.conta!.id}`, docDoCorpo(req)) })));

  app.use("/api/pediatra", ped);

  // ---------- prontuário (só o pediatra) e documentos enviados à família ----------
  const ctxProntuario = { banco, rota, Erro, logado, soPediatra, json, juntarDoc: juntarDoc };
  app.use("/api/prontuario", rotasProntuario(ctxProntuario));
  app.use("/api/criancas", rotasDocumentosFamilia({
    ...ctxProntuario,
    acessoFamilia: async (req, id) => {
      const a = await acessoACrianca((req as Req).conta!, id);
      if (a.como !== "familia") throw new Erro(404, "Criança não encontrada.");
      return a;
    },
  }));

  // ---------- administração (dono) ----------
  const adm = express.Router();
  adm.use(logado, soDono, json);

  adm.get("/contas", rota(async (req) => {
    const termo = `%${texto(req.query.busca, 80).toLowerCase()}%`;
    const linhas = await banco.q<Record<string, unknown>>(
      `select c.id, c.nome, c.email, c.dono, c.pediatra, c.registro, c.criado_em,
              (select count(*)::int from responsaveis r where r.conta_id = c.id) as criancas,
              (select count(*)::int from acompanhamentos a where a.pediatra_id = c.id) as pacientes
         from contas c where lower(c.nome) like $1 or lower(c.email) like $1 order by c.criado_em desc limit 100`,
      [termo],
    );
    return { contas: linhas.map((c) => ({ ...c, criado_em: undefined, criadoEm: iso(c.criado_em) })) };
  }));

  adm.put("/contas/:id", rota(async (req) => {
    const b = req.body as Record<string, unknown>;
    if (req.params.id === req.conta!.id && b.dono === false) throw new Erro(400, "Você não pode tirar o seu próprio acesso de administrador.");
    await banco.q(
      `update contas set pediatra = coalesce($1, pediatra), dono = coalesce($2, dono), registro = coalesce($3, registro), titulo = coalesce($4, titulo) where id = $5`,
      [typeof b.pediatra === "boolean" ? b.pediatra : null, typeof b.dono === "boolean" ? b.dono : null, typeof b.registro === "string" ? texto(b.registro, 40) : null, typeof b.titulo === "string" ? texto(b.titulo, 40) || null : null, req.params.id],
    );
    return { ok: true };
  }));

  /** Sem e-mail ainda, o administrador define uma senha provisória para quem esqueceu. */
  adm.put("/contas/:id/senha", rota(async (req) => {
    const nova = (req.body as { senha?: unknown }).senha;
    if (typeof nova !== "string" || nova.length < 8) throw new Erro(400, "Senha com pelo menos 8 caracteres.");
    await banco.q(`update contas set senha_hash = $1 where id = $2`, [await bcrypt.hash(nova, 10), req.params.id]);
    await banco.q(`delete from sessoes where conta_id = $1`, [req.params.id]);
    return { ok: true };
  }));

  /** Todas as perguntas ao "Pergunte", sem identificação, para estudar o padrão das dúvidas (CSV). */
  adm.get("/perguntas.csv", rota(async (_req, res) => {
    const linhas = await banco.q<{ pergunta: string; tipo: string; resposta: string; fluxo: string; criado_em: unknown; nome: string; nascimento: string; responsaveis: string | null }>(
      `select p.pergunta, p.tipo, p.resposta, p.fluxo, p.criado_em, k.nome, k.nascimento::text as nascimento,
              (select string_agg(c.nome, ' ') from responsaveis r join contas c on c.id = r.conta_id where r.crianca_id = k.id) as responsaveis
         from perguntas p join criancas k on k.id = p.crianca_id order by p.criado_em`,
    );
    const csv = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
    const corpo = [["dia_da_semana", "hora", "idade_meses", "tipo_resposta", "fluxo", "pergunta", "resposta"].join(",")];
    for (const l of linhas) {
      const quando = new Date(iso(l.criado_em)!);
      const sp = new Date(quando.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
      const meses = Math.max(0, Math.floor((quando.getTime() - new Date(`${l.nascimento}T12:00:00`).getTime()) / (30.4375 * 864e5)));
      const nomes = [l.nome, l.responsaveis ?? ""];
      corpo.push([DIAS[sp.getDay()], `${String(sp.getHours()).padStart(2, "0")}:00`, meses, l.tipo, l.fluxo, mascarar(l.pergunta, nomes), mascarar(l.resposta, nomes)].map(csv).join(","));
    }
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("content-disposition", `attachment; filename="perguntas-anonimas.csv"`);
    res.end("\uFEFF" + corpo.join("\n"));
  }));

  /** Números do uso, sugestões e erros recentes. */
  adm.get("/painel", rota(async () => {
    const [n] = await banco.q<Record<string, number>>(`select
        (select count(*)::int from contas) as contas,
        (select count(*)::int from contas where criado_em > now() - interval '7 days') as contas7,
        (select count(distinct conta_id)::int from responsaveis) as familias,
        (select count(*)::int from contas where pediatra) as pediatras,
        (select count(*)::int from criancas where removido_em is null) as criancas,
        (select count(*)::int from acompanhamentos) as acompanhadas,
        (select count(*)::int from perguntas) as perguntas,
        (select count(*)::int from perguntas where criado_em > now() - interval '7 days') as perguntas7,
        (select count(*)::int from erros where em > now() - interval '7 days') as erros7,
        (select count(*)::int from sugestoes) as sugestoes`);
    const porTipo = await banco.q<{ tipo: string; n: number }>(`select tipo, count(*)::int as n from perguntas group by tipo order by n desc`);
    const sugestoes = await banco.q<Record<string, unknown>>(
      `select s.texto, s.em, c.nome, c.email from sugestoes s left join contas c on c.id = s.conta_id order by s.em desc limit 100`,
    );
    const erros = await banco.q<Record<string, unknown>>(
      `select e.mensagem, e.onde, e.pilha, e.navegador, e.em, c.email from erros e left join contas c on c.id = e.conta_id order by e.em desc limit 50`,
    );
    return {
      numeros: n,
      porTipo,
      sugestoes: sugestoes.map((x) => ({ texto: x.texto, nome: x.nome ?? "", email: x.email ?? "", em: iso(x.em) })),
      erros: erros.map((x) => ({ mensagem: x.mensagem, onde: x.onde, pilha: x.pilha, navegador: x.navegador, email: x.email ?? "", em: iso(x.em) })),
    };
  }));

  /** Regras que os médicos impõem à IA, e o que as famílias têm perguntado. */
  adm.get("/ia", rota(async () => {
    const [r] = await banco.q<{ valor: string }>(`select valor from config where chave = 'regras_ia'`);
    const perguntas = await banco.q<Record<string, unknown>>(
      `select p.pergunta, p.tipo, p.resposta, p.criado_em, k.nome as crianca from perguntas p join criancas k on k.id = p.crianca_id order by p.criado_em desc limit 100`,
    );
    return { regras: r?.valor ?? "", perguntas: perguntas.map((x) => ({ pergunta: x.pergunta, tipo: x.tipo, resposta: x.resposta, crianca: x.crianca, criadoEm: iso(x.criado_em) })) };
  }));

  adm.put("/ia", rota(async (req) => {
    const regras = typeof (req.body as { regras?: unknown }).regras === "string" ? ((req.body as { regras: string }).regras).slice(0, 8000) : "";
    await banco.q(`insert into config (chave, valor) values ('regras_ia', $1) on conflict (chave) do update set valor = excluded.valor, atualizado_em = now()`, [regras]);
    return { ok: true };
  }));

  /** Manda um e-mail de teste para o próprio administrador e devolve o erro do provedor, se houver. */
  adm.post("/teste-email", rota(async (req) => {
    if (!o.carteiro) return { ok: false, erro: "RESEND_API_KEY não está configurada no servidor." };
    try {
      const m = mensagem("Teste de e-mail do Tranquilim", ["Se você recebeu isto, o envio de e-mails está funcionando."], { texto: "Abrir o Tranquilim", url: o.urlBase ?? "https://app.tranquilim.com.br" });
      await o.carteiro({ para: req.conta!.email, assunto: "Teste de e-mail do Tranquilim", ...m });
      return { ok: true };
    } catch (e) {
      return { ok: false, erro: e instanceof Error ? e.message : String(e) };
    }
  }));

  app.use("/api/admin", adm);

  // ---------- carteira de vacinação ----------
  async function lerCarteira(id: string, nascimento: string, mime: string, bytes: Buffer) {
    try {
      if (!o.leitor) throw new Error("Leitura automática não configurada.");
      const leitura = await o.leitor({ mime, bytes }, { nascimento });
      await banco.q(`update carteiras set leitura = $1::text::jsonb, erro = null where id = $2`, [JSON.stringify(leitura), id]);
    } catch (e) {
      console.error("leitura da carteira falhou", e);
      await banco.q(`update carteiras set erro = $1 where id = $2`, [e instanceof Error ? e.message.slice(0, 200) : "Falha na leitura.", id]);
    }
  }

  app.post("/api/carteira", logado, express.raw({ type: MIMES, limit: "12mb" }), rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.query.crianca);
    const mime = String(req.headers["content-type"] ?? "").split(";")[0];
    if (!MIMES.includes(mime) || !Buffer.isBuffer(req.body) || req.body.length === 0) throw new Erro(400, "Envie uma foto (JPG, PNG) ou um PDF.");
    const id = randomUUID();
    await banco.q(`insert into carteiras (id, crianca_id, enviado_por, mime, bytes, tamanho) values ($1,$2,$3,$4,$5,$6)`, [id, a.id, req.conta!.id, mime, req.body, req.body.length]);
    void lerCarteira(id, a.nascimento, mime, req.body);
    return { id };
  }));

  app.get("/api/carteira", logado, rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.query.crianca);
    const linhas = await banco.q<Record<string, unknown>>(
      `select k.id, c.nome as quem, c.pediatra and exists(select 1 from acompanhamentos x where x.crianca_id = k.crianca_id and x.pediatra_id = c.id) as medico,
              k.mime, k.tamanho, k.leitura, k.erro, k.criado_em
         from carteiras k join contas c on c.id = k.enviado_por where k.crianca_id = $1 order by k.criado_em desc`,
      [a.id],
    );
    return { carteiras: linhas.map((c) => ({ id: c.id, enviadoPor: c.medico ? "medico" : "familia", quem: c.quem, mime: c.mime, tamanho: c.tamanho, leitura: c.leitura ? comoJson(c.leitura) : null, erro: c.erro ?? null, criadoEm: iso(c.criado_em) })) };
  }));

  app.get("/api/carteira/:id/arquivo", logado, async (req: Req, res, next) => {
    try {
      const a = await acessoACrianca(req.conta!, req.query.crianca);
      const [c] = await banco.q<{ mime: string; bytes: Uint8Array }>(`select mime, bytes from carteiras where id = $1 and crianca_id = $2`, [req.params.id, a.id]);
      if (!c) throw new Erro(404, "Arquivo não encontrado.");
      res.setHeader("Content-Type", c.mime);
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.send(Buffer.from(c.bytes));
    } catch (e) {
      next(e);
    }
  });

  app.delete("/api/carteira/:id", logado, rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.query.crianca);
    await banco.q(`delete from carteiras where id = $1 and crianca_id = $2`, [req.params.id, a.id]);
    return { ok: true };
  }));

  // ---------- Pergunte ao Tranquilim ----------
  app.post("/api/pergunta", logado, json, rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.query.crianca);
    const pergunta = texto((req.body as { pergunta?: unknown })?.pergunta, 500);
    if (pergunta.length < 3) throw new Erro(400, "Escreva a sua dúvida.");
    const [{ n }] = await banco.q<{ n: number }>(`select count(*)::int as n from perguntas where conta_id = $1 and criado_em > now() - interval '1 day'`, [req.conta!.id]);
    if (Number(n) >= (o.limitePerguntas ?? 20)) throw new Erro(429, "Chegou ao limite de perguntas de hoje. Para dúvidas sobre a criança, fale com o pediatra.");
    let r = emergenciaDe(pergunta);
    if (!r) {
      if (!o.assistente) throw new Erro(503, "O assistente não está ligado agora.");
      const [cfg] = await banco.q<{ valor: string }>(`select valor from config where chave = 'regras_ia'`);
      const [ped] = await banco.q<{ nome: string }>(`select p.nome from acompanhamentos x join contas p on p.id = x.pediatra_id where x.crianca_id = $1 and p.pediatra order by x.desde limit 1`, [a.id]);
      const rr = await respostasDaCrianca(a.id);
      const respostasDoPediatra = rr.pediatra
        ? Object.entries(rr.respostas).map(([tema, t]) => `- ${TEMAS_RAPIDOS.find((x) => x.id === tema)?.titulo ?? tema}: ${t}`).join("\n")
        : undefined;
      r = await o.assistente(pergunta, { nome: a.nome.split(" ")[0], idadeTexto: idadeTexto(a.nascimento, hojeIso()), regrasDosMedicos: cfg?.valor, pediatra: ped?.nome, respostasDoPediatra });
    }
    await banco.q(`insert into perguntas (id, crianca_id, conta_id, pergunta, tipo, resposta, fluxo) values ($1,$2,$3,$4,$5,$6,$7)`, [randomUUID(), a.id, req.conta!.id, pergunta, r.tipo, r.resposta, r.fluxo]);
    return r;
  }));

  app.get("/api/perguntas", logado, rota(async (req) => {
    const a = await acessoACrianca(req.conta!, req.query.crianca);
    const linhas = await banco.q<Record<string, unknown>>(`select pergunta, tipo, resposta, fluxo, criado_em from perguntas where crianca_id = $1 order by criado_em desc limit 50`, [a.id]);
    return { perguntas: linhas.map((l) => ({ pergunta: l.pergunta, tipo: l.tipo, resposta: l.resposta, fluxo: l.fluxo, criadoEm: iso(l.criado_em) })) };
  }));

  app.use("/api", (_req, _res, next) => next(new Erro(404, "Rota não encontrada.")));

  // ---------- app (arquivos do Vite) ----------
  if (o.pastaPublica && existsSync(o.pastaPublica)) {
    const pasta = o.pastaPublica;
    app.use(express.static(pasta, { index: false, maxAge: "1h", setHeaders: (res, arq) => {
      if (arq.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      if (arq.endsWith("sw.js") || arq.endsWith(".webmanifest")) res.setHeader("Cache-Control", "no-cache");
    } }));
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(pasta, "index.html"));
    });
  }

  app.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (e instanceof Erro) return res.status(e.status).json({ erro: e.message });
    const status = (e as { type?: string })?.type === "entity.too.large" ? 413 : 500;
    if (status === 500) console.error(e);
    res.status(status).json({ erro: status === 413 ? "Arquivo grande demais (máximo 12 MB)." : "Erro no servidor. Tente de novo." });
  });

  return app;
}
