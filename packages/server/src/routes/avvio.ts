import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db/client';
import { DISPOSITIVI, PASSI, registraPasso } from '../domain/avvio';
import { PAGINE, dispositivoValido, provenienzaValida, registraVisita } from '../domain/visite';

/** Passi dell'attivazione, anonimi: niente sessione, niente IP salvato, solo un contatore per giorno. */
const Corpo = z.object({ passo: z.enum(PASSI), dispositivo: z.enum(DISPOSITIVI) });

export async function avvioRoutes(app: FastifyInstance, opts: { db: Database }) {
  app.post('/v1/avvio', async (req, reply) => {
    const b = Corpo.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ errore: 'Richiesta non valida' });
    await registraPasso(opts.db, b.data.passo, b.data.dispositivo);
    return reply.code(204).send();
  });

  // Visite al sito memoriae.ch: arrivano con navigator.sendBeacon (testo semplice, da un altro dominio),
  // quindi il corpo è una stringa JSON. Nessuna risposta utile, nessun cookie.
  const Visita = z.object({ tipo: z.enum(['ingresso', 'pagina']), pagina: z.enum(PAGINE), da: z.unknown().optional(), dispositivo: z.unknown().optional() });
  app.post('/v1/visita', { bodyLimit: 1024 }, async (req, reply) => {
    let corpo: unknown = req.body;
    if (typeof corpo === 'string') {
      try {
        corpo = JSON.parse(corpo);
      } catch {
        return reply.code(400).send();
      }
    }
    const b = Visita.safeParse(corpo);
    if (!b.success) return reply.code(400).send();
    await registraVisita(opts.db, b.data.tipo, b.data.pagina, provenienzaValida(b.data.da), dispositivoValido(b.data.dispositivo));
    return reply.code(204).send();
  });
}
