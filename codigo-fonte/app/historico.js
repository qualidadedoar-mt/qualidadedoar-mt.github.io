// Medições diárias (médias horárias, móveis e de 24 h), boletim diário com calendário
// e contagem de dias com qualidade do ar inadequada por município.
import { P, QAR } from "./portal.js";
import { $, $$, fmt, esc, LV, BP, HEALTH, iqar, lvOf, pill, POL, ORDEM, unid, casas, TIPO_TXT, MOVEL_TXT, INADEQUADO,
  hojeMT, horaMT, somaDias, dataLonga, dataCurta, MESES, calcEstacao, montarBoletim, composicaoHTML } from "./comum.js";

const api = () => QAR.api;
const meta = () => { const m = {}; for (const s of P.ST) m[s.id] = { nome: s.name, municipio: s.mun, tipo: s.t, operador: s.op, validacao: !!s.validacao }; return m; };
const nomeEst = (id, b) => (P.ST.find(s => s.id === id) || {}).name || (b && (b.estacoes || []).find(e => e.id === id) || {}).nome || id;
const erroHTML = e => `<p class="muted">Não foi possível carregar (${esc(e.code || e.message || e)}).</p>`;

/* =================================================================== Medições */
const MD = { mun: null, est: null, dia: null, cod: "pm25", dados: null };

function opcoesMunicipio() {
  const muns = [...new Set(P.ST.map(s => s.mun))].sort((a, b) => a.localeCompare(b, "pt"));
  if (!MD.mun || !muns.includes(MD.mun)) MD.mun = muns.includes(P.CUR) ? P.CUR : muns[0];
  $("#md-mun").innerHTML = muns.map(m => `<option${m === MD.mun ? " selected" : ""}>${esc(m)}</option>`).join("");
}
function opcoesEstacao() {
  const st = P.ST.filter(s => s.mun === MD.mun);
  if (!st.find(s => s.id === MD.est)) {
    const pior = st.map(s => ({ s, o: P.D.stations[s.id] })).sort((a, b) => (b.o.iqar ?? -1) - (a.o.iqar ?? -1))[0];
    MD.est = pior ? pior.s.id : null;
  }
  $("#md-est").innerHTML = st.map(s => `<option value="${esc(s.id)}"${s.id === MD.est ? " selected" : ""}>${esc(s.name)}${(t => s.name.includes(t) ? "" : " · " + t)(s.t === "pa" ? "PurpleAir" : s.t === "aqms" ? "AQMS06" : "Thermo GM-5000")}${s.validacao ? " (em validação)" : ""}</option>`).join("");
}

async function carregarMedicoes() {
  if (!api() || !P.ST.length) return;
  MD.dia = MD.dia || hojeMT();
  $("#md-dia").value = MD.dia; $("#md-dia").max = hojeMT();
  $("#md-prox").disabled = MD.dia >= hojeMT();
  opcoesMunicipio(); opcoesEstacao();
  const alvo = $("#md-corpo");
  alvo.setAttribute("aria-busy", "true");
  try {
    const [hoje, ontem] = await Promise.all([api().dia(MD.dia), api().dia(somaDias(MD.dia, -1))]);
    MD.dados = calcEstacao((ontem || {})[MD.est], (hoje || {})[MD.est] || {});
    renderMedicoes();
    renderMesEstacao();
  } catch (e) { $("#md-resumo").innerHTML = erroHTML(e); }
  alvo.removeAttribute("aria-busy");
}

