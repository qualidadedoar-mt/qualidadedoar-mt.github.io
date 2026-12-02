#!/bin/sh
# Vigia do panna (aquisicao da Thermo GM-5000).
# Se o panna.service esta ativo mas a ultima leitura do panna.db tem mais de 15 min,
# reinicia o panna (no maximo uma vez por hora). Motivo: quando a limpeza do banco
# (purge_db.sh) trava o panna.db, o panna recebe "database is locked" e para de gravar
# sem cair, como aconteceu em 18/11 e em 01/12/2026.
LIMITE=900
MARCA=/var/lib/qar-thermo/vigia-panna.ultimo
systemctl is-active --quiet panna.service || exit 0
ult=$(/usr/bin/python3 -c '
import sqlite3
c = sqlite3.connect("file:/home/grid/mnt/GridData/db/panna.db?mode=ro", uri=True, timeout=10)
r = c.execute("select timeRec from readings order by id desc limit 1").fetchone()
print(r[0] if r and r[0] else 0)
') || exit 0
agora=$(date +%s)
idade=$((agora - ult))
[ "$idade" -le "$LIMITE" ] && exit 0
if [ -f "$MARCA" ] && [ $((agora - $(cat "$MARCA"))) -lt 3600 ]; then
  logger -t vigia-panna "sem leituras ha ${idade}s; panna ja foi reiniciado ha menos de 1 h"
  exit 0
fi
mkdir -p /var/lib/qar-thermo
echo "$agora" > "$MARCA"
logger -t vigia-panna "sem leituras ha ${idade}s: reiniciando panna.service"
systemctl restart panna.service
