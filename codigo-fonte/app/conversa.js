// Interação: "Como está o ar na sua região" (comentários) e "Pergunte à Sema" (conversa com a equipe técnica).
import { P, QAR } from "./portal.js";
import { $, $$, esc, LV, lvOf, pill, PERC, quando } from "./comum.js";

const api = () => QAR.api;
const eu = () => (api() && api().eu) || {};
const nomePadrao = () => P.store.get("nome", "") || (eu().email ? eu().email.split("@")[0] : "");
const lembrarNome = n => P.store.set("nome", n);
const opcoesMun = sel => P.MUN.map(m => m.n).sort((a, b) => a.localeCompare(b, "pt")).map(n => `<option${n === sel ? " selected" : ""}>${esc(n)}</option>`).join("");

/* =================================================================== Comunidade */
const CM = { lista: [], filtro: "todos", perc: "todas", parar: null, carregado: false };
const COR_PERC = { boa: "var(--n1)", fumaca: "var(--n4)", poeira: "var(--n3)", odor: "var(--n5)", queimada: "var(--n4)", outro: "var(--nd)" };

function ouvirComentarios() {
  if (CM.parar || !api()) return;
  $("#feed").innerHTML = `<p class="muted small">Carregando comentários…</p>`;
  CM.parar = api().ouvirComentarios(l => { CM.lista = l; CM.carregado = true; renderFeed(); renderResumoComunidade(); },
    e => { $("#feed").innerHTML = `<p class="muted">Não foi possível carregar os comentários (${esc(e.code || e.message)}).</p>`; });
}
function renderFeed() {
  const meu = P.CUR;
  const l = CM.lista.filter(c => (CM.filtro === "todos" || c.municipio === meu) && (CM.perc === "todas" || c.percepcao === CM.perc));
  $("#feed-sub").textContent = CM.filtro === "meu" ? `em ${meu}` : "em todo o estado";
  $("#feed").innerHTML = l.length ? l.map(c => {
    const conf = (c.confirmacoes || []).length, minha = (c.confirmacoes || []).includes(eu().uid), dono = c.uid === eu().uid;
    const ref = c.iqar_ref != null ? `<span class="verify"><i class="dot" style="background:${LV[lvOf(c.iqar_ref)].c}"></i> Sensor do município na hora: IQAr ${c.iqar_ref} (${LV[lvOf(c.iqar_ref)].name})</span>` : "";
    return `<article class="post"><header><span><b style="color:var(--ink)">${esc(c.nome)}</b>${c.equipe ? ` <span class="tag eq">Equipe Sema</span>` : ""} · ${esc(c.municipio)}</span><span>${quando(c.criado)}</span></header>
      <span class="tag" style="background:${COR_PERC[c.percepcao] || "var(--nd)"};color:#fff">${PERC[c.percepcao] || "Outro"}</span>
      <p style="margin-top:6px;white-space:pre-line">${esc(c.texto)}</p>
      <footer><button type="button" class="react" data-conf="${esc(c.id)}" aria-pressed="${minha}"${dono ? " disabled title=\"Seu comentário\"" : ""}>Eu também sinto · ${conf}</button>${ref}${dono || eu().equipe ? `<button type="button" class="more" data-del="${esc(c.id)}" style="margin-left:auto;padding:0">Apagar</button>` : ""}</footer></article>`;
  }).join("") : `<p class="muted">${CM.carregado ? (CM.filtro === "meu" ? `Ainda não há comentários sobre ${esc(meu)}. Seja o primeiro a contar como está o ar aí.` : "Ainda não há comentários. Seja o primeiro.") : "Carregando…"}</p>`;
  $$("#feed [data-conf]").forEach(b => b.onclick = async () => {
    const c = CM.lista.find(x => x.id === b.dataset.conf); const sim = !(c.confirmacoes || []).includes(eu().uid); b.disabled = true;
    try { await api().confirmar(c.id, sim); } catch (e) { P.toast("Não foi possível registrar (" + (e.code || e.message) + ")"); b.disabled = false; }
  });
  $$("#feed [data-del]").forEach(b => b.onclick = async () => {
    if (!confirm("Apagar este comentário?")) return;
    try { await api().apagarComentario(b.dataset.del); P.toast("Comentário apagado"); } catch (e) { P.toast("Não foi possível apagar (" + (e.code || e.message) + ")"); }
  });
}
// Resumo das percepções das últimas 24 h no município escolhido
function renderResumoComunidade() {
  const el = $("#com-resumo"); if (!el) return;
  const desde = Date.now() - 24 * 3600e3, mun = $("#c-mun") ? $("#c-mun").value : P.CUR;
  const l = CM.lista.filter(c => c.criado >= desde && c.municipio === mun);
  const cont = {}; l.forEach(c => cont[c.percepcao] = (cont[c.percepcao] || 0) + 1 + (c.confirmacoes || []).length);
  const ms = P.munState(mun);
  el.innerHTML = `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px"><b>${esc(mun)}</b>${ms && ms.lv ? pill(ms.lv, `IQAr ${ms.iqar} · ${LV[ms.lv].name}${ms.measured ? "" : " (estimado)"}`) : ""}</div>` +
    (l.length ? `<p class="small">${Object.entries(cont).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${PERC[k]}: <b>${n}</b>`).join(" · ")} <span class="muted">(relatos e confirmações nas últimas 24 h)</span></p>` : `<p class="small muted">Nenhum relato nas últimas 24 h.</p>`);
}
async function enviarComentario(ev) {
  ev.preventDefault();
  const nome = $("#c-nome").value.trim(), texto = $("#c-txt").value.trim(), municipio = $("#c-mun").value;
  const percepcao = (document.querySelector('input[name="perc"]:checked') || {}).value;
  if (!nome) { P.toast("Diga como quer aparecer"); $("#c-nome").focus(); return; }
  if (!texto) { P.toast("Conte como está o ar"); $("#c-txt").focus(); return; }
  const ms = P.munState(municipio), bt = $("#f-com button[type=submit]"); bt.disabled = true;
  try {
    await api().comentar({ nome, municipio, percepcao, texto, iqar_ref: ms && ms.measured && ms.iqar != null ? Math.round(ms.iqar) : null });
    lembrarNome(nome); $("#c-txt").value = ""; P.toast("Comentário publicado");
  } catch (e) { P.toast("Não foi possível publicar (" + (e.code || e.message) + ")"); }
  bt.disabled = false;
}

/* =================================================================== Pergunte à Sema */
const SM = { itens: [], sel: null, msgs: [], aba: "minhas", novo: false, parar: null, pararMsgs: null };
const STATUS = { aberta: ["Aguardando resposta", "var(--n3)"], respondida: ["Respondida", "var(--n1)"], encerrada: ["Encerrada", "var(--nd)"] };
const stPill = st => `<span class="pill" style="background:${(STATUS[st] || STATUS.aberta)[1]}">${(STATUS[st] || STATUS.aberta)[0]}</span>`;

function ouvirPerguntas() {
  if (SM.parar || !api()) return;
  if (eu().equipe) SM.aba = "abertas";
  SM.parar = api().ouvirPerguntas(l => { SM.itens = l; renderLista(); if (SM.sel) renderConversa(); contarPendentes(); },
    e => { $("#sm-lista").innerHTML = `<p class="muted small">Não foi possível carregar (${esc(e.code || e.message)}).</p>`; });
}
function contarPendentes() {
  const n = eu().equipe ? SM.itens.filter(p => p.status === "aberta").length : SM.itens.filter(p => p.uid === eu().uid && p.ultimo === "equipe" && !p._lida).length;
  $("#sm-pend").textContent = n || "";
}
function renderLista() {
  const abas = eu().equipe ? [["abertas", "Aguardando"], ["todas", "Todas"], ["faq", "Publicadas"]] : [["minhas", "Minhas perguntas"], ["faq", "Perguntas frequentes"]];
  $("#sm-abas").innerHTML = abas.map(([k, t]) => `<button type="button" data-aba="${k}" aria-pressed="${k === SM.aba}">${t}</button>`).join("");
  $$("#sm-abas button").forEach(b => b.onclick = () => { SM.aba = b.dataset.aba; renderLista(); });
  const l = SM.itens.filter(p => SM.aba === "todas" ? true : SM.aba === "abertas" ? p.status === "aberta" : SM.aba === "faq" ? p.publica : p.uid === eu().uid);
  $("#sm-lista").innerHTML = l.length ? l.map(p => `<button type="button" class="sm-item${p.id === SM.sel ? " sel" : ""}" data-id="${esc(p.id)}"><b>${esc(p.assunto)}</b><span class="small muted">${esc(p.nome)}${p.municipio ? " · " + esc(p.municipio) : ""} · ${quando(p.atualizado)}</span><span>${stPill(p.status)}${p.publica ? ` <span class="tag">publicada</span>` : ""}</span></button>`).join("")
    : `<p class="muted small" style="padding:8px 0">${SM.aba === "minhas" ? "Você ainda não fez perguntas." : SM.aba === "abertas" ? "Nenhuma pergunta aguardando resposta." : SM.aba === "faq" ? "Nenhuma conversa publicada ainda." : "Nenhuma pergunta."}</p>`;
  $$("#sm-lista .sm-item").forEach(b => b.onclick = () => abrirConversa(b.dataset.id));
}
function abrirConversa(id) {
  SM.sel = id; SM.novo = false; SM.msgs = [];
  if (SM.pararMsgs) SM.pararMsgs();
  SM.pararMsgs = api().ouvirMensagens(id, l => { SM.msgs = l; renderConversa(); }, e => P.toast("Erro nas mensagens: " + (e.code || e.message)));
  const p = SM.itens.find(x => x.id === id); if (p) p._lida = true;
  renderLista(); renderConversa(); contarPendentes();
  if (matchMedia("(max-width:1100px)").matches) $("#sm-conversa").scrollIntoView({ behavior: "smooth" });
}
function renderConversa() {
  const el = $("#sm-conversa");
  if (SM.novo || !SM.sel) { renderNova(); return; }
  const p = SM.itens.find(x => x.id === SM.sel); if (!p) { SM.sel = null; renderNova(); return; }
  const dono = p.uid === eu().uid, pode = eu().equipe || (dono && p.status !== "encerrada");
  const bolha = (quem, nome, txt, t, eq) => `<div class="msg${eq ? " eq" : ""}${quem === eu().uid ? " eu" : ""}"><div class="small"><b>${esc(nome)}</b>${eq ? ` <span class="tag eq">Equipe Sema</span>` : ""} · <span class="muted">${quando(t)}</span></div><p>${esc(txt)}</p></div>`;
  el.innerHTML = `<div class="head" style="align-items:start"><div><span class="eyebrow">Pergunte à Sema</span><h2 style="margin-top:4px">${esc(p.assunto)}</h2><p class="small muted">${esc(p.nome)}${p.municipio ? " · " + esc(p.municipio) : ""} · aberta ${quando(p.criado)}</p></div>${stPill(p.status)}</div>
    ${eu().equipe ? `<div class="sm-eq no-print"><label class="small"><input type="checkbox" id="sm-pub"${p.publica ? " checked" : ""}> Publicar nas perguntas frequentes (todos veem a conversa)</label><button class="btn" type="button" id="sm-st">${p.status === "encerrada" ? "Reabrir" : "Encerrar conversa"}</button></div>` : ""}
    <div class="msgs">${bolha(p.uid, p.nome, p.texto, p.criado, false)}${SM.msgs.map(m => bolha(m.uid, m.nome, m.texto, m.criado, m.equipe)).join("")}
    ${!SM.msgs.some(m => m.equipe) ? `<p class="small muted" style="text-align:center;margin:8px 0">A equipe técnica da Sema responde em dias úteis. Você vê a resposta aqui${dono ? " e no número ao lado do menu" : ""}.</p>` : ""}</div>
    ${pode ? `<form id="sm-resp" class="sm-resp"><label class="sr" for="sm-txt">${eu().equipe ? "Resposta da equipe" : "Escreva uma mensagem"}</label><textarea id="sm-txt" rows="3" maxlength="2000" placeholder="${eu().equipe ? "Responda como equipe técnica da Sema" : "Complemente sua pergunta ou responda à equipe"}"></textarea><button class="btn pri" type="submit">${eu().equipe ? "Responder" : "Enviar"}</button></form>` : `<p class="small muted" style="margin-top:10px">${p.status === "encerrada" ? "Conversa encerrada pela equipe." : "Conversa publicada pela equipe como pergunta frequente."}</p>`}`;
  const f = $("#sm-resp");
  if (f) f.onsubmit = async ev => {
    ev.preventDefault(); const t = $("#sm-txt").value.trim(); if (!t) return; const bt = f.querySelector("button"); bt.disabled = true;
    try { await api().responder(p, t, eu().equipe ? (nomePadrao() || "Equipe Sema") : p.nome); $("#sm-txt").value = ""; }
    catch (e) { P.toast("Não foi possível enviar (" + (e.code || e.message) + ")"); }
    bt.disabled = false;
  };
  const pub = $("#sm-pub"); if (pub) pub.onchange = () => api().mudarPergunta(p.id, { publica: pub.checked }).then(() => P.toast(pub.checked ? "Publicada nas perguntas frequentes" : "Retirada das perguntas frequentes")).catch(e => P.toast("Erro: " + (e.code || e.message)));
  const st = $("#sm-st"); if (st) st.onclick = () => api().mudarPergunta(p.id, { status: p.status === "encerrada" ? "aberta" : "encerrada" }).catch(e => P.toast("Erro: " + (e.code || e.message)));
  const box = el.querySelector(".msgs"); box.scrollTop = box.scrollHeight;
}
function renderNova() {
  const el = $("#sm-conversa");
  el.innerHTML = `<span class="eyebrow">Nova pergunta</span><h2 style="margin:4px 0 6px">Pergunte à equipe técnica da Sema</h2>
  <p class="small muted" style="margin-bottom:12px">Dúvidas sobre a qualidade do ar, os índices, a rede de monitoramento, queimadas ou cuidados com a saúde. A resposta chega aqui, numa conversa só sua com a equipe. Respostas de interesse geral podem ser publicadas nas perguntas frequentes.</p>
  <form id="f-perg">
    <div class="row"><div class="field"><label for="p-nome">Seu nome</label><input id="p-nome" type="text" maxlength="40" value="${esc(nomePadrao())}"></div>
    <div class="field"><label for="p-mun">Município (opcional)</label><select id="p-mun"><option value="">Não se aplica</option>${opcoesMun(P.CUR)}</select></div></div>
    <div class="field"><label for="p-ass">Assunto</label><input id="p-ass" type="text" maxlength="120" placeholder="Ex.: Posso levar meu filho com asma para a escola hoje?"></div>
    <div class="field"><label for="p-txt">Sua pergunta</label><textarea id="p-txt" rows="5" maxlength="2000"></textarea></div>
    <button class="btn pri" type="submit">Enviar pergunta</button>
  </form>`;
  $("#f-perg").onsubmit = async ev => {
    ev.preventDefault();
    const d = { nome: $("#p-nome").value.trim(), municipio: $("#p-mun").value || null, assunto: $("#p-ass").value.trim(), texto: $("#p-txt").value.trim() };
    if (!d.nome || !d.assunto || !d.texto) { P.toast("Preencha nome, assunto e pergunta"); return; }
    const bt = $("#f-perg button"); bt.disabled = true;
    try { const id = await api().perguntar(d); lembrarNome(d.nome); P.toast("Pergunta enviada à equipe"); SM.aba = eu().equipe ? "todas" : "minhas"; SM.itens.unshift({ id, uid: eu().uid, ...d, status: "aberta", publica: false, criado: Date.now(), atualizado: Date.now(), ultimo: "cidadao" }); abrirConversa(id); }
    catch (e) { P.toast("Não foi possível enviar (" + (e.code || e.message) + ")"); bt.disabled = false; }
  };
}

/* =================================================================== ligação */
P.aoIniciar(() => {
  $("#c-mun").innerHTML = opcoesMun(P.CUR);
  $("#c-nome").value = nomePadrao();
  $("#c-mun").onchange = renderResumoComunidade;
  $("#f-com").onsubmit = enviarComentario;
  $$("#feed-filtro button").forEach(b => b.onclick = () => { CM.filtro = b.dataset.f; $$("#feed-filtro button").forEach(x => x.setAttribute("aria-pressed", x === b)); renderFeed(); });
  $("#feed-perc").onchange = () => { CM.perc = $("#feed-perc").value; renderFeed(); };
  $("#sm-nova").onclick = () => { SM.novo = true; SM.sel = null; if (SM.pararMsgs) { SM.pararMsgs(); SM.pararMsgs = null; } renderLista(); renderNova(); };
  // perguntas: a equipe precisa do contador desde a entrada; os demais carregam ao abrir a página
  if (eu().equipe) ouvirPerguntas();
});
P.aoAbrir("comunidade", () => { if ($("#c-mun").value !== P.CUR && !$("#c-txt").value) $("#c-mun").value = P.CUR; ouvirComentarios(); renderFeed(); renderResumoComunidade(); });
P.aoAbrir("sema", () => { ouvirPerguntas(); renderLista(); renderConversa(); });
P.aoAtualizar(() => { if (P.VIEW === "comunidade") renderResumoComunidade(); });