function renderMedicoes() {
  const r = MD.dados, s = P.ST.find(x => x.id === MD.est), parcial = MD.dia === hojeMT();
  const cods = ORDEM.filter(c => r.poluentes[c]);
  if (!cods.includes(MD.cod)) MD.cod = r.determinante || cods[0] || "pm25";
  const p = r.poluentes[MD.cod];
  const indices = {}; for (const c of cods) indices[c] = r.poluentes[c].indice;
  const quando = parcial ? `hoje até as ${String(horaMT()).padStart(2, "0")}h (dia em andamento)` : dataLonga(MD.dia);
  $("#md-titulo").textContent = `${s ? s.name : MD.est} · ${MD.mun}`;
  $("#md-sub").textContent = quando;
  // resumo do dia
  $("#md-resumo").innerHTML = !cods.length ? `<p class="muted">Sem medições deste equipamento em ${dataCurta(MD.dia)}.</p>` : `
    <span class="eyebrow">IQAr do dia${parcial ? " (parcial)" : ""}</span>
    <div style="display:flex;gap:12px;align-items:center;margin:6px 0 10px;flex-wrap:wrap">
      <b class="big num">${r.iqar ?? "–"}</b>${pill(r.nivel)}
    </div>
    <p class="small">${r.determinante ? `Determinado pelo <b>${POL[r.determinante]}</b>: ${TIPO_TXT[r.poluentes[r.determinante].tipo]} de <b>${fmt(r.poluentes[r.determinante].conc, casas(r.determinante))} ${unid(r.determinante)}</b>.` : `Ainda sem horas suficientes para o índice do dia (mínimo de 12 horas com dado).`}</p>
    ${composicaoHTML(indices)}
    ${s && s.validacao ? `<p class="small" style="margin-top:8px;padding:8px 10px;background:var(--warn-bg);border-radius:8px"><b>Equipamento em validação:</b> este índice é só para comparação e não entra no IQAr do município nem nos boletins.</p>` : ""}
    ${r.determinante && !r.representativo ? `<p class="small muted" style="margin-top:8px">Menos de 18 horas com dado: a média do dia ainda não é representativa.</p>` : ""}`;
  // escolha do poluente
  $("#md-pol").innerHTML = cods.map(c => `<button type="button" data-cod="${c}" aria-pressed="${c === MD.cod}">${POL[c]}</button>`).join("");
  $$("#md-pol button").forEach(b => b.onclick = () => { MD.cod = b.dataset.cod; renderMedicoes(); renderMesEstacao(); });
  if (!p) { $("#md-graf").innerHTML = ""; $("#md-fatos").innerHTML = ""; $("#md-tab").innerHTML = ""; return; }
  const per = BP[POL[MD.cod]].per;
  $("#md-fatos").innerHTML = `
    <div><b>${fmt(p.conc, casas(MD.cod))}</b><span>${TIPO_TXT[p.tipo]} (${unid(MD.cod)})</span></div>
    ${p.tipo === "media24" ? `<div><b>${fmt(p.max_movel, casas(MD.cod))}</b><span>maior ${MOVEL_TXT[p.tipo]}</span></div>` : ""}
    <div><b>${fmt(p.max_1h, casas(MD.cod))}</b><span>maior média horária</span></div>
    <div><b>${p.horas}/24</b><span>horas com dado</span></div>
    <div><b>${p.indice ?? "–"}</b><span>índice do ${POL[MD.cod]} (${per})</span></div>`;
  $("#md-graf").innerHTML = graficoDia(p, MD.cod) + `<div class="legend" style="margin-top:6px"><span><i class="dot" style="background:var(--muted)"></i>Média horária (cor da faixa do IQAr)</span>${p.movel ? `<span><i class="ln"></i>${MOVEL_TXT[p.tipo]}</span>` : ""}${p.conc != null ? `<span><i class="ln tr"></i>${TIPO_TXT[p.tipo]} do dia</span>` : ""}</div>`;
  $("#md-tab").innerHTML = `<thead><tr><th>Hora</th><th class="r">Média horária</th>${p.movel ? `<th class="r">${MOVEL_TXT[p.tipo]}</th>` : ""}<th class="r">Índice</th></tr></thead><tbody>${p.horaria.map((v, h) => {
    const ref = p.movel ? p.movel[h] : v; const i = ref == null ? null : iqar(POL[MD.cod], ref);
    return `<tr><td class="num">${String(h).padStart(2, "0")}h</td><td class="r num">${fmt(v, casas(MD.cod))}</td>${p.movel ? `<td class="r num">${fmt(p.movel[h], casas(MD.cod))}</td>` : ""}<td class="r">${i == null ? "–" : `<i class="dot" style="background:${LV[lvOf(i)].c}"></i> <span class="num">${i}</span>`}</td></tr>`;
  }).join("")}</tbody>`;
}

