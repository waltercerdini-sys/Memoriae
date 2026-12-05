#!/usr/bin/env bash
# Copia dei backup fuori dal server: sull'object storage (Swift) del Public Cloud Infomaniak, cifrata.
#
#   bash deploy/backup-esterno.sh configura   una volta: chiede le credenziali e la frase di cifratura
#   bash deploy/backup-esterno.sh invia       copia i backup locali (lo fa da solo backup.sh, ogni notte)
#   bash deploy/backup-esterno.sh prova       scarica l'ultimo backup, lo decifra e controlla che sia integro
#
# Le credenziali restano solo in ~/.config/rclone/rclone.conf (leggibile solo dall'utente).
# La frase di cifratura va conservata sulle due chiavette, insieme alla chiave della custodia:
# senza, la copia esterna non si può leggere (nemmeno da Infomaniak, ed è proprio lo scopo).
set -euo pipefail
cd /opt/memoriae/deploy
LOCALE=dati/backup
CONTENITORE=memoriae-backup
REMOTO=memoriae-cifrato:
GIORNI=60

serve_rclone() {
  if ! command -v rclone >/dev/null; then
    echo "Installo rclone…"
    sudo apt-get update -qq && sudo apt-get install -y -qq rclone
  fi
}

case "${1:-}" in
  configura)
    serve_rclone
    echo
    echo "Dati del Public Cloud (li trovi in Horizon › Accesso API, o nel file «OpenStack RC»):"
    read -rp "  Indirizzo di autenticazione [https://api.pub1.infomaniak.cloud/identity/v3]: " AUTH
    AUTH=${AUTH:-https://api.pub1.infomaniak.cloud/identity/v3}
    read -rp "  Regione [dc3-a]: " REGIONE
    REGIONE=${REGIONE:-dc3-a}
    read -rp "  Nome del progetto (PCP-…): " PROGETTO
    read -rp "  Utente OpenStack (PCU-…): " UTENTE
    read -rsp "  Password dell'utente OpenStack (non si vede mentre scrivi): " CHIAVE; echo
    echo
    echo "Frase di cifratura dei backup esterni: almeno 5 parole. Scrivila subito sulle due chiavette."
    read -rsp "  Frase: " FRASE; echo
    read -rsp "  Ripeti la frase: " FRASE2; echo
    if [ "$FRASE" != "$FRASE2" ] || [ ${#FRASE} -lt 20 ]; then
      echo "Le due frasi non coincidono, o la frase è troppo corta (almeno 20 caratteri). Riprova."; exit 1
    fi
    rclone config create memoriae-swift swift \
      auth "$AUTH" auth_version 3 user "$UTENTE" key "$CHIAVE" domain default \
      tenant "$PROGETTO" tenant_domain default region "$REGIONE" --non-interactive >/dev/null
    rclone config create memoriae-cifrato crypt \
      remote "memoriae-swift:$CONTENITORE" password "$FRASE" filename_encryption standard --non-interactive --obscure >/dev/null
    chmod 600 ~/.config/rclone/rclone.conf
    unset CHIAVE FRASE FRASE2
    echo
    echo "Provo il collegamento…"
    rclone mkdir "memoriae-swift:$CONTENITORE"
    echo "prova $(date)" | rclone rcat "${REMOTO}prova-collegamento.txt"
    rclone cat "${REMOTO}prova-collegamento.txt" >/dev/null
    rclone deletefile "${REMOTO}prova-collegamento.txt"
    echo "✓ Collegamento riuscito: il contenitore «$CONTENITORE» è pronto. Ora: bash deploy/backup-esterno.sh invia"
    ;;

  invia)
    if ! rclone listremotes 2>/dev/null | grep -q '^memoriae-cifrato:$'; then
      echo "$(date '+%d.%m.%Y %H:%M') backup esterno non configurato (bash deploy/backup-esterno.sh configura)"; exit 0
    fi
    rclone copy "$LOCALE" "$REMOTO" --include 'database_*.sql.gz' --include 'file_*.tar.gz' --transfers 2 --retries 5
    rclone delete "$REMOTO" --min-age "${GIORNI}d" --include 'database_*.sql.gz' --include 'file_*.tar.gz'
    echo "$(date '+%d.%m.%Y %H:%M') backup esterno aggiornato: $(rclone size "$REMOTO" --json | sed -E 's/.*"count":([0-9]+).*"bytes":([0-9]+).*/\1 file, \2 byte/')"
    ;;

  prova)
    ULTIMO_DB=$(rclone lsf "$REMOTO" --include 'database_*.sql.gz' | sort | tail -1)
    ULTIMI_FILE=$(rclone lsf "$REMOTO" --include 'file_*.tar.gz' | sort | tail -1)
    [ -n "$ULTIMO_DB" ] || { echo "Nessun backup sull'object storage."; exit 1; }
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    echo "Scarico e decifro $ULTIMO_DB e $ULTIMI_FILE…"
    rclone copy "$REMOTO$ULTIMO_DB" "$TMP"
    [ -n "$ULTIMI_FILE" ] && rclone copy "$REMOTO$ULTIMI_FILE" "$TMP"
    gzip -t "$TMP/$ULTIMO_DB"
    TABELLE=$(zcat "$TMP/$ULTIMO_DB" | grep -c '^CREATE TABLE' || true)
    UTENTI=$(zcat "$TMP/$ULTIMO_DB" | awk '/^COPY public.users /{f=1;next} /^\\\./{f=0} f' | wc -l)
    echo "✓ Database integro: $TABELLE tabelle, $UTENTI utenti."
    if [ -n "$ULTIMI_FILE" ]; then
      N=$(tar -tzf "$TMP/$ULTIMI_FILE" | wc -l)
      echo "✓ Archivio dei file cifrati integro: $N elementi."
    fi
    echo "La copia esterna si può ripristinare."
    ;;

  *)
    sed -n '2,10p' "$0"; exit 1 ;;
esac
