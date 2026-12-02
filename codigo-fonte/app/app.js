// Entrada do portal: login (contas criadas pelo administrador), liberação de acesso
// em users/{uid}, leitura em tempo real do resumo publicado pelo coletor (portal/estado)
// e a camada de dados (QAR.api) usada por medições, boletins, comentários e Pergunte à Sema.
import { QAR } from './portal.js';
import './historico.js';
import './conversa.js';
import { demoApi } from './demo.js';
import { normalizar, hojeMT } from './comum.js';
import { auth, db } from './firebase.js';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, addDoc, deleteDoc, onSnapshot, collection, query, where, orderBy, limit,
  serverTimestamp, arrayUnion, arrayRemove, writeBatch } from 'firebase/firestore';

const MSG = {
  'auth/invalid-credential': 'E-mail ou senha incorretos.',
  'auth/invalid-email': 'E-mail inválido.',
  'auth/user-disabled': 'Esta conta foi desativada.',
  'auth/too-many-requests': 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
  'auth/network-request-failed': 'Sem conexão com a internet.'
};
const erro = (e) => new Error(MSG[e.code] || 'Não foi possível concluir (' + (e.code || e.message) + ').');
const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const PAPEL = { leitor: 'Leitor', sema: 'Equipe Sema', admin: 'Administrador', estacao: 'Estação' };

if (location.protocol === 'file:') {
  QAR.api = demoApi; // aberto direto do disco: só demonstração, sem login
  QAR.local();
} else {
  iniciar();
}

function iniciar() {
  QAR.lock('loading');
  QAR.auth = {
    login: async (email, senha) => { try { await signInWithEmailAndPassword(auth, email, senha); } catch (e) { throw erro(e); } },
    reset: async (email) => { try { await sendPasswordResetEmail(auth, email); } catch (e) { if (e.code !== 'auth/user-not-found') throw erro(e); } },
    logout: () => signOut(auth)
  };
  let pararDados = null, pararEquipe = null, jaEntrou = false;
  onAuthStateChanged(auth, async (u) => {
    if (pararDados) pararDados();
    if (pararEquipe) pararEquipe();
    pararDados = pararEquipe = null;
    $('#nav-equipe').hidden = true;
    if (!u) {
      if (jaEntrou) { location.reload(); return; } // saiu: recomeça limpo (fecha as escutas do Firestore)
      QAR.lock('form'); return;
    }
    QAR.lock('loading');
    let perfil;
    try {
      const ref = doc(db, 'users', u.uid);
      const s = await getDoc(ref);
      if (s.exists()) perfil = s.data();
      else {
        perfil = { email: (u.email || '').toLowerCase(), status: 'pending', role: 'leitor', criado: serverTimestamp() };
        await setDoc(ref, perfil);
      }
    } catch (e) {
      QAR.lock('form', 'Erro ao verificar o acesso: ' + (e.code || e.message));
      return;
    }
    if (perfil.status !== 'active') {
      QAR.lock('denied', `A conta ${u.email} entrou, mas o acesso ainda não foi liberado pelo administrador.`);
      return;
    }
    jaEntrou = true;
    QAR.api = firestoreApi(u, perfil);
    pararDados = onSnapshot(doc(db, 'portal', 'estado'),
      (s) => { QAR.unlock(u.email); QAR.setData(s.exists() ? s.data() : null); },
      (e) => QAR.lock('denied', 'Sem permissão para ler os dados (' + e.code + ').'));
    if (perfil.role === 'admin') pararEquipe = equipe(u.uid);
  });
}

