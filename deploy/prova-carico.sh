#!/usr/bin/env bash
# Prova di carico prima del lancio: da lanciare dal Mac (non dal server), durante la prova generale.
# Simula visitatori sulla landing page e sull'app per 2 minuti, poi stampa quante richieste al secondo
# ha retto il server e quanto ha impiegato a rispondere.
# Uso: bash deploy/prova-carico.sh            (indirizzi di produzione)
#      SITO=https://memoriae.ch APP=https://app.memoriae.ch bash deploy/prova-carico.sh
# Con l'anteprima ancora attiva, le pagine chiedono nome e password: la prova usa i file statici
# (/assets) e l'API (/v1/stato), che sono già esclusi dalla password.
set -euo pipefail
SITO="${SITO:-https://memoriae.ch}"
APP="${APP:-https://app.memoriae.ch}"
DURATA="${DURATA:-60}"

echo "1/3 Landing page: 200 visitatori insieme per ${DURATA}s"
npx --yes autocannon@7.15.0 -c 200 -d "$DURATA" "$SITO/" | tail -n 12

echo "2/3 App: 100 visitatori insieme che aprono l'app per ${DURATA}s"
npx --yes autocannon@7.15.0 -c 100 -d "$DURATA" "$APP/v1/stato" | tail -n 12

echo "3/3 Fatto. Valori buoni: latenza media sotto i 300 ms e nessun errore (Non-2xx = 0)."
echo "Intanto, sul server, 'sudo docker stats' mostra quanto processore e memoria sono stati usati."