function graficoDia(p, cod) {
  const w = 620, h = 230, pl = 40, pr = 10, pt = 10, pb = 26, pol = POL[cod];
  const vals = [...p.horaria, ...(p.movel || []), p.conc].filter(v => v != null);
  const mx = (vals.length ? Math.max(...vals) : 10) * 1.15, b = BP[pol].b;
  const ymax = mx <= b[0] * 1.3 ? b[0] * 1.3 : mx <= b[1] ? b[1] : Math.ceil(mx / 50) * 50;
  const bw = (w - pl - pr) / 24, X = i => pl + bw * i, Y = v => pt + (h - pt - pb) * (1 - Math.min(v, ymax) / ymax);
  let s = `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${pol}: médias horárias e média móvel">`;
  let lo = 0; b.forEach((t, i) => { const top = Math.min(t, ymax); if (lo < ymax) s += `<rect x="${pl}" y="${Y(top)}" width="${w - pl - pr}" height="${Y(lo) - Y(top)}" fill="${LV[i + 1].c}" fill-opacity=".08"/>`; lo = t; });
  const ticks = [0, ymax / 4, ymax / 2, ymax * 3 / 4, ymax];
  s += `<g class="grid">${ticks.map(t => `<line x1="${pl}" x2="${w - pr}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${pl - 6}" y="${Y(t) + 4}" text-anchor="end">${fmt(t, cod === "co" ? 1 : 0)}</text>`).join("")}</g>`;
  p.horaria.forEach((v, i) => { if (v == null) return; const n = lvOf(iqar(pol, v)); s += `<rect x="${(X(i) + 2).toFixed(1)}" y="${Y(v).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${(Y(0) - Y(v)).toFixed(1)}" rx="2" fill="${LV[n].c}" fill-opacity=".85"><title>${String(i).padStart(2, "0")}h: ${fmt(v, casas(cod))} ${unid(cod)}</title></rect>`; });
  if (p.movel) {
    let d = "", up = false;
    p.movel.forEach((v, i) => { if (v == null) { up = false; return; } d += `${up ? "L" : "M"}${(X(i) + bw / 2).toFixed(1)},${Y(v).toFixed(1)}`; up = true; });
    if (d) s += `<path d="${d}" fill="none" stroke="var(--ink)" stroke-width="2.2"/>`;
  }
  if (p.conc != null) s += `<line x1="${pl}" x2="${w - pr}" y1="${Y(p.conc)}" y2="${Y(p.conc)}" stroke="var(--accent)" stroke-width="1.6" stroke-dasharray="6 4"/>`;
  for (let i = 0; i < 24; i += 3) s += `<text x="${X(i) + bw / 2}" y="${h - 8}" text-anchor="middle">${String(i).padStart(2, "0")}h</text>`;
  s += `<text x="${pl + 4}" y="${pt + 12}">${unid(cod)}</text></svg>`;
  return s;
}

async function renderMesEstacao() {
  const ym = MD.dia.slice(0, 7), [y, m] = ym.split("-").map(Number), cod = MD.cod, pol = POL[cod];
  const el = $("#md-mes"); $("#md-mes-t").textContent = `Valores diários de ${pol} em ${MESES[m - 1]} de ${y}`;
  let mes;
  try { mes = await api().mes(ym); } catch (e) { el.innerHTML = erroHTML(e); return; }
  const nd = new Date(Date.UTC(y, m, 0)).getUTCDate(), vals = [];
  for (let d = 1; d <= nd; d++) {
    const dd = String(d).padStart(2, "0"); const e = (((mes || {}).dias || {})[dd] || {}).est || {};
    let v = (e[MD.est] || {})[cod];
    if (v == null && `${ym}-${dd}` === MD.dia && MD.dados.poluentes[cod]) v = MD.dados.poluentes[cod].conc;
    vals.push(v ?? null);
  }
  const ok = vals.filter(v => v != null);
  if (!ok.length) { el.innerHTML = `<p class="muted small">Ainda não há boletins fechados neste mês para este equipamento. Os valores diários aparecem a partir do primeiro dia completo.</p>`; return; }
  const w = 460, h = 180, pl = 34, pr = 6, pt = 8, pb = 22, b0 = BP[pol].b[0];
  const ymax = Math.max(b0 * 1.3, Math.max(...ok) * 1.15), bw = (w - pl - pr) / nd, X = i => pl + bw * i, Y = v => pt + (h - pt - pb) * (1 - v / ymax);
  let s = `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Valores diários de ${pol} no mês">`;
  s += `<g class="grid">${[0, ymax / 2, ymax].map(t => `<line x1="${pl}" x2="${w - pr}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${pl - 5}" y="${Y(t) + 4}" text-anchor="end">${fmt(t)}</text>`).join("")}</g>`;
  vals.forEach((v, i) => { if (v == null) return; const n = lvOf(iqar(pol, v)); s += `<rect x="${(X(i) + 1).toFixed(1)}" y="${Y(v).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${(Y(0) - Y(v)).toFixed(1)}" rx="1.5" fill="${LV[n].c}"><title>${i + 1}/${m}: ${fmt(v, casas(cod))} ${unid(cod)}</title></rect>`; });
  s += `<line x1="${pl}" x2="${w - pr}" y1="${Y(b0)}" y2="${Y(b0)}" stroke="var(--ink)" stroke-opacity=".5" stroke-dasharray="4 4"/><text x="${w - pr}" y="${Y(b0) - 4}" text-anchor="end" class="rot">limite da faixa Boa (${fmt(b0)})</text>`;
  for (const d of [1, 10, 20, nd]) s += `<text x="${X(d - 1) + bw / 2}" y="${h - 6}" text-anchor="middle">${d}</text>`;
  s += `</svg>`;
  const inad = vals.filter(v => v != null && INADEQUADO(lvOf(iqar(pol, v)))).length;
  el.innerHTML = s + `<p class="small muted" style="margin-top:6px">${ok.length} dia(s) com valor diário${inad ? `, <b style="color:var(--ink)">${inad} acima da faixa Moderada</b>` : ", nenhum acima da faixa Moderada"}. Cada barra é o ${TIPO_TXT[MD.dados.poluentes[cod]?.tipo || "media24"]} do dia.</p>`;
}

