import datetime, json, os, sqlite3, sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import enviar_qar as E

T0 = 1796083200  # 2026-12-01 00:00 (rotulo); em Cuiaba isso e T0 + 4 h em UTC
U0 = T0 + 4 * 3600   # timeRec (UTC) de 2026-12-01 00:00 local


def banco(linhas):
    d = tempfile.mkdtemp()
    p = os.path.join(d, "panna.db")
    c = sqlite3.connect(p)
    c.execute("CREATE TABLE readings(id INTEGER PRIMARY KEY AUTOINCREMENT,co REAL,o3 REAL,no2 REAL,so2 REAL,no REAL,"
              "voc REAL,pm2p5 REAL,pm10 REAL,rh REAL,pressure REAL,sensorTemp REAL,timeRec INTEGER,alarms INTEGER,name TEXT)")
    c.executemany("INSERT INTO readings(co,o3,no2,so2,pm2p5,pm10,pressure,sensorTemp,timeRec,name) VALUES(?,?,?,?,?,?,?,?,?,?)", linhas)
    c.commit(); c.close()
    return p


def test_conversao_igual_ao_qar_antigo():
    vm = 0.08206 * (34.0 + 273.15) / (98.94 / 101.325)
    out = E.converter({"o3": 10.0, "no2": 20.0, "so2": 5.0, "co": 0.6, "pm2p5": 12.0, "pm10": 30.0,
                       "sensorTemp": 34.0, "pressure": 98.94})
    assert abs(out["o3"] - 10 * 48.00 / vm) < 1e-9 and abs(out["so2"] - 5 * 64.07 / vm) < 1e-9
    assert out["co"] == 0.6 and out["pm25"] == 12.0
    assert "pm25" not in E.converter({"pm2p5": 5000.0})      # valor impossivel descartado


def test_medias_10min_e_horario_local():
    linhas = [{"timeRec": U0 + 60 * k, "pm2p5": float(k), "co": 1.0, "sensorTemp": 25, "pressure": 101.325}
              for k in range(20)]
    m = E.medias_10min(linhas, minimo=3, fuso_h=4)     # timeRec em UTC -> blocos em hora local
    assert m["2026-12-01"]["pm25"] == {"0000": 4.5, "0010": 14.5}
    assert m["2026-12-01"]["co"]["0000"] == 1.0
    ult = E.ultimo_bloco(m, T0 + 1200)
    assert ult[0] == T0 + 600 and ult[1]["pm25"] == 14.5


class Resp:
    def __init__(self, st, d=None):
        self.status_code, self._d, self.text = st, d or {}, json.dumps(d or {})
    def json(self):
        return self._d


class HTTP:
    def __init__(self, perfil=None):
        self.chamadas, self.perfil = [], perfil
    def post(self, url, **kw):
        self.chamadas.append(("POST", url, kw))
        if "signUp" in url:
            return Resp(200, {"idToken": "id", "refreshToken": "rt", "localId": "uid1"})
        if "securetoken" in url:
            return Resp(200, {"id_token": "id", "user_id": "uid1"})
        return Resp(200, {})
    def get(self, url, **kw):
        self.chamadas.append(("GET", url, kw))
        if self.perfil is None:
            return Resp(404, {})
        return Resp(200, {"fields": {"status": {"stringValue": self.perfil[0]}, "role": {"stringValue": self.perfil[1]}}})
    def patch(self, url, **kw):
        self.chamadas.append(("PATCH", url, kw))
        return Resp(200, {})


def cfg_teste(db):
    c = dict(E.PADRAO)
    c.update(banco=db, credencial=os.path.join(tempfile.mkdtemp(), "cred", "credencial.json"))
    return c


