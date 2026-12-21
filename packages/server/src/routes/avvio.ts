import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db/client';
import { DISPOSITIVI, PASSI, registraPasso } from '../domain/avvio';

/** Passi dell'attivazione, anonimi: niente sessione, niente IP salvato, solo un contatore per giorno. */
const Corpo = z.object({ passo: z.enum(PASSI), dispositivo: z.enum(DISPOSITIVI) });

export async function avvioRoutes(app: FastifyInstance, opts: { db: Database }) {
  app.post('/v1/avvio', async (req, reply) => {
    const b = Corpo.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ errore: 'Richiesta non valida' });
    await registraPasso(opts.db, b.data.passo, b.data.dispositivo);
    return reply.code(204).send();
  });
}