function csvDia() {
  const p = MD.dados.poluentes[MD.cod]; if (!p) return "";
  return `hora;${MD.cod}_media_horaria;${MD.cod}_media_movel;indice\n` + p.horaria.map((v, h) => { const ref = p.movel ? p.movel[h] : v; return `${String(h).padStart(2, "0")}:00;${v ?? ""};${p.movel ? p.movel[h] ?? "" : ""};${ref == null ? "" : iqar(POL[MD.cod], ref)}`; }).join("\n");
}
function baixar(nome, txt) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + txt], { type: "text/csv;charset=utf-8" }));
  a.download = nome; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* =================================================================== Boletins */
const BL = { dia: null, b: null, parcial: false, ym: null, por: "estado", per: "ano" };

async function abrirBoletim(dia) {
  BL.dia = dia; $("#bl-dia").value = dia; $("#bl-dia").max = hojeMT(); $("#bl-prox").disabled = dia >= hojeMT();
  $("#bulletin").innerHTML = `<p class="muted">Carregando o boletim de ${dataCurta(dia)}…</p>`;
  try {
    if (dia === hojeMT()) {
      const [h, o] = await Promise.all([api().dia(dia), api().dia(somaDias(dia, -1))]);
      BL.b = montarBoletim(dia, h || {}, o || {}, meta()); BL.parcial = true;
    } else {
      BL.b = await api().boletim(dia); BL.parcial = false;
      if (!BL.b) { // dia sem boletim fechado: calcula na hora a partir das medições, se houver
        const [h, o] = await Promise.all([api().dia(dia), api().dia(somaDias(dia, -1))]);
        if (h && Object.keys(h).length) { BL.b = montarBoletim(dia, h, o || {}, meta()); BL.b.provisorio = true; }
      }
    }
  } catch (e) { $("#bulletin").innerHTML = erroHTML(e); return; }
  renderBoletim();
  if (BL.ym !== dia.slice(0, 7)) { BL.ym = dia.slice(0, 7); }
  renderCalendario();
}

function linhasBoletim(b) { return Object.values(b.municipios || {}).filter(m => m.iqar != null).sort((a, c) => c.iqar - a.iqar || a.nome.localeCompare(c.nome, "pt")); }

function textoResumo(b) {
  const rows = linhasBoletim(b), c = b.estado.contagem || {}, p = b.estado.pior;
  if (!rows.length) return "Nenhum município teve horas suficientes de medição para calcular o índice do dia (mínimo de 12 horas).";
  const inad = rows.filter(r => INADEQUADO(r.nivel));
  return `${rows.length} município(s) com índice do dia: ${c[1] || 0} na faixa Boa e ${c[2] || 0} Moderada. ` +
    (inad.length ? `${inad.length} com qualidade do ar inadequada (Ruim ou pior): ${inad.map(r => `${r.nome} (${r.iqar})`).join(", ")}. ` : "Nenhum com qualidade do ar inadequada. ") +
    `O maior índice foi em ${p.nome}, IQAr ${p.iqar} (${LV[p.nivel].name}), determinado pelo ${POL[p.determinante]}.`;
}

