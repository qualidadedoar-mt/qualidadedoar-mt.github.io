#!/bin/bash
# Instala o envio da Thermo GM-5000 para o QAR (rodar como root na BeagleBone).
# Nao altera o banco, o panna, o senddata.py nem o envio ao QAR antigo.
set -euo pipefail
[[ $(id -u) -eq 0 ]] || { echo "Execute como root."; exit 1; }
cd "$(dirname "$0")"
estacao="${1:-thermo-ufmt}"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
backup="/home/grid/backups/qar-thermo-install-$stamp"
mkdir -p "$backup"
for f in /usr/local/lib/qar-thermo/enviar_qar.py /etc/qar-thermo/config.json \
         /etc/systemd/system/qar-thermo.service /etc/systemd/system/qar-thermo.timer; do
  [[ -e "$f" ]] && cp -p "$f" "$backup/" || true
done
python3 -m py_compile enviar_qar.py
install -d -m 755 /usr/local/lib/qar-thermo /etc/qar-thermo
install -d -m 700 /var/lib/qar-thermo
install -m 755 enviar_qar.py /usr/local/lib/qar-thermo/enviar_qar.py
if [[ ! -f /etc/qar-thermo/config.json ]]; then
  printf '{\n  "estacao": "%s"\n}\n' "$estacao" > /etc/qar-thermo/config.json
  chmod 644 /etc/qar-thermo/config.json
fi
install -m 644 qar-thermo.service /etc/systemd/system/qar-thermo.service
install -m 644 qar-thermo.timer /etc/systemd/system/qar-thermo.timer
systemctl daemon-reload
echo "== Teste sem envio"
python3 /usr/local/lib/qar-thermo/enviar_qar.py --teste
echo "== Primeiro contato com o QAR (cria o pedido de liberacao)"
python3 /usr/local/lib/qar-thermo/enviar_qar.py || true
systemctl enable --now qar-thermo.timer
systemctl list-timers qar-thermo.timer --no-pager | head -3
echo "Pronto. Backup do que existia: $backup"
