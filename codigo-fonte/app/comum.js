// Peças comuns do portal: IQAr, níveis, formatação e o cálculo do boletim diário
// (o mesmo de codigo-fonte/coletor/boletim.py, para o dia em andamento e o modo demonstração).
export const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
export const fmt = (v, d = 0) => v == null || isNaN(v) ? "–" : v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
export const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- IQAr (Conama 506/2024, orientação técnica MMA jan/2025) ---------- */
export const LV = [null,
  { n: 1, name: "Boa", c: "var(--n1)", lo: 0, hi: 40 },
  { n: 2, name: "Moderada", c: "var(--n2)", lo: 41, hi: 80 },
  { n: 3, name: "Ruim", c: "var(--n3)", lo: 81, hi: 120 },
  { n: 4, name: "Muito ruim", c: "var(--n4)", lo: 121, hi: 200 },
  { n: 5, name: "Péssima", c: "var(--n5)", lo: 201, hi: 400 }];
export const BP = { // limites superiores de concentração por faixa
  "MP2,5": { per: "24 h", u: "µg/m³", b: [15, 50, 75, 125, 300] },
  "MP10": { per: "24 h", u: "µg/m³", b: [45, 100, 150, 250, 600] },
  "O3": { per: "8 h", u: "µg/m³", b: [100, 130, 160, 200, 800] },
  "NO2": { per: "1 h", u: "µg/m³", b: [200, 240, 320, 1130, 3750] },
  "SO2": { per: "24 h", u: "µg/m³", b: [40, 50, 125, 800, 2620] },
  "CO": { per: "8 h", u: "ppm", b: [9, 11, 13, 15, 50] }};
export const HEALTH = [null,
  "Sem riscos esperados à saúde.",
  "Pessoas de grupos sensíveis (crianças, idosos e pessoas com doenças respiratórias ou cardíacas) podem ter tosse seca e cansaço. A população em geral não é afetada.",
  "Toda a população pode ter tosse seca, cansaço e ardor nos olhos, nariz e garganta. Grupos sensíveis podem ter efeitos mais sérios.",
  "Toda a população pode ter sintomas mais intensos, como falta de ar e respiração ofegante. Grupos sensíveis podem ter efeitos ainda mais graves.",
  "Risco de manifestações sérias de doenças respiratórias e cardiovasculares e aumento de mortes prematuras em grupos sensíveis."];
export function roundEven(x) { const f = Math.floor(x), d = x - f; if (Math.abs(d - .5) < 1e-9) return f % 2 === 0 ? f : f + 1; return Math.round(x); }
export function iqar(pol, c) {
  if (c == null || isNaN(c) || !BP[pol]) return null;
  const b = BP[pol].b; c = pol === "CO" ? Math.round(c * 10) / 10 : roundEven(c);
  for (let i = 0; i < 5; i++) {
    if (c <= b[i]) { const L = LV[i + 1]; const ci = i === 0 ? 0 : b[i - 1]; const ii = i === 0 ? 0 : L.lo; return roundEven(ii + (L.hi - ii) / (b[i] - ci) * (c - ci)); }
  }
  return 400;
}
export const lvOf = i => i == null ? null : i <= 40 ? 1 : i <= 80 ? 2 : i <= 120 ? 3 : i <= 200 ? 4 : 5;
export const pill = (n, txt) => n ? `<span class="pill${n === 2 ? " l2" : ""}" style="background:${LV[n].c}">${txt || ("N" + n + " " + LV[n].name)}</span>` : `<span class="pill" style="background:var(--nd)">${txt || "Sem dado"}</span>`;
// Ar inadequado: faixas Ruim, Muito ruim e Péssima (acima do padrão em vigor, IQAr > 80)
export const INADEQUADO = n => n != null && n >= 3;

/* ---------- Poluentes ---------- */
export const COD = { "MP2,5": "pm25", "MP10": "pm10", "O3": "o3", "NO2": "no2", "SO2": "so2", "CO": "co" };
export const POL = Object.fromEntries(Object.entries(COD).map(([k, v]) => [v, k]));
export const ORDEM = ["pm25", "pm10", "o3", "no2", "so2", "co"];
export const unid = cod => cod === "co" ? "ppm" : "µg/m³";
export const casas = cod => cod === "co" ? 2 : 1;
const TIPO_DIA = { pm25: "media24", pm10: "media24", so2: "media24", o3: "movel8", co: "movel8", no2: "max1h" };
export const TIPO_TXT = { media24: "média de 24 h", movel8: "maior média móvel de 8 h", max1h: "maior média horária" };
export const MOVEL_TXT = { media24: "média móvel de 24 h", movel8: "média móvel de 8 h" };
export const PERC = { boa: "Ar limpo", fumaca: "Fumaça", poeira: "Poeira", odor: "Odor forte", queimada: "Queimada", outro: "Outro" };

