import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import boletim as B
from iqar import indice


def dia_cheio(valor_por_hora, passo=10):
    """{HHMM: v} com leituras a cada `passo` min; valor_por_hora(h) dá o valor."""
    return {f"{h:02d}{m:02d}": valor_por_hora(h) for h in range(24) for m in range(0, 60, passo)}


def test_horarias_e_lacunas():
    pts = {"0000": 10, "0010": 20, "0150": 5, "2350": 8}
    h = B.horarias(pts)
    assert h[0] == 15 and h[1] == 5 and h[23] == 8 and h[2] is None


def test_mp25_media24_e_indice():
    hoje = {"pa-1": {"pm25": dia_cheio(lambda h: 20.0)}}
    b = B.montar_boletim("2026-11-29", hoje, {}, {"pa-1": {"nome": "X", "municipio": "Cuiabá"}})
    e = b["estacoes"][0]
    p = e["poluentes"]["pm25"]
    assert p["conc"] == 20.0 and p["horas"] == 24 and p["representativo"]
    assert e["iqar"] == indice("MP2,5", 20) and e["determinante"] == "pm25"
    assert b["municipios"]["Cuiabá"]["iqar"] == e["iqar"]
    # sem o dia anterior, a móvel de 24 h só fecha a partir das 17h (18 horas na janela)
    assert p["movel"][16] is None and p["movel"][17] == 20.0
    assert b["numero"] == "333/2026"


def test_dia_incompleto_sem_indice():
    hoje = {"pa-1": {"pm25": {f"{h:02d}00": 30 for h in range(10)}}}
    b = B.montar_boletim("2026-11-29", hoje, {}, {"pa-1": {"municipio": "Cuiabá"}})
    e = b["estacoes"][0]
    assert e["iqar"] is None and e["poluentes"]["pm25"]["horas"] == 10
    assert b["estado"]["municipios"] == 0 and b["estado"]["pior"] is None


def test_determinante_ozonio_movel8_atravessa_meia_noite():
    # O3 alto no fim de ontem e começo de hoje; MP2,5 baixo
    ontem = {"thermo": {"o3": dia_cheio(lambda h: 150.0 if h >= 20 else 40.0)}}
    hoje = {"thermo": {"o3": dia_cheio(lambda h: 150.0 if h < 4 else 40.0),
                       "pm25": dia_cheio(lambda h: 8.0),
                       "no2": dia_cheio(lambda h: 250.0 if h == 7 else 30.0)}}
    b = B.montar_boletim("2026-11-29", hoje, ontem, {"thermo": {"municipio": "Cuiabá", "tipo": "thermo"}})
    e = b["estacoes"][0]
    o3 = e["poluentes"]["o3"]
    assert o3["tipo"] == "movel8" and o3["conc"] == 150.0      # janela 20h–03h toda em 150
    assert e["poluentes"]["no2"]["conc"] == 250.0               # máxima horária
    assert e["determinante"] == "o3" and e["iqar"] == indice("O3", 150)
    m = b["municipios"]["Cuiabá"]
    assert m["indices"]["pm25"] == indice("MP2,5", 8) and m["indices"]["no2"] == indice("NO2", 250)


def test_pior_estacao_define_municipio_e_resumo():
    meta = {"a": {"municipio": "Cuiabá"}, "b": {"municipio": "Cuiabá"}, "c": {"municipio": "Poconé"}}
    hoje = {"a": {"pm25": dia_cheio(lambda h: 10.0)}, "b": {"pm25": dia_cheio(lambda h: 60.0)},
            "c": {"pm25": dia_cheio(lambda h: 30.0)}}
    b = B.montar_boletim("2026-09-12", hoje, {}, meta)
    assert b["municipios"]["Cuiabá"]["estacao"] == "b" and b["municipios"]["Cuiabá"]["nivel"] == 3
    assert b["estado"]["pior"]["nome"] == "Cuiabá" and b["estado"]["contagem"] == {"1": 0, "2": 1, "3": 1, "4": 0, "5": 0}
    r = B.resumo_dia(b)
    assert r["municipio"] == "Cuiabá" and r["mun"]["Poconé"] == {"i": indice("MP2,5", 30), "n": 2, "d": "pm25", "r": True}
    assert r["est"]["c"] == {"i": indice("MP2,5", 30), "pm25": 30.0}


def test_normalizar_junta_historico_antigo():
    hist = {"pa-1": {"0000": 5, "0010": 7}}
    med = {"pa-1": {"pm25": {"0010": 9}, "pm10": {"0000": 20}}}
    n = B.normalizar(med, hist)
    assert n == {"pa-1": {"pm25": {"0000": 5, "0010": 9}, "pm10": {"0000": 20}}}


def test_dia_parcial_movel_nao_projeta():
    # ontem com O3 alto à noite; hoje só até as 13h com O3 baixo
    ontem = {"t": {"o3": dia_cheio(lambda h: 180.0 if h >= 18 else 40.0)}}
    hoje = {"t": {"o3": {f"{h:02d}00": 40.0 for h in range(14)}}}
    p = B.calcular_poluente("o3", ontem["t"]["o3"], hoje["t"]["o3"])
    assert all(v is None for v in p["movel"][14:])
    assert p["conc"] == p["max_movel"]


def test_valor_impossivel_ignorado():
    hoje = {"pa": {"pm25": dia_cheio(lambda h: 23000.0 if h < 6 else 12.0)}}
    b = B.montar_boletim("2026-11-30", hoje, {}, {"pa": {"municipio": "Poconé"}})
    p = b["estacoes"][0]["poluentes"]["pm25"]
    assert p["horas"] == 18 and p["conc"] == 12.0


def test_estacao_em_validacao_fora_do_municipio():
    meta = {"pa": {"municipio": "Cuiabá"}, "th": {"municipio": "Cuiabá", "tipo": "thermo", "validacao": True}}
    hoje = {"pa": {"pm25": dia_cheio(lambda h: 10.0)}, "th": {"so2": dia_cheio(lambda h: 180.0)}}
    b = B.montar_boletim("2026-12-01", hoje, {}, meta)
    assert b["municipios"]["Cuiabá"]["estacao"] == "pa" and b["municipios"]["Cuiabá"]["nivel"] == 1
    th = next(e for e in b["estacoes"] if e["id"] == "th")
    assert th["validacao"] and th["iqar"] is not None      # calculado, mas não conta
    assert B.resumo_dia(b)["est"]["th"]["so2"] == 180.0
