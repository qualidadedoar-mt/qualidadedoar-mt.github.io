import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from iqar import indice, nivel, iqar_estacao
from correcao import epa_pm25, media_ab
import coletar


def test_iqar_faixas():
    assert indice("MP2,5", 15) == 40
    assert indice("MP2,5", 16) == 42
    assert indice("MP2,5", 50) == 80
    assert indice("MP2,5", 300) == 400
    assert indice("MP2,5", 12.5) == 32      # 12,5 arredonda para 12 (par)
    assert indice("MP10", 100) == 80
    assert indice("CO", 9.05) == 43
    assert nivel(40) == 1 and nivel(41) == 2 and nivel(121) == 4 and nivel(250) == 5


def test_dominante():
    i, d = iqar_estacao({"MP2,5": 10, "O3": 140})
    assert d == "O3" and nivel(i) == 3


def test_epa_continua():
    for x in (30, 50, 210, 260):
        assert abs(epa_pm25(x - 1e-6, 50) - epa_pm25(x, 50)) < 0.01
    assert round(epa_pm25(20, 50), 2) == 11.92


def test_ab():
    assert media_ab(10, 11)[2] is True
    assert media_ab(10, 40)[2] is False
    assert media_ab(None, 12)[0] == 12
    assert media_ab(23000, 23100)[2] is False     # sensor com defeito (Poconé, nov/2026)
    assert media_ab(None, 1500)[2] is False


def test_municipio():
    assert coletar.municipio_de(-56.10, -15.60) == "Cuiabá"
    assert coletar.municipio_de(-49.0, -16.0) is None   # Goiás


def test_serie_acumula():
    cfg = coletar.carregar_config()
    est, t0 = None, 1_790_000_000
    for k in range(60):  # 30 h de coletas a cada 30 min
        t = t0 + k * 1800
        sim = {"fields": ["sensor_index", "name", "latitude", "longitude", "last_seen", "humidity", "pm2.5_cf_1_a", "pm2.5_cf_1_b"],
               "data": [[1001, "CPA", -15.56, -56.07, t, 60, 20, 21], [1002, "GO", -16.0, -49.0, t, 60, 20, 21]]}
        leit = coletar.ler_purpleair(cfg, None, sim)
        est = coletar.atualizar_estado(est, leit, t, 30)
        est = json.loads(json.dumps(est))  # ida e volta como no Firestore
    assert len(est["estacoes"]) == 1          # o sensor de Goiás é descartado
    e = est["estacoes"][0]
    assert e["municipio"] == "Cuiabá" and e["online"]
    assert e["completude"] == 1.0 and e["representativo"]
    assert len(e["serie"]["MP2,5"]["t"]) == 60
    assert e["iqar"] == indice("MP2,5", e["medias"]["MP2,5"])


def test_campos_economicos(monkeypatch):
    """Só pede posição enquanto algum sensor da lista não tem coordenada conhecida."""
    import requests
    cfg = coletar.carregar_config()
    pedidos = []

    class Resp:
        status_code = 200
        def __init__(self, campos):
            self.campos = campos
        def json(self):
            return {"fields": ["sensor_index"] + self.campos, "data": []}

    def falso_get(url, params, headers, timeout):
        pedidos.append(params["fields"].split(","))
        return Resp(params["fields"].split(","))

    monkeypatch.setattr(requests, "get", falso_get)
    coletar.ler_purpleair(cfg, "chave", None, {})
    assert "latitude" in pedidos[-1] and "name" not in pedidos[-1]
    todas = {s["indice"]: (-15.6, -56.1) for s in cfg["purpleair"]["sensores"]}
    coletar.ler_purpleair(cfg, "chave", None, todas)
    assert pedidos[-1] == coletar.CAMPOS_MEDIDA


def test_pontos_medicoes():
    # 2026-11-30 23:57 em Cuiabá (UTC-4) = 2026-12-01 03:57 UTC
    t = 1796097420
    leit = [{"id": "pa-x", "t": t, "valores": {"MP2,5": 12.3}},
            {"id": "thermo", "t": t + 300, "valores": {"MP10": 30.0, "O3": 50.0, "TVOC": 1}},
            {"id": "pa-y", "t": t, "valores": {}}]
    p = coletar.pontos_medicoes(leit)
    assert p == {"2026-11-30": {"pa-x": {"pm25": {"2350": 12.3}}},
                 "2026-12-01": {"thermo": {"pm10": {"0000": 30.0}, "o3": {"0000": 50.0}}}}


