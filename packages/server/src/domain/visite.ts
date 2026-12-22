import { gte, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { siteVisits } from '../db/schema';
import { DISPOSITIVI, type Dispositivo } from './avvio';

/**
 * Visite al sito memoriae.ch, anonime: servono a capire se la radio e gli altri canali portano gente
 * sul sito, anche quando poi nessuno si iscrive.
 */
const DAY = 24 * 3600 * 1000;

export const PAGINE = ['home', 'inizia', 'professionisti', 'regalo', 'privacy', 'condizioni', 'note-legali', 'guida-pdf'] as const;
export type Pagina = (typeof PAGINE)[number];
export type Tipo = 'ingresso' | 'pagina';

/** Provenienza: «diretto» (indirizzo scritto a mano: radio, passaparola), un motore di ricerca, un social, oppure la sigla ?da=. */
export function provenienzaValida(s: unknown): string {
  if (typeof s !== 'string') return 'diretto';
  const v = s.toLowerCase();
  return /^[a-z0-9-]{1,40}$/.test(v) ? v : 'diretto';
}

function oraSvizzera(d: Date): { giorno: string; ora: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { giorno: `${p.year}-${p.month}-${p.day}`, ora: Number(p.hour) };
}

export async function registraVisita(db: Database, tipo: Tipo, pagina: Pagina, provenienza: string, dispositivo: Dispositivo, now = new Date()) {
  const { giorno, ora } = oraSvizzera(now);
  await db
    .insert(siteVisits)
    .values({ day: giorno, hour: ora, kind: tipo, page: pagina, source: provenienza, device: dispositivo, n: 1 })
    .onConflictDoUpdate({
      target: [siteVisits.day, siteVisits.hour, siteVisits.kind, siteVisits.page, siteVisits.source, siteVisits.device],
      set: { n: sql`${siteVisits.n} + 1` },
    });
}

export interface StatoVisite {
  giorni: number;
  /** Per giorno, dal più recente: visite (ingressi) e pagine viste. */
  perGiorno: { giorno: string; visite: number; pagine: number }[];
  /** Visite per provenienza, dalla più frequente. */
  perProvenienza: { provenienza: string; visite: number }[];
  /** Pagine viste per pagina. */
  perPagina: { pagina: string; viste: number }[];
  /** Visite per fascia oraria (ora svizzera), 0–23. */
  perOra: number[];
  /** Visite per dispositivo. */
  perDispositivo: { dispositivo: string; visite: number }[];
  visite: number;
  pagine: number;
}

export async function statoVisite(db: Database, now = new Date(), giorni = 7): Promise<StatoVisite> {
  const dal = oraSvizzera(new Date(now.getTime() - (giorni - 1) * DAY)).giorno;
  const righe = await db.select().from(siteVisits).where(gte(siteVisits.day, dal));
  const giorno = new Map<string, { visite: number; pagine: number }>();
  const prov = new Map<string, number>();
  const pag = new Map<string, number>();
  const disp = new Map<string, number>();
  const perOra = Array.from({ length: 24 }, () => 0);
  let visite = 0;
  let pagine = 0;
  for (let i = 0; i < giorni; i++) giorno.set(oraSvizzera(new Date(now.getTime() - i * DAY)).giorno, { visite: 0, pagine: 0 });
  for (const r of righe) {
    const g = giorno.get(r.day) ?? { visite: 0, pagine: 0 };
    if (r.kind === 'ingresso') {
      g.visite += r.n;
      visite += r.n;
      prov.set(r.source, (prov.get(r.source) ?? 0) + r.n);
      disp.set(r.device, (disp.get(r.device) ?? 0) + r.n);
      if (r.hour >= 0 && r.hour < 24) perOra[r.hour] = (perOra[r.hour] ?? 0) + r.n;
    } else {
      g.pagine += r.n;
      pagine += r.n;
      pag.set(r.page, (pag.get(r.page) ?? 0) + r.n);
    }
    giorno.set(r.day, g);
  }
  const ordina = <T extends { [k: string]: string | number }>(m: Map<string, number>, k: string, v: string) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).map(([a, n]) => ({ [k]: a, [v]: n }) as unknown as T);
  return {
    giorni,
    perGiorno: [...giorno.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([g, x]) => ({ giorno: g, ...x })),
    perProvenienza: ordina(prov, 'provenienza', 'visite'),
    perPagina: ordina(pag, 'pagina', 'viste'),
    perOra,
    perDispositivo: ordina(disp, 'dispositivo', 'visite'),
    visite,
    pagine,
  };
}

export const dispositivoValido = (s: unknown): Dispositivo =>
  typeof s === 'string' && (DISPOSITIVI as readonly string[]).includes(s) ? (s as Dispositivo) : 'altro';
