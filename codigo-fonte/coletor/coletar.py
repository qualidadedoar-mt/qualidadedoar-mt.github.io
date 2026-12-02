"""Coletor do QAR: junta PurpleAir + estações locais, calcula o IQAr e
publica um documento-resumo (portal/estado) no Firestore.

Uso:
  python coletor/coletar.py                     # produção (GitHub Actions)
  python coletor/coletar.py --simular coletor/exemplo.json --saida estado.json
      # teste local, sem Firestore e sem gastar pontos da PurpleAir

Variáveis de ambiente:
  FIREBASE_SERVICE_ACCOUNT  JSON da conta de serviço (conteúdo, não caminho)
  PURPLEAIR_API_KEY         chave de leitura da API PurpleAir (opcional)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from correcao import ajuste_local, epa_pm25, fora_da_faixa, media_ab  # noqa: E402
from iqar import iqar_estacao  # noqa: E402

AQUI = Path(__file__).resolve().parent
TZ_MT = timezone(timedelta(hours=-4))  # America/Cuiaba (sem horário de verão)
JANELA_H = 48           # horas guardadas na série do documento-resumo
ONLINE_MIN = 75         # leitura mais antiga que isso = equipamento fora do ar
PERIODO_H = {"MP2,5": 24, "MP10": 24, "SO2": 24, "O3": 8, "CO": 8, "NO2": 1}
# Campos mínimos (modo econômico). Nome vem do estacoes.json; posição só é pedida
# enquanto algum sensor da lista ainda não tem coordenada conhecida.
CAMPOS_MEDIDA = ["last_seen", "humidity", "pm2.5_cf_1_a", "pm2.5_cf_1_b"]
CAMPOS_POSICAO = ["latitude", "longitude"]
# Histórico da PurpleAir (médias de 10 min) para preencher o que as coletas não pegaram:
# o agendamento do GitHub Actions pula muitas execuções, então cada coleta busca tudo desde
# a anterior. Custo: ~3 campos x 144 linhas por sensor por dia.
CAMPOS_HIST = ["pm2.5_cf_1_a", "pm2.5_cf_1_b", "humidity"]
HIST_DIAS_MAX = 59        # a PurpleAir guarda médias de 10 min por 60 dias
HIST_JANELA_DIAS = 14     # período por requisição
HIST_REQ_MAX = 60         # requisições de histórico por coleta (o resto fica para a próxima)
# Códigos curtos usados como chave nos documentos medicoes/AAAA-MM-DD
COD = {"MP2,5": "pm25", "MP10": "pm10", "O3": "o3", "NO2": "no2", "SO2": "so2", "CO": "co"}


class ErroPurpleAir(RuntimeError):
    pass


# ---------------------------------------------------------------- utilidades
def carregar_config() -> dict:
    return json.loads((AQUI / "estacoes.json").read_text(encoding="utf-8"))


def _pip(lon: float, lat: float, anel: list) -> bool:
    dentro = False
    j = len(anel) - 1
    for i in range(len(anel)):
        xi, yi = anel[i]
        xj, yj = anel[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi + 1e-12) + xi:
            dentro = not dentro
        j = i
    return dentro


_MUN = None


def municipio_de(lon: float, lat: float) -> str | None:
    global _MUN
    if _MUN is None:
        _MUN = json.loads((AQUI / "municipios_mt.geojson").read_text(encoding="utf-8"))["features"]
    for f in _MUN:
        g = f["geometry"]
        polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        for p in polys:
            if _pip(lon, lat, p[0]):
                return f["properties"]["name"]
    return None


# ---------------------------------------------------------------- fontes
def ler_purpleair(cfg: dict, chave: str | None, simulado: dict | None,
                  posicoes: dict | None = None) -> list[dict]:
    """Retorna leituras corrigidas: [{id, nome, municipio, ..., t, valores}].

    posicoes: {sensor_index: (lat, lon)} já conhecidas (do resumo anterior), para não
    pagar pelos campos de posição a cada chamada.
    """
    pa = cfg.get("purpleair", {})
    posicoes = dict(posicoes or {})
    for s in pa.get("sensores", []):
        if "lat" in s and "lon" in s:
            posicoes[s["indice"]] = (s["lat"], s["lon"])
    if simulado is not None:
        resp = simulado
    elif chave:
        import requests
        campos = list(CAMPOS_MEDIDA)
        if pa.get("modo") == "recorte" or any(s["indice"] not in posicoes for s in pa.get("sensores", [])):
            campos += CAMPOS_POSICAO
        if pa.get("modo") == "recorte":
            campos.append("name")
        params = {"fields": ",".join(campos), "max_age": 3600}
        print(f"PurpleAir: campos pedidos = {params['fields']}")
        if pa.get("modo") == "recorte":
            r = pa["recorte"]
            params.update(nwlng=r["oeste"], nwlat=r["norte"], selng=r["leste"], selat=r["sul"], location_type=0)
        else:
            idx = [str(s["indice"]) for s in pa.get("sensores", [])]
            if not idx:
                print("PurpleAir: nenhum sensor listado em estacoes.json")
                return []
            params["show_only"] = ",".join(idx)
        r = requests.get("https://api.purpleair.com/v1/sensors", params=params,
                         headers={"X-API-Key": chave.strip()}, timeout=30)
        if r.status_code != 200:
            # a PurpleAir explica o motivo no corpo (ex.: ApiKeyTypeMismatchError, sem pontos no projeto)
            try:
                corpo = r.json()
                motivo = f"{corpo.get('error')}: {corpo.get('description')}"
            except ValueError:
                motivo = r.text[:300]
            raise ErroPurpleAir(f"PurpleAir respondeu HTTP {r.status_code} - {motivo}")
        resp = r.json()
    else:
        print("PurpleAir: sem PURPLEAIR_API_KEY, pulando")
        return []

    campos = resp["fields"]
    cad = {s["indice"]: s for s in pa.get("sensores", [])}
    aj = cfg.get("ajuste_local", {})
    saida = []
    for linha in resp.get("data", []):
        d = dict(zip(campos, linha))
        idx = d["sensor_index"]
        meta = cad.get(idx, {})
        m, dif, ok = media_ab(d.get("pm2.5_cf_1_a"), d.get("pm2.5_cf_1_b"))
        lat, lon = d.get("latitude"), d.get("longitude")
        if lat is None and idx in posicoes:
            lat, lon = posicoes[idx]
        mun = meta.get("municipio") or (municipio_de(lon, lat) if lat is not None else None)
        if mun is None:
            continue  # fora de Mato Grosso
        reg = {
            "id": meta.get("id", f"pa-{idx}"), "tipo": "pa", "indice": idx,
            "nome": meta.get("nome", d.get("name") or f"Sensor {idx}"),
            "municipio": mun, "lat": lat, "lon": lon,
            "operador": meta.get("operador", "Comunidade"),
            "t": int(d.get("last_seen") or time.time()),
            "ur": d.get("humidity"), "ab": None if dif is None else round(dif, 1),
            "valores": {},
        }
        if m is not None and ok:
            v = epa_pm25(m, d.get("humidity"))
            v = ajuste_local(v, aj.get("inclinacao", 1.0), aj.get("intercepto", 0.0))
            reg["valores"]["MP2,5"] = round(v, 1)
        else:
            reg["qc"] = ("leitura fora da faixa do sensor (possível defeito)" if fora_da_faixa(d.get("pm2.5_cf_1_a"), d.get("pm2.5_cf_1_b"))
                         else "canais A e B discordam" if m is not None else "sem dado de MP2,5")
        saida.append(reg)
    print(f"PurpleAir: {len(saida)} sensores lidos")
    return saida


def historico_purpleair(cfg: dict, chave: str, cursores: dict, agora: int, get=None,
                        max_req: int = HIST_REQ_MAX, pausa: float = 1.0) -> tuple[dict, dict]:
    """Médias de 10 min de cada sensor desde o último ponto já buscado.

    cursores: {"indice": timestamp até onde já buscou}. Retorna ({id: [(t, MP2,5 corrigido)]},
    cursores novos). A última hora é sempre buscada de novo (a PurpleAir fecha as médias com atraso).
    """
    if get is None:
        import requests
        get = requests.get
    aj = cfg.get("ajuste_local", {})
    pontos, cur, n = {}, dict(cursores or {}), 0
    for s in cfg.get("purpleair", {}).get("sensores", []):
        idx, sid = s["indice"], s.get("id", f"pa-{s['indice']}")
        ini = max(int(cur.get(str(idx), 0)), agora - HIST_DIAS_MAX * 86400)
        while ini < agora - 600 and n < max_req:
            fim = min(ini + HIST_JANELA_DIAS * 86400, agora)
            r = get(f"https://api.purpleair.com/v1/sensors/{idx}/history",
                    params={"start_timestamp": ini, "end_timestamp": fim, "average": 10,
                            "fields": ",".join(CAMPOS_HIST)},
                    headers={"X-API-Key": chave.strip()}, timeout=60)
            n += 1
            if r.status_code != 200:
                try:
                    corpo = r.json()
                    motivo = f"{corpo.get('error')}: {corpo.get('description')}"
                except ValueError:
                    motivo = r.text[:200]
                print(f"Histórico {idx}: HTTP {r.status_code} - {motivo}")
                if r.status_code in (402, 403):
                    return pontos, cur  # sem pontos ou chave sem permissão: para tudo
                break
            d = r.json()
            campos = d.get("fields", [])
            for linha in d.get("data", []):
                x = dict(zip(campos, linha))
                m, _, ok = media_ab(x.get("pm2.5_cf_1_a"), x.get("pm2.5_cf_1_b"))
                if m is None or not ok or x.get("time_stamp") is None:
                    continue
                v = ajuste_local(epa_pm25(m, x.get("humidity")), aj.get("inclinacao", 1.0), aj.get("intercepto", 0.0))
                pontos.setdefault(sid, []).append((int(x["time_stamp"]), round(v, 1)))
            cur[str(idx)] = min(fim, agora - 3600)
            ini = fim
            if pausa:
                time.sleep(pausa)
    for sid in pontos:
        pontos[sid] = sorted(set(pontos[sid]))
    print(f"Histórico PurpleAir: {n} requisições, {sum(len(p) for p in pontos.values())} médias de 10 min")
    return pontos, cur


def ler_entradas(db, simulado: list | None, cfg: dict | None = None) -> list[dict]:
    """Estações locais (Thermo, AQMS06) enviadas pelo agente da estação.

    O cadastro (nome, município, posição, "validacao") vem de estacoes.json/estacoes_locais;
    estação em validação aparece no portal mas não entra no IQAr nem no boletim.
    """
    locais = (cfg or {}).get("estacoes_locais", {})
    if simulado is not None:
        return [{**{k: v for k, v in locais.get(d["id"], {}).items() if not k.startswith("_")}, **d} for d in simulado]
    if db is None:
        return []
    out = []
    for doc in db.collection("entrada").stream():
        d = doc.to_dict()
        d["id"] = doc.id
        if doc.id not in locais:
            print(f"Entrada {doc.id} ignorada: estação não cadastrada em estacoes_locais")
            continue
        d.update({k: v for k, v in locais[doc.id].items() if not k.startswith("_")})
        t = d.get("t")
        if hasattr(t, "timestamp"):
            d["t"] = int(t.timestamp())
        elif isinstance(t, str):
            d["t"] = int(datetime.fromisoformat(t).timestamp())
        out.append(d)
    print(f"Estações locais: {len(out)}")
    return out


# ---------------------------------------------------------------- cálculo
def atualizar_estado(anterior: dict | None, leituras: list[dict], agora: int, intervalo_min: int,
                     extras: dict | None = None) -> dict:
    est_ant = {e["id"]: e for e in (anterior or {}).get("estacoes", [])}
    limite = agora - JANELA_H * 3600
    estacoes = []
    vistos = set()
    for r in leituras:
        vistos.add(r["id"])
        e = est_ant.get(r["id"], {})
        serie = e.get("serie", {})
        for pol, v in r.get("valores", {}).items():
            s = serie.setdefault(pol, {"t": [], "v": []})
            if not s["t"] or r["t"] > s["t"][-1]:
                s["t"].append(r["t"])
                s["v"].append(v)
        hist = [(t, v) for t, v in (extras or {}).get(r["id"], []) if t >= limite]
        if hist:  # médias de 10 min do histórico substituem as leituras soltas do mesmo período
            s = serie.setdefault("MP2,5", {"t": [], "v": []})
            ult = hist[-1][0] + 600
            pares = dict(hist)
            for t, v in zip(s["t"], s["v"]):
                if t >= ult or t < hist[0][0]:
                    pares.setdefault(t, v)
            s["t"], s["v"] = [list(x) for x in zip(*sorted(pares.items()))]
        for pol in list(serie):  # corta a janela e tira valores impossíveis (defeito de sensor)
            s = serie[pol]
            if pol in ("MP2,5", "MP10"):
                ok = [i for i, v in enumerate(s["v"]) if v is None or 0 <= v <= 1000]
                s["t"], s["v"] = [s["t"][i] for i in ok], [s["v"][i] for i in ok]
            k = next((i for i, t in enumerate(s["t"]) if t >= limite), len(s["t"]))
            s["t"], s["v"] = s["t"][k:], s["v"][k:]
            if not s["t"]:
                del serie[pol]
        estacoes.append(_resumo(r, serie, agora, intervalo_min))
    # estação que sumiu da resposta continua listada como fora do ar
    for i, e in est_ant.items():
        if i not in vistos:
            e = dict(e)
            e["online"] = False
            estacoes.append(e)
    estacoes.sort(key=lambda e: (e["tipo"] == "pa", e["municipio"], e["nome"]))
    return {
        "versao": 1,
        "atualizado": datetime.fromtimestamp(agora, TZ_MT).isoformat(timespec="minutes"),
        "intervalo_min": intervalo_min,
        "estacoes": estacoes,
    }


def _resumo(r: dict, serie: dict, agora: int, intervalo_min: int) -> dict:
    medias, comp = {}, None
    for pol, s in serie.items():
        h = PERIODO_H.get(pol, 1)
        vals = [v for t, v in zip(s["t"], s["v"]) if t >= agora - h * 3600 and v is not None]
        if vals:
            medias[pol] = round(sum(vals) / len(vals), 2 if pol == "CO" else 1)
        if pol == "MP2,5":
            esperado = max(1, 24 * 60 // intervalo_min)
            n24 = sum(1 for t in s["t"] if t >= agora - 24 * 3600)
            comp = round(min(1.0, n24 / esperado), 2)
    iq, dom = iqar_estacao(medias)
    online = (agora - r["t"]) / 60 <= ONLINE_MIN
    return {
        "id": r["id"], "tipo": r.get("tipo", "pa"), "indice": r.get("indice"), "nome": r.get("nome", r["id"]),
        "municipio": r.get("municipio"), "lat": r.get("lat"), "lon": r.get("lon"),
        "operador": r.get("operador", ""), "online": online,
        "ultimo": datetime.fromtimestamp(r["t"], TZ_MT).isoformat(timespec="minutes"),
        "ultimo_valor": r.get("valores", {}), "medias": medias,
        "iqar": iq, "dominante": dom, "completude": comp,
        "representativo": comp is None or comp >= 0.75,
        "ab": r.get("ab"), "ur": r.get("ur"), "qc": r.get("qc"),
        "validacao": bool(r.get("validacao")),
        "serie": serie,
    }


def pontos_medicoes(leituras: list[dict]) -> dict:
    """Agrupa as leituras por dia local: {dia: {estacao: {cod: {HHMM: valor}}}}.

    A chave HHMM é o horário da própria leitura (arredondado para baixo em 10 min),
    então uma leitura repetida em duas coletas cai no mesmo lugar.
    """
    out: dict = {}
    for r in leituras:
        if not r.get("valores") or not r.get("t"):
            continue
        dt = datetime.fromtimestamp(r["t"], TZ_MT)
        hhmm = f"{dt.hour:02d}{dt.minute // 10 * 10:02d}"
        est = out.setdefault(dt.strftime("%Y-%m-%d"), {}).setdefault(r["id"], {})
        for pol, v in r["valores"].items():
            if v is not None and pol in COD:
                est.setdefault(COD[pol], {})[hhmm] = v
    return out


# ---------------------------------------------------------------- Firestore
def abrir_firestore():
    conteudo = os.environ.get("FIREBASE_SERVICE_ACCOUNT")
    if not conteudo:
        return None
    import firebase_admin
    from firebase_admin import credentials, firestore
    cred = credentials.Certificate(json.loads(conteudo))
    firebase_admin.initialize_app(cred)
    return firestore.client()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--simular", help="JSON com resposta PurpleAir e/ou entradas locais")
    ap.add_argument("--saida", help="grava o documento-resumo neste arquivo em vez do Firestore")
    ap.add_argument("--anterior", help="documento-resumo anterior (teste local)")
    ap.add_argument("--agora", type=int, help="timestamp fixo (teste)")
    a = ap.parse_args()

    cfg = carregar_config()
    intervalo = int(cfg.get("intervalo_min", 30))
    agora = a.agora or int(time.time())
    sim = json.loads(Path(a.simular).read_text(encoding="utf-8")) if a.simular else None

    db = None if a.saida else abrir_firestore()
    if db is None and not a.saida:
        print("ERRO: defina FIREBASE_SERVICE_ACCOUNT ou use --saida", file=sys.stderr)
        return 1

    if a.saida:
        anterior = json.loads(Path(a.anterior).read_text(encoding="utf-8")) if a.anterior else None
    else:
        snap = db.collection("portal").document("estado").get()
        anterior = snap.to_dict() if snap.exists else None
    posicoes = {e["indice"]: (e["lat"], e["lon"]) for e in (anterior or {}).get("estacoes", [])
                if e.get("indice") is not None and e.get("lat") is not None}

    erro_pa = None
    chave = os.environ.get("PURPLEAIR_API_KEY")
    try:
        leituras = ler_purpleair(cfg, chave, sim.get("purpleair") if sim else None, posicoes)
    except ErroPurpleAir as e:
        print(f"ERRO: {e}", file=sys.stderr)
        erro_pa, leituras = e, []
    # histórico de 10 min desde a última coleta (preenche as execuções que o GitHub pulou)
    extras, cursores_ref, cursores = {}, None, {}
    if chave and not sim and db is not None:
        cursores_ref = db.collection("portal").document("cursores")
        snap_c = cursores_ref.get()
        cursores = (snap_c.to_dict() or {}).get("purpleair", {}) if snap_c.exists else {}
        try:
            extras, cursores = historico_purpleair(cfg, chave, cursores, agora,
                                                   max_req=int(os.environ.get("QAR_HIST_REQ", HIST_REQ_MAX)))
        except Exception as e:  # o histórico é complemento: não derruba a coleta
            print(f"Histórico PurpleAir falhou: {e}", file=sys.stderr)
    leituras += ler_entradas(db, sim.get("entrada") if sim else None, cfg)
    if not leituras:
        print("Nenhuma fonte de dados disponível; nada publicado (o portal segue em modo demonstração).")
        return 1 if erro_pa else 0

    estado = atualizar_estado(anterior, leituras, agora, intervalo, extras)

    if a.saida:
        Path(a.saida).write_text(json.dumps(estado, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"Resumo gravado em {a.saida}")
        return 0

    db.collection("portal").document("estado").set(estado)
    # medições do dia: um documento por dia, todos os poluentes de cada estação por horário
    # (substitui historico/, que guardava só o MP2,5; o boletim ainda lê os dias antigos de lá)
    hist_leit = [{"id": sid, "t": t, "valores": {"MP2,5": v}} for sid, pts in extras.items() for t, v in pts]
    for dia, dados in pontos_medicoes(hist_leit + leituras).items():
        db.collection("medicoes").document(dia).set(dados, merge=True)
    if cursores_ref is not None:
        cursores_ref.set({"purpleair": cursores})
    print(f"Publicado: {len(estado['estacoes'])} estações, {sum(e['online'] for e in estado['estacoes'])} online")
    return 1 if erro_pa else 0  # falha visível no Actions, mas as estações locais já foram publicadas


if __name__ == "__main__":
    sys.exit(main())
