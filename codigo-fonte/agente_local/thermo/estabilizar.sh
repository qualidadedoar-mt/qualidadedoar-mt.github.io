#!/bin/bash
# Evita que a Thermo pare de gravar (rodar como root na BeagleBone, depois do instalar.sh).
#  1. Limpeza do panna.db (GridDBPurge) passa de horaria para diaria.
#  2. Instala o vigia do panna (reinicia a aquisicao se ficar 15 min sem leituras).
#  3. Exportacao CSV do MCLIMA (mclima-qar-export) passa de 1 em 1 min para 10 em 10 min.
# Tudo o que for alterado fica copiado em /home/grid/backups/estabilizar-<data>.
set -euo pipefail
[[ $(id -u) -eq 0 ]] || { echo "Execute como root."; exit 1; }
cd "$(dirname "$0")"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup="/home/grid/backups/estabilizar-$stamp"
mkdir -p "$backup"
cp -a /etc/cron.hourly "$backup/cron.hourly"
cp -a /etc/cron.daily "$backup/cron.daily"
[[ -d /etc/systemd/system/mclima-qar-export.timer.d ]] && cp -a /etc/systemd/system/mclima-qar-export.timer.d "$backup/" || true

if [[ -f /etc/cron.hourly/GridDBPurge ]]; then
  mv /etc/cron.hourly/GridDBPurge /etc/cron.daily/GridDBPurge
  echo "GridDBPurge: agora diario (/etc/cron.daily)"
fi

install -d -m 755 /usr/local/lib/qar-thermo
install -m 755 vigia-panna.sh /usr/local/lib/qar-thermo/vigia-panna.sh
install -m 644 vigia-panna.service /etc/systemd/system/vigia-panna.service
install -m 644 vigia-panna.timer /etc/systemd/system/vigia-panna.timer

if systemctl cat mclima-qar-export.timer >/dev/null 2>&1; then
  install -d -m 755 /etc/systemd/system/mclima-qar-export.timer.d
  printf '[Timer]\nOnUnitInactiveSec=\nOnUnitInactiveSec=10min\n' > /etc/systemd/system/mclima-qar-export.timer.d/intervalo.conf
  echo "mclima-qar-export: a cada 10 min"
fi
systemctl daemon-reload
systemctl restart mclima-qar-export.timer 2>/dev/null || true
systemctl enable --now vigia-panna.timer
sh /usr/local/lib/qar-thermo/vigia-panna.sh && echo "vigia: panna gravando normalmente"
systemctl list-timers --no-pager | grep -E 'vigia|mclima-qar|qar-thermo' || true
echo "Pronto. Backup: $backup"
