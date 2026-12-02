#!/usr/bin/env python3
"""Envia ao QAR (Firestore) as medias de 10 minutos de uma estacao Thermo GM-5000.

Roda na propria BeagleBone (Debian 9, Python 3.5). Le o banco panna.db SOMENTE PARA LEITURA
e nao mexe no senddata.py nem no envio ao QAR antigo.

- Unidades do GM-5000: CO em ppm; O3, NO2 e SO2 em ppb (convertidos para ug/m3 com a
  temperatura e a pressao medidas, como no QAR antigo); MP2,5 e MP10 em ug/m3.
- timeRec e o instante real em UTC (epoch). As medias sao agrupadas em hora local de Cuiaba
  (UTC - fuso_h), que e a hora usada pelo portal.
- Autenticacao: login anonimo do Firebase. A credencial (refresh token) e criada na primeira
  execucao e fica so em /var/lib/qar-thermo/credencial.json (600). O administrador libera a
  estacao na pagina Equipe do portal; ate la o script so registra o pedido e sai.

Uso:
  enviar_qar.py                       # envia hoje e ontem (rotina do timer, a cada 10 min)
  enviar_qar.py --desde 2026-10-15    # carga do historico a partir dessa data
  enviar_qar.py --teste               # calcula e mostra, sem enviar
"""
import argparse
import datetime
import json
import os
import socket
import sqlite3
import sys
import time

CONFIG = os.environ.get("QAR_THERMO_CONFIG", "/etc/qar-thermo/config.json")
PADRAO = {
    "api_key": "AIzaSyCVnu10g7jvTsEd2tEZk1hxFb9oWCoe9cQ",   # chave publica do app web (nao e segredo)
    "projeto": "qualidadedoar-mt",
    "estacao": "thermo-ufmt",
    "banco": "/home/grid/mnt/GridData/db/panna.db",
    "credencial": "/var/lib/qar-thermo/credencial.json",
    "fuso_h": 4,
    "dias": 2,
    "min_leituras_10min": 3,
}
MASSA_MOLAR = {"o3": 48.00, "no2": 46.01, "so2": 64.07}
COLUNA = {"pm25": "pm2p5", "pm10": "pm10", "o3": "o3", "no2": "no2", "so2": "so2", "co": "co"}
MAX_VALIDO = {"pm25": 1000, "pm10": 2000, "o3": 2000, "no2": 5000, "so2": 5000, "co": 100}
NOME_POL = {"pm25": "MP2,5", "pm10": "MP10", "o3": "O3", "no2": "NO2", "so2": "SO2", "co": "CO"}


def log(**kw):
    kw["hora"] = datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
    print(json.dumps(kw, ensure_ascii=False, sort_keys=True))
    sys.stdout.flush()


def carregar_config(caminho=CONFIG):
    cfg = dict(PADRAO)
    if os.path.isfile(caminho):
        with open(caminho) as f:
            cfg.update(json.load(f))
    return cfg


# ------------------------------------------------------------------ calculo (sem rede)
def volume_molar(temp_c, press_kpa):
    """L/mol nas condicoes medidas; 24,45 (25 C, 1 atm) se faltar temperatura ou pressao."""
    try:
        t, p = float(temp_c), float(press_kpa)
    except (TypeError, ValueError):
        return 24.45
    if not (-40 < t < 80 and 50 < p < 120):
        return 24.45
    return 0.08206 * (t + 273.15) / (p / 101.325)


def converter(linha):
    """Linha do banco -> {cod: valor} nas unidades do IQAr (ug/m3; CO em ppm)."""
    vm = volume_molar(linha.get("sensorTemp"), linha.get("pressure"))
    out = {}
    for cod, col in COLUNA.items():
        v = linha.get(col)
        if v is None:
            continue
        try:
            v = float(v)
        except (TypeError, ValueError):
            continue
        if cod in MASSA_MOLAR:
            v = v * MASSA_MOLAR[cod] / vm
        if 0 <= v <= MAX_VALIDO[cod]:
            out[cod] = v
    return out


def medias_10min(linhas, minimo=3, fuso_h=0):
    """linhas: dicts com timeRec (UTC) -> {dia: {cod: {HHMM: media}}} em hora local (UTC - fuso_h)."""
    soma, n = {}, {}
    for linha in linhas:
        t = linha.get("timeRec")
        if t is None:
            continue
        inicio = (int(t) - int(fuso_h * 3600)) // 600 * 600   # inicio do bloco em hora local
        for cod, v in converter(linha).items():
            k = (inicio, cod)
            soma[k] = soma.get(k, 0.0) + v
            n[k] = n.get(k, 0) + 1
    out = {}
    for (inicio, cod), s in soma.items():
        if n[(inicio, cod)] < minimo:
            continue
        dt = datetime.datetime.utcfromtimestamp(inicio)
        dia, hhmm = dt.strftime("%Y-%m-%d"), dt.strftime("%H%M")
        casas = 3 if cod == "co" else 2
        out.setdefault(dia, {}).setdefault(cod, {})[hhmm] = round(s / n[(inicio, cod)], casas)
    return out