function renderBoletim() {
  const b = BL.b, el = $("#bulletin");
  if (!b) { el.innerHTML = `<div class="bul-head"><div><span class="eyebrow">Boletim diário</span><h2 style="margin-top:4px">${dataLonga(BL.dia)}</h2></div></div><p class="muted">Não há medições para este dia. O arquivo começa no primeiro dia com dados do coletor.</p>`; renderFormatos(); return; }
  const rows = linhasBoletim(b), p = b.estado.pior;
  const cab = BL.parcial ? `Boletim parcial · até as ${String(horaMT()).padStart(2, "0")}h` : b.provisorio ? "Cálculo provisório (boletim ainda não fechado)" : `Boletim nº ${b.numero}`;
  const regs = {}; rows.forEach(r => { const g = P.REGION[r.nome] || "Outras regiões"; if (!regs[g] || r.iqar > regs[g].iqar) regs[g] = { ...r, reg: g }; });
  const eq = api().eu && api().eu.equipe && !BL.parcial && !b.provisorio;
  el.innerHTML = `<div class="bul-head"><div><span class="eyebrow">${cab} · Sema-MT e UFMT/PPGFA</span><h2 style="margin-top:4px">Qualidade do ar em Mato Grosso</h2><p class="muted" style="text-transform:none">${dataLonga(b.dia)} · índice do dia, de 00h às 24h (horário de Cuiabá)</p></div>${p ? pill(p.nivel, "Pior: " + LV[p.nivel].name) : ""}</div>
  <h3>Resumo</h3><p style="margin-top:4px;max-width:72ch">${textoResumo(b)}</p>
  ${Object.keys(regs).length ? `<div class="regions">${Object.values(regs).sort((a, c) => c.iqar - a.iqar).map(r => `<div style="--lvl:${LV[r.nivel].c}"><span class="small muted">${esc(r.reg)}</span><b>${LV[r.nivel].name}</b><span class="small num">IQAr ${r.iqar} · ${esc(r.nome)}</span></div>`).join("")}</div>` : ""}
  ${rows.length ? `<h3>Municípios com medição</h3>
  <div class="tblwrap"><table style="margin-top:6px"><thead><tr><th>Município</th><th class="r">IQAr</th><th>Classe</th><th>Determinado por</th><th class="r">Concentração</th><th>Outros índices</th><th class="r">Horas</th></tr></thead><tbody>${rows.map(r => {
    const e = (b.estacoes || []).find(x => x.id === r.estacao) || { poluentes: {} }; const pd = e.poluentes[r.determinante] || {};
    const outros = Object.entries(r.indices || {}).filter(([c]) => c !== r.determinante).sort((a, c) => c[1] - a[1]).map(([c, v]) => `<span class="mini" style="--lvl:${LV[lvOf(v)].c}">${POL[c]} ${v}</span>`).join(" ");
    return `<tr><td><b>${esc(r.nome)}</b><div class="small muted">${esc(nomeEst(r.estacao, b))}</div></td><td class="r num"><b>${r.iqar}</b></td><td>${pill(r.nivel, LV[r.nivel].name)}</td><td>${POL[r.determinante]}<div class="small muted">${TIPO_TXT[pd.tipo] || ""}</div></td><td class="r num">${fmt(pd.conc, casas(r.determinante))} <span class="small muted">${unid(r.determinante)}</span></td><td>${outros || '<span class="small muted">–</span>'}</td><td class="r num">${pd.horas ?? "–"}${r.representativo ? "" : "*"}</td></tr>`;
  }).join("")}</tbody></table></div>
  <p class="small muted" style="margin-top:6px">* Menos de 18 horas com dado (75% do dia): índice indicativo. Em cada município vale o equipamento com o maior índice.</p>` : ""}
  ${b.observacao || eq ? `<div class="obs"><h3>Observação da equipe técnica</h3>${b.observacao ? `<p style="margin-top:4px;white-space:pre-line">${esc(b.observacao)}</p><p class="small muted" style="margin-top:4px">Revisado por ${esc(b.revisado_por || "equipe Sema")}</p>` : ""}
    ${eq ? `<form id="bl-obs" class="no-print" style="margin-top:8px"><div class="field"><label for="bl-obs-t">${b.observacao ? "Editar" : "Escrever"} a observação deste boletim (equipe Sema)</label><textarea id="bl-obs-t" rows="3" maxlength="2000" placeholder="Ex.: fumaça de queimadas no Araguaia; dados de Poconé com falha entre 2h e 9h">${esc(b.observacao || "")}</textarea></div><button class="btn" type="submit">Salvar observação</button></form>` : ""}</div>` : ""}
  ${rows.length ? `<h3 style="margin-top:14px">Recomendações</h3>
  <ul style="margin:6px 0 0;padding-left:18px">${[...new Set(rows.map(r => r.nivel))].sort((a, c) => c - a).map(l => `<li><b>${LV[l].name}:</b> ${P.ADV[l].geral} Grupos sensíveis: ${P.ADV[l].sens.charAt(0).toLowerCase() + P.ADV[l].sens.slice(1)}</li>`).join("")}</ul>` : ""}
  <p class="small muted" style="margin-top:14px">Método: IQAr da Resolução Conama nº 506/2024 (orientação técnica do MMA, jan/2025), calculado com a média de 24 h para MP2,5, MP10 e SO2, a maior média móvel de 8 h para O3 e CO e a maior média horária para NO2. O índice do dia é o do poluente com maior índice. Qualidade inadequada: faixas Ruim, Muito ruim e Péssima (IQAr acima de 80). Sensores PurpleAir corrigidos pela equação da US EPA e por ajuste local. Dados sujeitos a validação.</p>`;
  const f = $("#bl-obs");
  if (f) f.onsubmit = async ev => {
    ev.preventDefault(); const t = $("#bl-obs-t").value.trim(); const bt = f.querySelector("button"); bt.disabled = true;
    try { await api().revisar(b.dia, t); b.observacao = t; b.revisado_por = api().eu.email; P.toast("Observação salva"); renderBoletim(); }
    catch (e) { P.toast("Não foi possível salvar: " + (e.code || e.message)); bt.disabled = false; }
  };
  renderFormatos();
}

