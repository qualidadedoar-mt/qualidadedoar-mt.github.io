"""Boletim diário do QAR.

Para cada dia (00h às 24h, horário de Cuiabá) calcula, por estação e por município:
  - médias horárias de cada poluente;
  - média de 24 h (MP2,5, MP10, SO2), máxima média móvel de 8 h (O3, CO) e máxima
    horária (NO2), que são as concentrações usadas no IQAr diário (Conama 506/2024);
  - médias móveis de 24 h (MP, SO2) e de 8 h (O3, CO) hora a hora;
  - o IQAr do dia e o poluente que o determina (o de maior índice).

Grava boletins/AAAA-MM-DD (boletim completo) e boletins_mes/AAAA-MM (resumo de cada dia,
usado pelo calendário e pela contagem de dias com ar inadequado).

Uso:
  python coletor/boletim.py                    # dias pendentes até ontem (padrão da rotina)
  python coletor/boletim.py --dia 2026-11-29   # recalcula um dia
  python coletor/boletim.py --dia 2026-11-29 --simular medicoes.json --saida boletim.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from iqar import indice, nivel  # noqa: E402
from coletar import COD, TZ_MT, abrir_firestore, carregar_config  # noqa: E402

POL = {v: k for k, v in COD.items()}            # "pm25" -> "MP2,5"
TIPO_DIA = {"pm25": "media24", "pm10": "media24", "so2": "media24",
            "o3": "movel8", "co": "movel8", "no2": "max1h"}
MIN_PONTOS_HORA = 1      # leituras de 10 min para a média horária valer
MIN_HORAS_REPR = 18      # 75% das horas: média diária representativa
MIN_HORAS_CALC = 12      # abaixo disso o dia fica sem índice
MIN_HORAS_MOVEL8 = 6     # de 8 horas na janela móvel
DIAS_PENDENTES = 40      # quantos dias para trás a rotina confere
VERSAO = 2               # mude quando o método mudar: os boletins antigos são refeitos
# Valores fisicamente impossíveis (defeito de sensor) não entram nas médias
MAX_VALIDO = {"pm25": 1000, "pm10": 2000, "o3": 2000, "no2": 5000, "so2": 5000, "co": 100}


def _r(v, cod):
    if v is None:
        return None
    return round(v, 2 if cod == "co" else 1)


def horarias(pontos: dict | None, cod: str | None = None) -> list:
    """{HHMM: v} -> 24 médias horárias (None quando a hora não tem dado)."""
    soma, n = [0.0] * 24, [0] * 24
    lim = MAX_VALIDO.get(cod, float("inf"))
    for hhmm, v in (pontos or {}).items():
        if v is None or not (0 <= float(v) <= lim):
            continue
        h = int(str(hhmm).zfill(4)[:2])
        if 0 <= h < 24:
            soma[h] += float(v)
            n[h] += 1
    return [soma[h] / n[h] if n[h] >= MIN_PONTOS_HORA else None for h in range(24)]


def moveis(ontem: list, hoje: list, janela: int, minimo: int) -> list:
    """Média móvel terminando em cada hora do dia (usa o fim do dia anterior)."""
    seq = ontem + hoje
    out = []
    for h in range(24):
        jan = [v for v in seq[24 + h - janela + 1: 24 + h + 1] if v is not None]
        out.append(sum(jan) / len(jan) if len(jan) >= minimo else None)
    return out


def calcular_poluente(cod: str, pts_ontem: dict | None, pts_hoje: dict | None) -> dict | None:
    hh = horarias(pts_hoje, cod)
    ho = horarias(pts_ontem, cod)
    validas = [v for v in hh if v is not None]
    if not validas:
        return None
    tipo = TIPO_DIA[cod]
    ult = max(h for h, v in enumerate(hh) if v is not None)
    # a média móvel só existe até a última hora medida do dia
    corta = lambda lista: [v if h <= ult else None for h, v in enumerate(lista)]  # noqa: E731
    if tipo == "media24":
        mov = corta(moveis(ho, hh, 24, MIN_HORAS_REPR))
        conc = sum(validas) / len(validas) if len(validas) >= MIN_HORAS_CALC else None
    elif tipo == "movel8":
        mov = corta(moveis(ho, hh, 8, MIN_HORAS_MOVEL8))
        mv = [v for v in mov if v is not None]
        conc = max(mv) if mv and len(validas) >= MIN_HORAS_CALC else None
    else:  # max1h
        mov = None
        conc = max(validas) if len(validas) >= MIN_HORAS_CALC else None
    mov_validas = [v for v in (mov or []) if v is not None]
    pol = POL[cod]
    return {
        "tipo": tipo,
        "conc": _r(conc, cod),
        "indice": indice(pol, conc) if conc is not None else None,
        "horas": len(validas),
        "representativo": len(validas) >= MIN_HORAS_REPR,
        "max_1h": _r(max(validas), cod),
        "max_movel": _r(max(mov_validas), cod) if mov_validas else None,
        "horaria": [_r(v, cod) for v in hh],
        "movel": [_r(v, cod) for v in mov] if mov else None,
    }


def calcular_estacao(dados_ontem: dict | None, dados_hoje: dict) -> dict:
    """dados_*: {cod: {HHMM: v}} de uma estação. Retorna índices e o determinante."""
    pols = {}
    for cod in dados_hoje:
        if cod not in TIPO_DIA:
            continue
        r = calcular_poluente(cod, (dados_ontem or {}).get(cod), dados_hoje.get(cod))
        if r:
            pols[cod] = r
    com_indice = {c: p for c, p in pols.items() if p["indice"] is not None}
    if com_indice:
        dom = max(com_indice, key=lambda c: com_indice[c]["indice"])
        iq = com_indice[dom]["indice"]
    else:
        dom, iq = None, None
    return {"iqar": iq, "nivel": nivel(iq), "determinante": dom,
            "representativo": bool(dom and pols[dom]["representativo"]), "poluentes": pols}


def normalizar(med: dict | None, hist: dict | None) -> dict:
    """Junta medicoes/{dia} (novo) com historico/{dia} (antigo, só MP2,5)."""
    out = {}
    for est, pontos in (hist or {}).items():
        if isinstance(pontos, dict):
            out.setdefault(est, {})["pm25"] = dict(pontos)
    for est, pols in (med or {}).items():
        if not isinstance(pols, dict):
            continue
        for cod, pontos in pols.items():
            if isinstance(pontos, dict):
                out.setdefault(est, {}).setdefault(cod, {}).update(pontos)
    return out


def montar_boletim(dia: str, hoje: dict, ontem: dict, meta: dict, gerado: datetime | None = None) -> dict:
    """hoje/ontem: {estacao: {cod: {HHMM: v}}}; meta: {estacao: {nome, municipio, tipo, operador}}."""
    estacoes = []
    for eid in sorted(hoje):
        m = meta.get(eid, {})
        r = calcular_estacao(ontem.get(eid), hoje[eid])
        if not r["poluentes"]:
            continue
        estacoes.append({"id": eid, "nome": m.get("nome", eid), "municipio": m.get("municipio"),
                         "tipo": m.get("tipo", "pa"), "operador": m.get("operador", ""),
                         "validacao": bool(m.get("validacao")), **r})
    municipios = {}
    for e in estacoes:
        mun = e["municipio"]
        if not mun or e["validacao"]:  # estação em validação não entra no índice do município
            continue
        mm = municipios.setdefault(mun, {"nome": mun, "iqar": None, "nivel": None, "determinante": None,
                                         "estacao": None, "representativo": False, "indices": {}, "estacoes": []})
        mm["estacoes"].append(e["id"])
        for cod, p in e["poluentes"].items():
            if p["indice"] is not None and p["indice"] > mm["indices"].get(cod, -1):
                mm["indices"][cod] = p["indice"]
        if e["iqar"] is not None and (mm["iqar"] is None or e["iqar"] > mm["iqar"]):
            mm.update(iqar=e["iqar"], nivel=e["nivel"], determinante=e["determinante"],
                      estacao=e["id"], representativo=e["representativo"],
                      conc=e["poluentes"][e["determinante"]]["conc"])
    validos = [m for m in municipios.values() if m["iqar"] is not None]
    contagem = {str(n): sum(1 for m in validos if m["nivel"] == n) for n in range(1, 6)}
    pior = max(validos, key=lambda m: m["iqar"]) if validos else None
    d = date.fromisoformat(dia)
    return {
        "versao": VERSAO, "dia": dia, "numero": f"{d.timetuple().tm_yday}/{d.year}",
        "gerado": (gerado or datetime.now(TZ_MT)).isoformat(timespec="minutes"),
        "estado": {"municipios": len(validos), "contagem": contagem,
                   "pior": None if pior is None else {k: pior[k] for k in ("nome", "iqar", "nivel", "determinante")}},
        "municipios": dict(sorted(municipios.items())),
        "estacoes": estacoes,
    }


def resumo_dia(b: dict) -> dict:
    p = b["estado"]["pior"]
    return {
        "v": b.get("versao", VERSAO), "iqar": p and p["iqar"], "nivel": p and p["nivel"], "municipio": p and p["nome"],
        "determinante": p and p["determinante"],
        "mun": {n: {"i": m["iqar"], "n": m["nivel"], "d": m["determinante"], "r": m["representativo"]}
                for n, m in b["municipios"].items() if m["iqar"] is not None},
        # concentração diária de cada poluente por estação (gráfico de médias diárias do mês)
        "est": {e["id"]: {"i": e["iqar"], **{c: p["conc"] for c, p in e["poluentes"].items() if p["conc"] is not None}}
                for e in b["estacoes"]},
    }


# ---------------------------------------------------------------- Firestore
def metadados(db) -> dict:
    meta = {}
    cfg = carregar_config()
    if db is not None:
        snap = db.collection("portal").document("estado").get()
        for e in (snap.to_dict() or {}).get("estacoes", []) if snap.exists else []:
            meta[e["id"]] = {"nome": e.get("nome"), "municipio": e.get("municipio"),
                             "tipo": e.get("tipo", "pa"), "operador": e.get("operador", "")}
    # o cadastro do repositório tem a palavra final (inclusive "validacao")
    for s in cfg.get("purpleair", {}).get("sensores", []):
        meta[s["id"]] = {"nome": s.get("nome"), "municipio": s.get("municipio"), "tipo": "pa",
                         "operador": s.get("operador", "")}
    for eid, s in cfg.get("estacoes_locais", {}).items():
        meta[eid] = {"nome": s.get("nome"), "municipio": s.get("municipio"), "tipo": s.get("tipo", "thermo"),
                     "operador": s.get("operador", ""), "validacao": bool(s.get("validacao"))}
    return meta


def ler_dia(db, dia: str) -> dict:
    med = db.collection("medicoes").document(dia).get()
    hist = db.collection("historico").document(dia).get()
    return normalizar(med.to_dict() if med.exists else None, hist.to_dict() if hist.exists else None)


def publicar(db, b: dict) -> None:
    ref = db.collection("boletins").document(b["dia"])
    ant = ref.get()
    if ant.exists:  # preserva a revisão da equipe Sema
        a = ant.to_dict()
        for k in ("observacao", "revisado_por", "revisado_em"):
            if k in a:
                b[k] = a[k]
    ref.set(b)
    mref = db.collection("boletins_mes").document(b["dia"][:7])
    msnap = mref.get()
    mes = msnap.to_dict() if msnap.exists else {}
    mes.setdefault("dias", {})[b["dia"][8:]] = resumo_dia(b)
    mes["mes"] = b["dia"][:7]
    mref.set(mes)


def pendentes(db, hoje: date) -> list[str]:
    dias = [hoje - timedelta(days=k) for k in range(DIAS_PENDENTES, 0, -1)]
    meses = {}
    for d in dias:
        ym = d.strftime("%Y-%m")
        if ym not in meses:
            s = db.collection("boletins_mes").document(ym).get()
            meses[ym] = (s.to_dict() or {}).get("dias", {}) if s.exists else {}
    out = []
    for d in dias:
        r = meses[d.strftime("%Y-%m")].get(d.strftime("%d"))
        # refaz dias sem boletim, dias que saíram vazios (dados chegaram depois) e os 3 últimos
        if r and r.get("mun") and r.get("v") == VERSAO and d < hoje - timedelta(days=3):
            continue
        iso = d.isoformat()
        if db.collection("medicoes").document(iso).get().exists or db.collection("historico").document(iso).get().exists:
            out.append(iso)
    ontem = (hoje - timedelta(days=1)).isoformat()
    if ontem not in out:
        out.append(ontem)  # ontem sempre é recalculado (pega leituras que chegaram atrasadas)
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dia", help="AAAA-MM-DD (padrão: dias pendentes até ontem)")
    ap.add_argument("--simular", help="JSON {dia: medicoes} para teste local")
    ap.add_argument("--saida", help="grava o boletim neste arquivo em vez do Firestore")
    a = ap.parse_args()

    if a.simular:
        dados = json.loads(Path(a.simular).read_text(encoding="utf-8"))
        dia = a.dia or max(dados)
        ontem = (date.fromisoformat(dia) - timedelta(days=1)).isoformat()
        b = montar_boletim(dia, normalizar(dados.get(dia), None), normalizar(dados.get(ontem), None), metadados(None))
        Path(a.saida or "boletim.json").write_text(json.dumps(b, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"Boletim de {dia}: {b['estado']}")
        return 0

    db = abrir_firestore()
    if db is None:
        print("ERRO: defina FIREBASE_SERVICE_ACCOUNT", file=sys.stderr)
        return 1
    hoje = datetime.now(TZ_MT).date()
    dias = [a.dia] if a.dia else pendentes(db, hoje)
    meta = metadados(db)
    for dia in dias:
        ontem = (date.fromisoformat(dia) - timedelta(days=1)).isoformat()
        dh = ler_dia(db, dia)
        if not dh:
            print(f"{dia}: sem medições")
            continue
        b = montar_boletim(dia, dh, ler_dia(db, ontem), meta)
        publicar(db, b)
        e = b["estado"]
        print(f"{dia}: {e['municipios']} municípios, contagem {e['contagem']}, pior {e['pior']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