def ultimo_bloco(medias, agora_local):
    """Ultimo bloco de 10 min ja fechado: (inicio_local, {cod: valor})."""
    melhor = None
    for dia, pols in medias.items():
        for cod, pts in pols.items():
            for hhmm, v in pts.items():
                ini = int((datetime.datetime.strptime(dia + hhmm, "%Y-%m-%d%H%M")
                           - datetime.datetime(1970, 1, 1)).total_seconds())
                if ini + 600 > agora_local:
                    continue
                if melhor is None or ini > melhor[0]:
                    melhor = (ini, {})
                if ini == melhor[0]:
                    melhor[1][cod] = v
    return melhor


def ler_banco(caminho, desde_local):
    uri = "file:" + caminho + "?mode=ro"
    con = sqlite3.connect(uri, uri=True, timeout=10)
    try:
        con.execute("PRAGMA query_only=ON")
        con.row_factory = sqlite3.Row
        cols = "timeRec," + ",".join(sorted(set(COLUNA.values()))) + ",sensorTemp,pressure"
        cur = con.execute("SELECT " + cols + " FROM readings WHERE timeRec >= ? ORDER BY timeRec", (int(desde_local),))
        return [dict(r) for r in cur]
    finally:
        con.close()


# ------------------------------------------------------------------ Firestore (REST)
def valor(v):
    if isinstance(v, bool):
        return {"booleanValue": v}
    if isinstance(v, int):
        return {"integerValue": str(v)}
    if isinstance(v, float):
        return {"doubleValue": v}
    if isinstance(v, dict):
        return {"mapValue": {"fields": {k: valor(x) for k, x in v.items()}}}
    if v is None:
        return {"nullValue": None}
    return {"stringValue": str(v)}