function textoFormato(kind) {
  const b = BL.b; if (!b) return "";
  const rows = linhasBoletim(b), d = dataCurta(b.dia);
  if (kind === "csv") return "municipio;iqar;classe;determinante;concentracao;unidade;horas\n" + rows.map(r => { const e = (b.estacoes || []).find(x => x.id === r.estacao) || { poluentes: {} }; const pd = e.poluentes[r.determinante] || {}; return `${r.nome};${r.iqar};${LV[r.nivel].name};${POL[r.determinante]};${pd.conc ?? ""};${unid(r.determinante)};${pd.horas ?? ""}`; }).join("\n");
  if (!rows.length) return `Qualidade do ar em MT, ${d}: sem dados suficientes para o boletim.`;
  const top = rows.slice(0, 6).map(r => `${r.nome}: ${r.iqar} (${LV[r.nivel].name}, ${POL[r.determinante]})`).join("\n");
  const p = b.estado.pior, inad = rows.filter(r => INADEQUADO(r.nivel));
  if (kind === "wa") return `*Qualidade do ar em MT · ${d}*${BL.parcial ? " (parcial)" : ""}\n\n${top}\n\n${inad.length ? `${inad.length} município(s) com ar inadequado.` : "Nenhum município com ar inadequado."}\n${P.ADV[p.nivel].geral}`;
  if (kind === "radio") return `Boletim da qualidade do ar em Mato Grosso, ${d}. O maior índice foi em ${p.nome}: ${p.iqar}, qualidade ${LV[p.nivel].name.toLowerCase()}, por causa do ${POL[p.determinante].replace("MP2,5", "material particulado fino").replace("MP10", "material particulado")}. ${inad.length ? `${inad.length} município${inad.length > 1 ? "s tiveram" : " teve"} qualidade do ar inadequada.` : "Nenhum município teve qualidade do ar inadequada."} A recomendação é: ${P.ADV[p.nivel].geral}`;
  return `A Secretaria de Estado de Meio Ambiente (Sema-MT) e a UFMT divulgam o boletim de qualidade do ar de ${d}. ${textoResumo(b)}${b.observacao ? " " + b.observacao : ""}`;
}
function renderFormatos() {
  const b = BL.b; const c = b && ((b.municipios || {})["Cuiabá"] && b.municipios["Cuiabá"].iqar != null ? b.municipios["Cuiabá"] : b.estado.pior && b.municipios[b.estado.pior.nome]);
  $("#social").innerHTML = c ? `<div class="social${c.nivel === 2 ? " l2" : ""}" style="--lvl:${LV[c.nivel].c}"><div><div style="font-weight:700">QAR · Mato Grosso</div><div style="opacity:.85;font-size:.85rem">${dataCurta(b.dia)}${BL.parcial ? " · parcial" : ""}</div></div><div><div style="opacity:.9">${esc(c.nome)}</div><b>${c.iqar}</b><div style="font-weight:700;font-size:1.2rem">Qualidade ${LV[c.nivel].name.toLowerCase()}</div><div style="opacity:.9;font-size:.85rem">por ${POL[c.determinante]}</div></div><div style="font-size:.82rem;opacity:.92">${P.ADV[c.nivel].geral}</div></div>` : `<p class="muted small">Sem dados neste dia.</p>`;
}

/* ---------- Calendário ---------- */
async function renderCalendario() {
  const ym = BL.ym || hojeMT().slice(0, 7), [y, m] = ym.split("-").map(Number);
  $("#cal-t").textContent = `${MESES[m - 1]} de ${y}`;
  $("#cal-prox").disabled = ym >= hojeMT().slice(0, 7);
  const sel = $("#cal-por"), muns = [...new Set(P.ST.map(s => s.mun))].sort((a, b) => a.localeCompare(b, "pt"));
  sel.innerHTML = `<option value="estado">Estado (pior município)</option>` + muns.map(n => `<option${n === BL.por ? " selected" : ""}>${esc(n)}</option>`).join("");
  sel.value = BL.por;
  const grid = $("#cal");
  let mes = null;
  try { mes = await api().mes(ym); } catch (e) { grid.innerHTML = erroHTML(e); return; }
  const dias = (mes && mes.dias) || {}, nd = new Date(Date.UTC(y, m, 0)).getUTCDate(), ini = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), hoje = hojeMT();
  const cont = [0, 0, 0, 0, 0, 0]; let semDado = 0;
  let s = ["D", "S", "T", "Q", "Q", "S", "S"].map(d => `<span class="cal-h">${d}</span>`).join("") + `<span></span>`.repeat(ini);
  for (let d = 1; d <= nd; d++) {
    const dd = String(d).padStart(2, "0"), iso = `${ym}-${dd}`, x = dias[dd];
    const r = !x ? null : BL.por === "estado" ? (x.nivel ? { n: x.nivel, i: x.iqar, t: `${x.municipio}, ${POL[x.determinante]}` } : null) : (x.mun && x.mun[BL.por] ? { n: x.mun[BL.por].n, i: x.mun[BL.por].i, t: POL[x.mun[BL.por].d] } : null);
    if (iso < hoje) { if (r) cont[r.n]++; else semDado++; }
    const fut = iso > hoje;
    s += `<button type="button" class="cal-d${iso === BL.dia ? " sel" : ""}${iso === hoje ? " hoje" : ""}${r && r.n === 2 ? " l2" : ""}" data-dia="${iso}"${fut ? " disabled" : ""} style="${r ? `background:${LV[r.n].c};color:#fff` : ""}" title="${dataCurta(iso)}: ${r ? `IQAr ${r.i} ${LV[r.n].name} (${esc(r.t)})` : iso === hoje ? "hoje, dia em andamento" : "sem boletim"}"><span>${d}</span>${r ? `<small class="num">${r.i}</small>` : ""}</button>`;
  }
  grid.innerHTML = s;
  grid.querySelectorAll(".cal-d").forEach(b => b.onclick = () => abrirBoletim(b.dataset.dia));
  const inad = cont[3] + cont[4] + cont[5];
  $("#cal-sum").innerHTML = `${cont[1] + cont[2] + inad ? `<b>${inad}</b> dia(s) com ar inadequado neste mês · ${cont[1]} Boa · ${cont[2]} Moderada${cont[3] ? ` · ${cont[3]} Ruim` : ""}${cont[4] ? ` · ${cont[4]} Muito ruim` : ""}${cont[5] ? ` · ${cont[5]} Péssima` : ""}` : "Sem boletins fechados neste mês."}${semDado && cont.some(Boolean) ? ` · ${semDado} sem dado` : ""}`;
}

