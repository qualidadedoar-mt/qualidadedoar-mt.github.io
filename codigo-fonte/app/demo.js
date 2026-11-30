// Dados de demonstração para abrir o portal direto do disco (sem login e sem Firestore).
// Mesma interface que a camada do Firestore em app.js.
import { P } from "./portal.js";
import { hojeMT, horaMT, somaDias, montarBoletim, resumoDia } from "./comum.js";

function rng(seed) { let a = 0; for (const ch of seed) a = (a * 31 + ch.charCodeAt(0)) | 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const diurno = h => 1 + .32 * Math.cos((h - 6) / 24 * 2 * Math.PI) + .12 * Math.cos((h - 21) / 12 * 2 * Math.PI);
// estação seca e queimadas: agosto a outubro bem piores
const SAZ = [1, 1, 1, 1.1, 1.3, 1.6, 2, 3.2, 4.2, 2.6, 1.3, 1];

const cacheDia = new Map(), cacheBol = new Map();
function dia(iso) {
  const hoje = hojeMT();
  if (iso > hoje || iso < `${+hoje.slice(0, 4) - 1}-12-01`) return {};
  const chave = iso + (iso === hoje ? horaMT() : "");
  if (cacheDia.has(chave)) return cacheDia.get(chave);
  const mes = +iso.slice(5, 7) - 1, rd = rng("d" + iso), fator = SAZ[mes] * (0.55 + rd() * 0.6), ult = iso === hoje ? horaMT() : 23;
  const out = {};
  for (const s of P.ST) {
    if (s.off && iso === hoje) continue;
    const r = rng(s.id + iso), base = (iso === hoje ? s.h : Math.min(s.h, 14)) * fator, o = {}, passo = iso === hoje ? 10 : 60;
    const add = (cod, v) => { (o[cod] = o[cod] || {}); for (let h = 0; h <= ult; h++) for (let m = 0; m < 60; m += passo) { if (r() < .04) continue; o[cod][`${String(h).padStart(2, "0")}${String(m).padStart(2, "0")}`] = Math.round(v(h) * (0.85 + r() * .3) * 10) / 10; } };
    add("pm25", h => base * diurno(h));
    if (s.t !== "pa") {
      add("pm10", h => base * 1.6 * diurno(h)); add("o3", h => (50 + 30 * fator) * Math.max(.2, Math.sin((h - 7) / 12 * Math.PI)) + 10);
      add("no2", h => 40 + 25 * diurno(h)); add("co", h => (.4 + .25 * fator) * diurno(h)); add("so2", h => 5 + r() * 3);
    }
    out[s.id] = o;
  }
  cacheDia.set(chave, out);
  return out;
}
const meta = () => { const m = {}; for (const s of P.ST) m[s.id] = { nome: s.name, municipio: s.mun, tipo: s.t, operador: s.op }; return m; };
function boletim(iso) {
  if (iso >= hojeMT()) return null;
  if (!cacheBol.has(iso)) { const h = dia(iso); cacheBol.set(iso, Object.keys(h).length ? montarBoletim(iso, h, dia(somaDias(iso, -1)), meta()) : null); }
  return cacheBol.get(iso);
}
function mes(ym) {
  const [y, m] = ym.split("-").map(Number), nd = new Date(Date.UTC(y, m, 0)).getUTCDate(), dias = {};
  for (let d = 1; d <= nd; d++) { const b = boletim(`${ym}-${String(d).padStart(2, "0")}`); if (b) dias[String(d).padStart(2, "0")] = resumoDia(b); }
  return Object.keys(dias).length ? { mes: ym, dias } : null;
}

/* ---------- comentários e perguntas em memória ---------- */
const agora = Date.now(), H = 3600e3;
const EU = { uid: "voce", email: "voce@exemplo.org", papel: "sema", equipe: true };
let COM = [
  { id: "c1", uid: "u1", nome: "Marlene S.", municipio: "São Félix do Araguaia", percepcao: "fumaca", texto: "Fumaça forte vindo da direção da ilha do Bananal desde o fim da tarde. Cheiro de mato queimado dentro de casa.", criado: agora - .4 * H, equipe: false, iqar_ref: 104, confirmacoes: ["u2", "u3", "u4"] },
  { id: "c2", uid: "u2", nome: "Rafael T.", municipio: "Cuiabá", percepcao: "queimada", texto: "Terreno baldio pegando fogo na Av. Fernando Corrêa, perto do Coxipó. Bombeiros já foram chamados.", criado: agora - 1.2 * H, equipe: false, iqar_ref: 31, confirmacoes: ["u5"] },
  { id: "c3", uid: "u9", nome: "Equipe de fiscalização", municipio: "Cuiabá", percepcao: "outro", texto: "Equipe a caminho do Coxipó para verificar a queimada relatada. Evitem a região nas próximas horas.", criado: agora - 1 * H, equipe: true, iqar_ref: 31, confirmacoes: [] },
  { id: "c4", uid: "u6", nome: "Pousada Rio Clarinho", municipio: "Poconé", percepcao: "boa", texto: "Depois da chuva de ontem o céu abriu. Primeira vez em duas semanas que dá para ver o horizonte.", criado: agora - 20 * H, equipe: false, iqar_ref: 22, confirmacoes: ["u1", "u7"] }];
let PERG = [
  { id: "p1", uid: "u7", nome: "Ana P.", municipio: "Cuiabá", assunto: "Máscara de pano protege da fumaça?", texto: "Na época das queimadas a gente usa máscara de pano. Adianta alguma coisa?", status: "respondida", publica: true, criado: agora - 50 * H, atualizado: agora - 30 * H, ultimo: "equipe" },
  { id: "p2", uid: "voce", nome: "Você", municipio: "Várzea Grande", assunto: "O sensor do meu bairro mostra valor diferente da estação. Qual vale?", texto: "O PurpleAir da UFMT Várzea Grande marcou 18 e o portal mostrou outro número para a cidade.", status: "aberta", publica: false, criado: agora - 2 * H, atualizado: agora - 2 * H, ultimo: "cidadao" }];
const MSG = { p1: [{ id: "m1", uid: "u9", nome: "Equipe Sema", texto: "Protege pouco. As partículas finas da fumaça (MP2,5) passam pelo tecido. Em episódios ruins, uma PFF2 bem ajustada filtra a maior parte delas.", criado: agora - 30 * H, equipe: true }], p2: [] };
const ouv = { com: new Set(), perg: new Set(), msg: new Map() };
const avisa = () => { ouv.com.forEach(f => f([...COM].sort((a, b) => b.criado - a.criado))); ouv.perg.forEach(f => f([...PERG].sort((a, b) => b.atualizado - a.atualizado))); ouv.msg.forEach((fs, id) => fs.forEach(f => f([...(MSG[id] || [])]))); };
const tarde = v => new Promise(r => setTimeout(() => r(v), 150));
let seq = 10;

export const demoApi = {
  eu: EU,
  dia: async iso => dia(iso),
  boletim: async iso => boletim(iso),
  mes: async ym => mes(ym),
  revisar: async (d, t) => { const b = boletim(d); if (b) { b.observacao = t; b.revisado_por = EU.email; } return tarde(); },
  ouvirComentarios(cb) { ouv.com.add(cb); setTimeout(avisa, 50); return () => ouv.com.delete(cb); },
  comentar: async d => { COM.unshift({ id: "c" + (++seq), uid: EU.uid, equipe: EU.equipe, criado: Date.now(), confirmacoes: [], ...d }); avisa(); return tarde(); },
  confirmar: async (id, sim) => { const c = COM.find(x => x.id === id); c.confirmacoes = sim ? [...c.confirmacoes, EU.uid] : c.confirmacoes.filter(u => u !== EU.uid); avisa(); return tarde(); },
  apagarComentario: async id => { COM = COM.filter(c => c.id !== id); avisa(); return tarde(); },
  ouvirPerguntas(cb) { ouv.perg.add(cb); setTimeout(avisa, 50); return () => ouv.perg.delete(cb); },
  ouvirMensagens(id, cb) { if (!ouv.msg.has(id)) ouv.msg.set(id, new Set()); ouv.msg.get(id).add(cb); setTimeout(avisa, 30); return () => ouv.msg.get(id).delete(cb); },
  perguntar: async d => { const id = "p" + (++seq); PERG.unshift({ id, uid: EU.uid, status: "aberta", publica: false, criado: Date.now(), atualizado: Date.now(), ultimo: "cidadao", ...d }); MSG[id] = []; avisa(); return tarde(id); },
  responder: async (p, texto, nome) => { (MSG[p.id] = MSG[p.id] || []).push({ id: "m" + (++seq), uid: EU.uid, nome, texto, criado: Date.now(), equipe: EU.equipe }); const q = PERG.find(x => x.id === p.id); Object.assign(q, { atualizado: Date.now(), ultimo: EU.equipe ? "equipe" : "cidadao", status: EU.equipe ? "respondida" : "aberta" }); avisa(); return tarde(); },
  mudarPergunta: async (id, c) => { Object.assign(PERG.find(x => x.id === id), c, { atualizado: Date.now() }); avisa(); return tarde(); }
};