/* ---------- Camada de dados no Firestore ---------- */
const ms = (t) => (t && t.toMillis ? t.toMillis() : typeof t === 'number' ? t : Date.now());
const lerDoc = (d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) });
function firestoreApi(u, perfil) {
  const eu = { uid: u.uid, email: u.email, papel: perfil.role, equipe: ['sema', 'admin'].includes(perfil.role) };
  const cache = new Map();
  // dias passados não mudam (o boletim fecha uma vez); o dia de hoje e o mês corrente expiram rápido
  const guardado = async (chave, validade, buscar) => {
    const c = cache.get(chave);
    if (c && (validade === Infinity || Date.now() - c.t < validade)) return c.v;
    const v = await buscar(); cache.set(chave, { v, t: Date.now() }); return v;
  };
  const conv = (d) => { const x = lerDoc(d); for (const k of ['criado', 'atualizado']) if (k in x) x[k] = ms(x[k]); return x; };
  return {
    eu,
    dia: (iso) => guardado('dia' + iso, iso >= hojeMT() ? 60e3 : iso >= somaDias1(hojeMT()) ? 10 * 60e3 : Infinity, async () => {
      const [m, h] = await Promise.all([getDoc(doc(db, 'medicoes', iso)), getDoc(doc(db, 'historico', iso))]);
      return normalizar(m.exists() ? m.data() : null, h.exists() ? h.data() : null);
    }),
    boletim: (iso) => guardado('bol' + iso, 10 * 60e3, async () => { const s = await getDoc(doc(db, 'boletins', iso)); return s.exists() ? s.data() : null; }),
    mes: (ym) => guardado('mes' + ym, ym >= hojeMT().slice(0, 7) ? 5 * 60e3 : 60 * 60e3, async () => { const s = await getDoc(doc(db, 'boletins_mes', ym)); return s.exists() ? s.data() : null; }),
    revisar: async (dia, texto) => {
      await updateDoc(doc(db, 'boletins', dia), { observacao: texto, revisado_por: u.email, revisado_em: serverTimestamp() });
      cache.delete('bol' + dia);
    },
    ouvirComentarios: (cb, err) => onSnapshot(query(collection(db, 'comentarios'), orderBy('criado', 'desc'), limit(150)),
      (s) => cb(s.docs.map(conv)), err),
    comentar: (d) => addDoc(collection(db, 'comentarios'), { uid: u.uid, nome: d.nome, municipio: d.municipio, percepcao: d.percepcao, texto: d.texto,
      iqar_ref: d.iqar_ref ?? null, equipe: eu.equipe, confirmacoes: [], criado: serverTimestamp() }),
    confirmar: (id, sim) => updateDoc(doc(db, 'comentarios', id), { confirmacoes: sim ? arrayUnion(u.uid) : arrayRemove(u.uid) }),
    apagarComentario: (id) => deleteDoc(doc(db, 'comentarios', id)),
    ouvirPerguntas: (cb, err) => {
      const ordena = (l) => l.sort((a, b) => b.atualizado - a.atualizado);
      if (eu.equipe) return onSnapshot(query(collection(db, 'perguntas'), orderBy('atualizado', 'desc'), limit(300)), (s) => cb(s.docs.map(conv)), err);
      // quem não é da equipe vê as próprias perguntas e as publicadas
      const partes = { minhas: [], pub: [] };
      const junta = () => { const m = new Map(); [...partes.minhas, ...partes.pub].forEach((p) => m.set(p.id, p)); cb(ordena([...m.values()])); };
      const a = onSnapshot(query(collection(db, 'perguntas'), where('uid', '==', u.uid)), (s) => { partes.minhas = s.docs.map(conv); junta(); }, err);
      const b = onSnapshot(query(collection(db, 'perguntas'), where('publica', '==', true)), (s) => { partes.pub = s.docs.map(conv); junta(); }, err);
      return () => { a(); b(); };
    },
    ouvirMensagens: (pid, cb, err) => onSnapshot(query(collection(db, 'perguntas', pid, 'mensagens'), orderBy('criado')), (s) => cb(s.docs.map(conv)), err),
    perguntar: async (d) => (await addDoc(collection(db, 'perguntas'), { uid: u.uid, nome: d.nome, municipio: d.municipio || null, assunto: d.assunto, texto: d.texto,
      status: 'aberta', publica: false, ultimo: 'cidadao', criado: serverTimestamp(), atualizado: serverTimestamp() })).id,
    responder: async (p, texto, nome) => {
      const b = writeBatch(db);
      b.set(doc(collection(db, 'perguntas', p.id, 'mensagens')), { uid: u.uid, nome, texto, equipe: eu.equipe, criado: serverTimestamp() });
      b.update(doc(db, 'perguntas', p.id), eu.equipe ? { status: 'respondida', ultimo: 'equipe', atualizado: serverTimestamp() }
        : { status: 'aberta', ultimo: 'cidadao', atualizado: serverTimestamp() });
      await b.commit();
    },
    mudarPergunta: (pid, campos) => updateDoc(doc(db, 'perguntas', pid), { ...campos, atualizado: serverTimestamp() })
  };
}
const somaDias1 = (iso) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