/* ---------- Dias com qualidade inadequada ---------- */
async function renderInadequados() {
  const el = $("#inad"), hoje = hojeMT(), ano = +hoje.slice(0, 4);
  const per = BL.per; let ini, fim = somaDias(hoje, -1), rotulo;
  if (per === "mes") { ini = hoje.slice(0, 8) + "01"; rotulo = `em ${MESES[+hoje.slice(5, 7) - 1]}`; }
  else if (per === "30d") { ini = somaDias(hoje, -30); rotulo = "nos últimos 30 dias"; }
  else { const a = per === "ano" ? ano : +per; ini = `${a}-01-01`; if (a < ano) fim = `${a}-12-31`; rotulo = `em ${a}`; }
  const meses = []; for (let d = ini.slice(0, 7); d <= fim.slice(0, 7);) { meses.push(d); const [y, m] = d.split("-").map(Number); d = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; }
  el.innerHTML = `<p class="muted small">Carregando…</p>`;
  let docs;
  try { docs = await Promise.all(meses.map(ym => api().mes(ym))); } catch (e) { el.innerHTML = erroHTML(e); return; }
  const M = {}, estado = { dias: 0, inad: 0 };
  docs.forEach((doc, k) => {
    for (const [dd, x] of Object.entries((doc && doc.dias) || {})) {
      const iso = `${meses[k]}-${dd}`; if (iso < ini || iso > fim) continue;
      if (x.nivel) { estado.dias++; if (INADEQUADO(x.nivel)) estado.inad++; }
      for (const [n, v] of Object.entries(x.mun || {})) {
        const o = M[n] || (M[n] = { nome: n, dias: 0, c: [0, 0, 0, 0, 0, 0], max: null });
        o.dias++; o.c[v.n]++; if (!o.max || v.i > o.max.i) o.max = { i: v.i, dia: iso, d: v.d };
      }
    }
  });
  const rows = Object.values(M).map(o => ({ ...o, inad: o.c[3] + o.c[4] + o.c[5] })).sort((a, b) => b.inad - a.inad || b.c[2] - a.c[2] || a.nome.localeCompare(b.nome, "pt"));
  $("#inad-sub").textContent = `${rotulo} · dias com índice calculado`;
  if (!rows.length) { el.innerHTML = `<p class="muted">Ainda não há boletins fechados neste período. A contagem começa no primeiro dia completo de medições.</p>`; return; }
  el.innerHTML = `<div class="stats" style="margin-bottom:12px"><div class="stat"><b class="num">${estado.inad}</b><span class="small muted">dia(s) ${rotulo} com ar inadequado em pelo menos um município</span></div><div class="stat"><b class="num">${rows.filter(r => r.inad).length}<span class="muted" style="font-size:1rem"> / ${rows.length}</span></b><span class="small muted">municípios com sensor que tiveram algum dia inadequado</span></div></div>
  <div class="tblwrap"><table><thead><tr><th>Município</th><th class="r">Dias inadequados</th><th style="min-width:160px">Distribuição dos dias</th><th class="r">Boa</th><th class="r">Moderada</th><th class="r">Ruim</th><th class="r">Muito ruim</th><th class="r">Péssima</th><th class="r">Dias com dado</th><th>Pior dia</th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${esc(r.nome)}</b></td><td class="r num"><b style="font-size:1.1rem;${r.inad ? "color:var(--n4)" : ""}">${r.inad}</b> <span class="small muted">${Math.round(r.inad / r.dias * 100)}%</span></td><td><div class="dist">${[1, 2, 3, 4, 5].map(n => r.c[n] ? `<i style="flex:${r.c[n]};background:${LV[n].c}" title="${LV[n].name}: ${r.c[n]} dia(s)"></i>` : "").join("")}</div></td>${[1, 2, 3, 4, 5].map(n => `<td class="r num">${r.c[n] || ""}</td>`).join("")}<td class="r num">${r.dias}</td><td class="small"><a href="#boletins" data-dia="${r.max.dia}">${dataCurta(r.max.dia)}</a> · ${r.max.i} (${POL[r.max.d]})</td></tr>`).join("")}</tbody></table></div>
  <p class="small muted" style="margin-top:8px">Inadequado: índice do dia nas faixas Ruim, Muito ruim ou Péssima (IQAr acima de 80), pela Resolução Conama nº 506/2024. Conta só dias com pelo menos 12 horas de medição. Municípios com mais de um equipamento usam o de maior índice.</p>`;
  el.querySelectorAll("a[data-dia]").forEach(a => a.onclick = ev => { ev.preventDefault(); abrirBoletim(a.dataset.dia); $("#bulletin").scrollIntoView({ behavior: "smooth" }); });
}

/* =================================================================== ligação */
let ligado = false;
function ligar() {
  if (ligado) return; ligado = true;
  $("#md-mun").onchange = () => { MD.mun = $("#md-mun").value; MD.est = null; carregarMedicoes(); };
  $("#md-est").onchange = () => { MD.est = $("#md-est").value; carregarMedicoes(); };
  $("#md-dia").onchange = () => { if ($("#md-dia").value) { MD.dia = $("#md-dia").value > hojeMT() ? hojeMT() : $("#md-dia").value; carregarMedicoes(); } };
  $("#md-ant").onclick = () => { MD.dia = somaDias(MD.dia || hojeMT(), -1); carregarMedicoes(); };
  $("#md-prox").onclick = () => { MD.dia = somaDias(MD.dia, 1); carregarMedicoes(); };
  $("#md-hoje").onclick = () => { MD.dia = hojeMT(); carregarMedicoes(); };
  $("#md-csv").onclick = () => baixar(`qar_${MD.est}_${MD.cod}_${MD.dia}.csv`, csvDia());
  $("#bl-dia").onchange = () => { const v = $("#bl-dia").value; if (v) abrirBoletim(v > hojeMT() ? hojeMT() : v); };
  $("#bl-ant").onclick = () => abrirBoletim(somaDias(BL.dia, -1));
  $("#bl-prox").onclick = () => abrirBoletim(somaDias(BL.dia, 1));
  $("#bl-hoje").onclick = () => abrirBoletim(hojeMT());
  $("#bl-print").onclick = () => window.print();
  $("#cal-ant").onclick = () => { const [y, m] = BL.ym.split("-").map(Number); BL.ym = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; renderCalendario(); };
  $("#cal-prox").onclick = () => { const [y, m] = BL.ym.split("-").map(Number); BL.ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; renderCalendario(); };
  $("#cal-por").onchange = () => { BL.por = $("#cal-por").value; renderCalendario(); };
  const ano = +hojeMT().slice(0, 4);
  $("#inad-per").innerHTML = `<option value="ano">Este ano (${ano})</option><option value="mes">Este mês</option><option value="30d">Últimos 30 dias</option><option value="${ano - 1}">${ano - 1}</option>`;
  $("#inad-per").onchange = () => { BL.per = $("#inad-per").value; renderInadequados(); };
  $$("[data-bl]").forEach(b => b.onclick = () => P.copiar(textoFormato(b.dataset.bl)));
}

P.aoIniciar(ligar);
P.aoAbrir("medicoes", () => { if (!MD.mun || !P.ST.some(s => s.mun === MD.mun)) MD.mun = null; carregarMedicoes(); });
P.aoAbrir("boletins", async () => {
  if (!api()) return;
  if (!BL.dia) {
    // abre no último boletim fechado (ontem); se ainda não existir, no dia de hoje (parcial)
    const ontem = somaDias(hojeMT(), -1); BL.ym = ontem.slice(0, 7);
    let tem = false; try { const m = await api().mes(BL.ym); tem = !!(m && m.dias && m.dias[ontem.slice(8)]); } catch (e) { }
    await abrirBoletim(tem ? ontem : hojeMT());
  } else { renderCalendario(); }
  renderInadequados();
});
// dados novos do coletor: atualiza a tela aberta se ela mostra o dia de hoje
P.aoAtualizar(() => {
  if (P.VIEW === "medicoes" && MD.dia === hojeMT()) carregarMedicoes();
  if (P.VIEW === "boletins" && BL.dia === hojeMT()) abrirBoletim(BL.dia);
});