/* ---------- Datas (Cuiabá, UTC−4 o ano todo) ---------- */
export const hojeMT = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
export const horaMT = () => new Date(Date.now() - 4 * 3600e3).getUTCHours();
export const somaDias = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const dataLonga = iso => new Date(iso + "T12:00:00Z").toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const dataCurta = iso => new Date(iso + "T12:00:00Z").toLocaleDateString("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
export const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export function quando(ms) {
  if (!ms) return "agora";
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return "agora"; if (min < 60) return `há ${min} min`; if (min < 1440) return `há ${Math.round(min / 60)} h`;
  return new Date(ms).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/* ---------- Boletim diário (espelho de coletor/boletim.py) ---------- */
const MIN_HORAS_REPR = 18, MIN_HORAS_CALC = 12, MIN_HORAS_MOVEL8 = 6;
const rnd = (v, cod) => v == null ? null : Math.round(v * (cod === "co" ? 100 : 10)) / (cod === "co" ? 100 : 10);
// Valores fisicamente impossíveis (defeito de sensor) não entram nas médias
const MAX_VALIDO = { pm25: 1000, pm10: 2000, o3: 2000, no2: 5000, so2: 5000, co: 100 };
export function horarias(pts, cod) {
  const soma = new Array(24).fill(0), n = new Array(24).fill(0), lim = MAX_VALIDO[cod] ?? Infinity;
  for (const [hhmm, v] of Object.entries(pts || {})) {
    if (v == null || !(v >= 0 && v <= lim)) continue; const h = +String(hhmm).padStart(4, "0").slice(0, 2);
    if (h >= 0 && h < 24) { soma[h] += +v; n[h]++; }
  }
  return soma.map((s, h) => n[h] ? s / n[h] : null);
}
export function moveis(ontem, hoje, jan, min) {
  const seq = ontem.concat(hoje), out = [];
  for (let h = 0; h < 24; h++) { const j = seq.slice(24 + h - jan + 1, 24 + h + 1).filter(v => v != null); out.push(j.length >= min ? j.reduce((a, b) => a + b, 0) / j.length : null); }
  return out;
}
export function calcPoluente(cod, pOntem, pHoje) {
  const hh = horarias(pHoje, cod), ho = horarias(pOntem, cod), val = hh.filter(v => v != null);
  if (!val.length) return null;
  const tipo = TIPO_DIA[cod], ult = hh.map(v => v != null).lastIndexOf(true); let mov = null, conc = null;
  // a média móvel só existe até a última hora medida do dia (não projeta horas que ainda não chegaram)
  const corta = l => l.map((v, h) => h > ult ? null : v);
  if (tipo === "media24") { mov = corta(moveis(ho, hh, 24, MIN_HORAS_REPR)); if (val.length >= MIN_HORAS_CALC) conc = val.reduce((a, b) => a + b, 0) / val.length; }
  else if (tipo === "movel8") { mov = corta(moveis(ho, hh, 8, MIN_HORAS_MOVEL8)); const mv = mov.filter(v => v != null); if (mv.length && val.length >= MIN_HORAS_CALC) conc = Math.max(...mv); }
  else if (val.length >= MIN_HORAS_CALC) conc = Math.max(...val);
  const mvv = (mov || []).filter(v => v != null);
  return { tipo, conc: rnd(conc, cod), indice: conc == null ? null : iqar(POL[cod], conc), horas: val.length, representativo: val.length >= MIN_HORAS_REPR,
    max_1h: rnd(Math.max(...val), cod), max_movel: mvv.length ? rnd(Math.max(...mvv), cod) : null,
    horaria: hh.map(v => rnd(v, cod)), movel: mov ? mov.map(v => rnd(v, cod)) : null };
}
export function calcEstacao(dOntem, dHoje) {
  const pols = {};
  for (const cod of Object.keys(dHoje || {})) { if (!TIPO_DIA[cod]) continue; const r = calcPoluente(cod, (dOntem || {})[cod], dHoje[cod]); if (r) pols[cod] = r; }
  let dom = null, iq = null;
  for (const [c, p] of Object.entries(pols)) if (p.indice != null && (iq == null || p.indice > iq)) { iq = p.indice; dom = c; }
  return { iqar: iq, nivel: lvOf(iq), determinante: dom, representativo: !!(dom && pols[dom].representativo), poluentes: pols };
}
export function normalizar(med, hist) {
  const out = {};
  for (const [e, p] of Object.entries(hist || {})) if (p && typeof p === "object") (out[e] = out[e] || {}).pm25 = { ...p };
  for (const [e, pols] of Object.entries(med || {})) {
    if (!pols || typeof pols !== "object") continue;
    for (const [c, p] of Object.entries(pols)) if (p && typeof p === "object") { out[e] = out[e] || {}; out[e][c] = Object.assign(out[e][c] || {}, p); }
  }
  return out;
}
export function montarBoletim(dia, hoje, ontem, meta) {
  const estacoes = [];
  for (const id of Object.keys(hoje).sort()) {
    const m = meta[id] || {}; const r = calcEstacao(ontem[id], hoje[id]);
    if (!Object.keys(r.poluentes).length) continue;
    estacoes.push({ id, nome: m.nome || id, municipio: m.municipio || null, tipo: m.tipo || "pa", operador: m.operador || "", validacao: !!m.validacao, ...r });
  }
  const municipios = {};
  for (const e of estacoes) {
    if (!e.municipio || e.validacao) continue; // estação em validação não entra no índice do município
    const mm = municipios[e.municipio] || (municipios[e.municipio] = { nome: e.municipio, iqar: null, nivel: null, determinante: null, estacao: null, representativo: false, indices: {}, estacoes: [] });
    mm.estacoes.push(e.id);
    for (const [c, p] of Object.entries(e.poluentes)) if (p.indice != null && p.indice > (mm.indices[c] ?? -1)) mm.indices[c] = p.indice;
    if (e.iqar != null && (mm.iqar == null || e.iqar > mm.iqar)) Object.assign(mm, { iqar: e.iqar, nivel: e.nivel, determinante: e.determinante, estacao: e.id, representativo: e.representativo, conc: e.poluentes[e.determinante].conc });
  }
  const validos = Object.values(municipios).filter(m => m.iqar != null);
  const contagem = {}; for (let n = 1; n <= 5; n++) contagem[n] = validos.filter(m => m.nivel === n).length;
  const pior = validos.reduce((a, m) => !a || m.iqar > a.iqar ? m : a, null);
  const d = new Date(dia + "T12:00:00Z"), ini = Date.UTC(d.getUTCFullYear(), 0, 1);
  return { versao: 1, dia, numero: `${Math.floor((d - ini) / 864e5) + 1}/${d.getUTCFullYear()}`,
    estado: { municipios: validos.length, contagem, pior: pior && { nome: pior.nome, iqar: pior.iqar, nivel: pior.nivel, determinante: pior.determinante } },
    municipios, estacoes };
}
export function resumoDia(b) {
  const p = b.estado.pior, mun = {}, est = {};
  for (const [n, m] of Object.entries(b.municipios)) if (m.iqar != null) mun[n] = { i: m.iqar, n: m.nivel, d: m.determinante, r: m.representativo };
  for (const e of b.estacoes) { const o = { i: e.iqar }; for (const [c, q] of Object.entries(e.poluentes)) if (q.conc != null) o[c] = q.conc; est[e.id] = o; }
  return { iqar: p && p.iqar, nivel: p && p.nivel, municipio: p && p.nome, determinante: p && p.determinante, mun, est };
}

/* ---------- Composição do índice: qual poluente puxa o IQAr ---------- */
// indices: {cod: índice}; mostra uma barra por poluente, o determinante em destaque
export function composicaoHTML(indices, { titulo = true } = {}) {
  const ent = Object.entries(indices || {}).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]);
  if (!ent.length) return "";
  const max = Math.max(200, ...ent.map(e => e[1]));
  return `<div class="compo">${titulo ? `<div class="small muted" style="margin-bottom:4px">Índice de cada poluente · o maior define o IQAr</div>` : ""}${ent.map(([c, v], k) => `<div class="compo-l${k === 0 ? " dom" : ""}"><span>${POL[c] || c}</span><div class="bar"><i style="width:${Math.max(2, Math.min(100, v / max * 100))}%;background:${LV[lvOf(v)].c}"></i></div><b class="num">${v}</b>${k === 0 ? `<em>determina</em>` : ""}</div>`).join("")}</div>`;
}