// Página "Equipe" (só admin): libera, bloqueia e define o papel das contas.
function equipe(meuUid) {
  $('#nav-equipe').hidden = false;
  const tbl = $('#eq-tbl');
  const pill = (st) => st === 'active' ? '<span class="pill" style="background:var(--n1)">Ativa</span>'
    : st === 'blocked' ? '<span class="pill" style="background:var(--n4)">Bloqueada</span>'
    : '<span class="pill l2" style="background:var(--n2)">Pendente</span>';
  const parar = onSnapshot(collection(db, 'users'), (snap) => {
    const linhas = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0) || String(a.email).localeCompare(String(b.email)));
    tbl.innerHTML = `<thead><tr><th>E-mail</th><th>Situação</th><th>Papel</th><th></th></tr></thead><tbody>${linhas.map((l) => {
      const eu = l.id === meuUid;
      const b = (acao, txt) => `<button class="btn" type="button" data-uid="${esc(l.id)}" data-acao="${acao}">${txt}</button>`;
      const papeis = ['leitor', 'sema', 'admin'].filter((r) => r !== (l.role || 'leitor')).map((r) => b(r, r === 'leitor' ? 'Tornar leitor' : r === 'sema' ? 'Tornar equipe Sema' : 'Tornar admin'));
      // contas de equipamento (login anônimo da estação): só liberar ou bloquear
      const acoes = eu ? '<span class="small muted">você</span>' : l.estacao
        ? (l.status !== 'active' || l.role !== 'estacao' ? b('estacao', 'Liberar estação') : b('bloquear', 'Bloquear'))
        : [l.status !== 'active' ? b('ativar', 'Ativar') : b('bloquear', 'Bloquear'), ...papeis].join(' ');
      return `<tr><td>${l.estacao ? `Equipamento <b>${esc(l.estacao)}</b><div class="small muted">${esc(l.hostname || '')}</div>` : esc(l.email)}</td><td>${pill(l.status)}</td><td>${PAPEL[l.role] || 'Leitor'}</td><td style="display:flex;gap:6px;flex-wrap:wrap">${acoes}</td></tr>`;
    }).join('')}</tbody>`;
    $('#eq-pend').textContent = linhas.filter((l) => l.status === 'pending').length || '';
  }, (e) => { tbl.innerHTML = `<tbody><tr><td>Erro ao listar: ${esc(e.code)}</td></tr></tbody>`; });
  tbl.onclick = async (ev) => {
    const bt = ev.target.closest('button[data-acao]');
    if (!bt) return;
    const mud = { ativar: { status: 'active' }, bloquear: { status: 'blocked' }, admin: { role: 'admin' }, sema: { role: 'sema' }, leitor: { role: 'leitor' }, estacao: { status: 'active', role: 'estacao' } }[bt.dataset.acao];
    bt.disabled = true;
    try { await updateDoc(doc(db, 'users', bt.dataset.uid), { ...mud, atualizado: serverTimestamp() }); }
    catch (e) { alert('Não foi possível alterar: ' + (e.code || e.message)); bt.disabled = false; }
  };
  return parar;
}