class Firestore(object):
    def __init__(self, cfg, http=None):
        if http is None:
            import requests
            http = requests.Session()
        self.cfg, self.http = cfg, http
        self.base = "https://firestore.googleapis.com/v1/projects/%s/databases/(default)/documents" % cfg["projeto"]
        self.token, self.uid = None, None

    def _ok(self, r, o_que):
        if r.status_code >= 300:
            try:
                msg = r.json().get("error", {}).get("message", "")
            except ValueError:
                msg = r.text[:200]
            raise RuntimeError("%s: HTTP %s %s" % (o_que, r.status_code, msg))
        return r.json() if r.text else {}

    def autenticar(self):
        caminho, key = self.cfg["credencial"], self.cfg["api_key"]
        novo = False
        if os.path.isfile(caminho):
            with open(caminho) as f:
                cred = json.load(f)
            r = self.http.post("https://securetoken.googleapis.com/v1/token?key=" + key,
                               data={"grant_type": "refresh_token", "refresh_token": cred["refresh_token"]},
                               timeout=(10, 60))
            d = self._ok(r, "renovar login")
            self.token, self.uid = d["id_token"], d["user_id"]
        else:
            r = self.http.post("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + key,
                               json={"returnSecureToken": True}, timeout=(10, 60))
            d = self._ok(r, "login anonimo")
            self.token, self.uid = d["idToken"], d["localId"]
            pasta = os.path.dirname(caminho)
            if pasta and not os.path.isdir(pasta):
                os.makedirs(pasta, 0o700)
            fd = os.open(caminho, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                json.dump({"refresh_token": d["refreshToken"], "uid": self.uid}, f)
            novo = True
        return novo

    def _h(self):
        return {"Authorization": "Bearer " + self.token}

    def situacao(self):
        """Perfil da estacao em users/{uid}; cria o pedido de liberacao se nao existir."""
        r = self.http.get(self.base + "/users/" + self.uid, headers=self._h(), timeout=(10, 60))
        if r.status_code == 404:
            nome = self.base.split("/v1/")[1] + "/users/" + self.uid
            campos = {"estacao": valor(self.cfg["estacao"]), "hostname": valor(socket.gethostname()),
                      "status": valor("pending"), "role": valor("leitor")}
            corpo = {"writes": [{"update": {"name": nome, "fields": campos},
                                 "currentDocument": {"exists": False},
                                 "updateTransforms": [{"fieldPath": "criado", "setToServerValue": "REQUEST_TIME"}]}]}
            self._ok(self.http.post(self.base.replace("/documents", "/documents:commit"), json=corpo,
                                    headers=self._h(), timeout=(10, 60)), "pedir liberacao")
            return "pending", "leitor"
        d = self._ok(r, "ler perfil").get("fields", {})
        return d.get("status", {}).get("stringValue"), d.get("role", {}).get("stringValue")

    def gravar_dia(self, dia, dados):
        campo = self.cfg["estacao"]
        url = self.base + "/medicoes/" + dia + "?updateMask.fieldPaths=%60" + campo + "%60"
        corpo = {"fields": {campo: valor(dados)}}
        self._ok(self.http.patch(url, json=corpo, headers=self._h(), timeout=(10, 120)), "gravar " + dia)

    def limpar_dia(self, dia):
        """Remove o campo da estacao em medicoes/{dia}, se o documento existir."""
        campo = self.cfg["estacao"]
        url = (self.base + "/medicoes/" + dia + "?updateMask.fieldPaths=%60" + campo + "%60"
               + "&currentDocument.exists=true")
        r = self.http.patch(url, json={"fields": {}}, headers=self._h(), timeout=(10, 60))
        if r.status_code != 404:
            self._ok(r, "limpar " + dia)

    def gravar_entrada(self, t_utc, valores, n):
        corpo = {"fields": {"t": valor(int(t_utc)), "valores": valor(valores), "n": valor(int(n)),
                            "hostname": valor(socket.gethostname()),
                            "atualizado": valor(datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"))}}
        url = self.base + "/entrada/" + self.cfg["estacao"]
        self._ok(self.http.patch(url, json=corpo, headers=self._h(), timeout=(10, 60)), "gravar entrada")


# ------------------------------------------------------------------ principal
def executar(cfg, desde=None, teste=False, http=None, agora=None):
    agora = time.time() if agora is None else agora
    agora_local = agora - cfg["fuso_h"] * 3600
    if desde:
        inicio = (datetime.datetime.strptime(desde, "%Y-%m-%d") - datetime.datetime(1970, 1, 1)).total_seconds()
    else:
        hoje = datetime.datetime.utcfromtimestamp(agora_local).date()
        inicio = (datetime.datetime.combine(hoje - datetime.timedelta(days=cfg["dias"] - 1), datetime.time())
                  - datetime.datetime(1970, 1, 1)).total_seconds()
    fuso_s = cfg["fuso_h"] * 3600
    linhas = ler_banco(cfg["banco"], inicio + fuso_s)   # inicio e meia-noite local; timeRec e UTC
    # leituras com data no futuro (relogio errado) nao entram
    linhas = [l for l in linhas if l.get("timeRec") is not None and l["timeRec"] <= agora + 600]
    med = medias_10min(linhas, cfg["min_leituras_10min"], cfg["fuso_h"])
    ult = ultimo_bloco(med, agora_local)
    resumo = {"leituras": len(linhas), "dias": sorted(med), "ultimo_local": None}
    if ult:
        resumo["ultimo_local"] = datetime.datetime.utcfromtimestamp(ult[0]).strftime("%Y-%m-%d %H:%M")
    if teste:
        resumo["amostra"] = {d: {c: len(p) for c, p in med[d].items()} for d in sorted(med)[-2:]}
        resumo["ultimo"] = ult[1] if ult else None
        log(evento="teste", **resumo)
        return 0
    fs = Firestore(cfg, http)
    novo = fs.autenticar()
    status, papel = fs.situacao()
    if status != "active" or papel != "estacao":
        log(evento="aguardando_liberacao", uid=fs.uid, estacao=cfg["estacao"], novo=novo,
            aviso="Libere este equipamento na pagina Equipe do portal QAR.")
        return 0
    for dia in sorted(med):
        fs.gravar_dia(dia, med[dia])
    if desde:   # na carga do historico, apaga dias da faixa que ficaram sem dados
        d = datetime.datetime.strptime(desde, "%Y-%m-%d").date()
        hoje = datetime.datetime.utcfromtimestamp(agora_local).date()
        limpos = 0
        while d <= hoje:
            if d.isoformat() not in med:
                fs.limpar_dia(d.isoformat())
                limpos += 1
            d += datetime.timedelta(days=1)
        resumo["dias_limpos"] = limpos
    if ult and ult[0] + cfg["fuso_h"] * 3600 >= agora - 3 * 3600:
        valores = {NOME_POL[c]: v for c, v in ult[1].items()}
        fs.gravar_entrada(ult[0] + cfg["fuso_h"] * 3600, valores, len(linhas))
    log(evento="enviado", uid=fs.uid, **resumo)
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--desde", help="AAAA-MM-DD: reenviar a partir desta data (carga do historico)")
    ap.add_argument("--teste", action="store_true", help="so calcula e mostra, sem enviar")
    a = ap.parse_args()
    try:
        return executar(carregar_config(), a.desde, a.teste)
    except Exception as e:  # o timer tenta de novo em 10 min
        log(evento="erro", tipo=type(e).__name__, detalhe=str(e)[:300])
        return 1


if __name__ == "__main__":
    sys.exit(main())