class _Resp:
    def __init__(self, dados, status=200):
        self.status_code, self._d = status, dados
    def json(self):
        return self._d


def test_historico_preenche_e_avanca_cursor():
    cfg = {"purpleair": {"sensores": [{"indice": 1, "id": "pa-a"}, {"indice": 2, "id": "pa-b"}]}}
    agora = 1_796_000_000
    pedidos = []

    def get(url, params, headers, timeout):
        pedidos.append((url, params["start_timestamp"], params["end_timestamp"]))
        ini = params["start_timestamp"] // 600 * 600 + 600
        linhas = [[t, 20.0, 21.0, 50] for t in range(ini, params["end_timestamp"], 600)]
        if "/2/" in url:
            linhas.append([ini, 10.0, 40.0, 50])  # canais discordam: descartado
        return _Resp({"fields": ["time_stamp", "pm2.5_cf_1_a", "pm2.5_cf_1_b", "humidity"], "data": linhas})

    cur0 = {"1": agora - 3 * 3600, "2": agora - 2 * 86400}
    pts, cur = coletar.historico_purpleair(cfg, "k", cur0, agora, get=get, pausa=0)
    assert len(pedidos) == 2
    assert len(pts["pa-a"]) == 18 and len(pts["pa-b"]) == 2 * 144
    assert all(t % 600 == 0 for t, _ in pts["pa-a"]) and pts["pa-a"][0][1] == round(coletar.epa_pm25(20.5, 50), 1)
    assert cur == {"1": agora - 3600, "2": agora - 3600}   # a última hora é buscada de novo
    # sensor novo, sem cursor: começa 59 dias atrás, em janelas de 14 dias, até o limite de requisições
    pedidos.clear()
    pts, cur = coletar.historico_purpleair(cfg, "k", {}, agora, get=get, pausa=0, max_req=6)
    assert len(pedidos) == 6 and pedidos[0][1] == agora - 59 * 86400
    assert cur["1"] == agora - 3600 and cur["2"] == agora - 59 * 86400 + 14 * 86400


def test_historico_completa_serie_e_media():
    cfg = coletar.carregar_config()
    s0 = cfg["purpleair"]["sensores"][0]
    agora = 1_796_000_000
    sim = {"fields": ["sensor_index", "last_seen", "humidity", "pm2.5_cf_1_a", "pm2.5_cf_1_b"],
           "data": [[s0["indice"], agora - 120, 50, 30, 30]]}
    leit = coletar.ler_purpleair(cfg, None, sim, {s0["indice"]: (-15.6, -56.1)})
    extras = {s0["id"]: [(t, 10.0) for t in range((agora - 86400) // 600 * 600, agora - 600, 600)]}
    est = coletar.atualizar_estado(None, leit, agora, 10, extras)
    e = next(x for x in est["estacoes"] if x["id"] == s0["id"])
    assert e["completude"] == 1.0 and e["representativo"]
    assert abs(e["medias"]["MP2,5"] - 10.0) < 0.2       # a média de 24 h vem do histórico
    assert e["serie"]["MP2,5"]["t"] == sorted(e["serie"]["MP2,5"]["t"])


def test_entrada_local_recebe_cadastro_e_validacao():
    cfg = coletar.carregar_config()
    agora = 1_796_000_000
    sim = [{"id": "thermo-ufmt", "t": agora - 300, "valores": {"MP2,5": 12.0, "SO2": 30.0}}]
    leit = coletar.ler_entradas(None, sim, cfg)
    assert leit[0]["municipio"] == "Cuiabá" and leit[0]["tipo"] == "thermo" and leit[0]["validacao"] is True
    est = coletar.atualizar_estado(None, leit, agora, 10)
    e = est["estacoes"][0]
    assert e["validacao"] is True and e["online"] and e["iqar"] is not None