def test_primeira_execucao_pede_liberacao_e_nao_envia():
    db = banco([(0.5, 0, 20, 5, 10, 20, 99, 30, U0 + 60 * k, "x") for k in range(30)])
    cfg = cfg_teste(db)
    h = HTTP(perfil=None)
    assert E.executar(cfg, http=h, agora=T0 + 4 * 3600 + 1800) == 0
    assert oct(os.stat(cfg["credencial"]).st_mode & 0o777) == "0o600"
    metodos = [(m, u.split("?")[0].rsplit("/", 1)[-1]) for m, u, _ in h.chamadas]
    assert ("POST", "accounts:signUp") in metodos and ("POST", "documents:commit") in metodos
    assert not any(m == "PATCH" for m, _ in metodos)
    w = [kw for m, u, kw in h.chamadas if u.endswith(":commit")][0]["json"]["writes"][0]
    assert w["update"]["fields"]["estacao"] == {"stringValue": "thermo-ufmt"} and w["currentDocument"] == {"exists": False}


def test_estacao_liberada_envia_dia_e_entrada():
    db = banco([(0.5, 0, 20, 5, 10, 20, 99, 30, U0 + 60 * k, "x") for k in range(30)])
    cfg = cfg_teste(db)
    E.executar(cfg, http=HTTP(None), agora=T0 + 4 * 3600 + 1800)   # cria credencial
    h = HTTP(perfil=("active", "estacao"))
    E.executar(cfg, http=h, agora=T0 + 4 * 3600 + 1800)
    assert any("securetoken" in u for _, u, _ in h.chamadas)          # renova, nao cria outro login
    p = [(u, kw["json"]) for m, u, kw in h.chamadas if m == "PATCH"]
    dia = [x for x in p if "/medicoes/2026-12-01" in x[0]][0]
    assert "updateMask.fieldPaths=%60thermo-ufmt%60" in dia[0]
    pm = dia[1]["fields"]["thermo-ufmt"]["mapValue"]["fields"]["pm25"]["mapValue"]["fields"]
    assert set(pm) == {"0000", "0010", "0020"}
    ent = [x for x in p if "/entrada/thermo-ufmt" in x[0]][0][1]["fields"]
    assert ent["t"] == {"integerValue": str(T0 + 4 * 3600 + 1200)}     # bloco 00h20 local = 04h20 UTC
    assert set(ent) == {"t", "valores", "n", "hostname", "atualizado"}
    assert "MP2,5" in ent["valores"]["mapValue"]["fields"]


def test_leitura_utc_real_cai_na_hora_local_certa():
    # 15:23 UTC de 01/12 (quando o panna voltou, 11:22 em Cuiaba) -> bloco 11h20 local
    m = E.medias_10min([{"timeRec": T0 + 15 * 3600 + 23 * 60 + k, "pm2p5": 5.0} for k in range(3)], 1, 4)
    assert list(m["2026-12-01"]["pm25"]) == ["1120"]
    # 02:16 UTC de 02/12 -> 22h10 de 01/12 em Cuiaba
    m = E.medias_10min([{"timeRec": T0 + 26 * 3600 + 16 * 60, "pm2p5": 5.0}], 1, 4)
    assert list(m) == ["2026-12-01"] and list(m["2026-12-01"]["pm25"]) == ["2210"]


def test_carga_do_historico_limpa_dias_sem_dados():
    db = banco([(0.5, 0, 20, 5, 10, 20, 99, 30, U0 + 60 * k, "x") for k in range(30)])
    cfg = cfg_teste(db)
    E.executar(cfg, http=HTTP(None), agora=U0 + 1800)
    h = HTTP(perfil=("active", "estacao"))
    E.executar(cfg, desde="2026-11-29", http=h, agora=U0 + 1800)
    p = [(u, kw["json"]) for m, u, kw in h.chamadas if m == "PATCH"]
    limpos = sorted(u.split("/medicoes/")[1][:10] for u, j in p if "currentDocument.exists=true" in u)
    assert limpos == ["2026-11-29", "2026-11-30"]
    assert all(j == {"fields": {}} for u, j in p if "currentDocument.exists=true" in u)
    assert any("/medicoes/2026-12-01?" in u and "currentDocument" not in u for u, _ in p)
