import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Pagamenti: MEMORIAE non tocca mai carte o conti. Manda l'utente alla pagina del fornitore
 * (TWINT o carta) e riceve dal fornitore un avviso firmato quando qualcosa cambia.
 */
export type Plan = 'essenziale' | 'famiglia';
/** Piano salvato nell'abbonamento: uno dei piani annuali oppure «a vita» (pagamento unico). */
export type PianoSalvato = Plan | 'vita';

/** Prezzi annui in franchi (ipotesi del dossier, da validare con notai e fiduciarie). */
export const PLANS: Record<Plan, { nome: string; chfAnno: number; descrizione: string }> = {
  essenziale: { nome: 'Essenziale', chfAnno: 59, descrizione: '1 persona: inventario, volontà, persone di fiducia, controllo periodico' },
  famiglia: { nome: 'Famiglia', chfAnno: 99, descrizione: '2 adulti, ognuno con la sua cassaforte: tutto l\'Essenziale' },
};

/** MEMORIAE a vita: un solo pagamento, nessuna scadenza, una Carta MEMORIAE inclusa. Prezzi IVA inclusa. */
export const PIANO_VITA = {
  nome: 'A vita',
  chf: 899,
  descrizione: '1 persona: tutto l\'Essenziale, senza scadenza e senza rinnovi, con una Carta MEMORIAE inclusa',
};
/** Data lontana che rappresenta «nessuna scadenza» nel campo «pagato fino al». */
export const VITA_FINO_AL = new Date('2999-12-31T00:00:00Z');

export interface VitaCheckoutRequest {
  userId: string;
  email: string;
  customerId: string | null;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutRequest {
  userId: string;
  email: string;
  plan: Plan;
  customerId: string | null;
  successUrl: string;
  cancelUrl: string;
  /** Pagamento durante la prova: il primo addebito avviene alla fine della prova. */
  trialEnd?: Date | null;
  /** Chi paga, se non è l'intestatario (una persona di fiducia che rinnova per lui). */
  payerUserId?: string | null;
}

/** Prezzo di una Carta MEMORIAE (NFC), in franchi: venduta a parte, anche come regalo. */
export const PREZZO_CARTA_CHF = 29;

export interface CardCheckoutRequest {
  orderId: string;
  userId: string;
  email: string;
  quantity: number;
  successUrl: string;
  cancelUrl: string;
}

/** MEMORIAE in regalo: un anno del piano Essenziale, pagato una volta da chi regala. */
export interface GiftCheckoutRequest {
  orderId: string;
  email: string;
  quantity: number;
  chfCadauno: number;
  successUrl: string;
  cancelUrl: string;
}

export interface IndirizzoSpedizione {
  nome: string;
  /** Presso (c/o), per esempio una casa per anziani o un parente. */
  presso?: string | null;
  riga1: string;
  riga2?: string | null;
  cap: string;
  citta: string;
  paese: string;
}

/** Evento del fornitore, già verificato e tradotto nel linguaggio di MEMORIAE. */
export type PaymentEvent =
  | {
      id: string;
      kind: 'abbonamento';
      userId: string | null;
      customerId: string;
      subscriptionId: string;
      plan: Plan | null;
      status: 'attivo' | 'in-ritardo' | 'annullato';
      paidUntil: Date | null;
      cancelAtPeriodEnd: boolean;
    }
  | { id: string; kind: 'checkout-completato'; userId: string; customerId: string; subscriptionId: string | null; plan: Plan | null }
  | { id: string; kind: 'pagamento-fallito'; customerId: string }
  | { id: string; kind: 'carte-pagate'; orderId: string; spedizione: IndirizzoSpedizione | null }
  | { id: string; kind: 'regali-pagati'; orderId: string }
  | { id: string; kind: 'vita-pagata'; userId: string; customerId: string | null; spedizione: IndirizzoSpedizione | null }
  | { id: string; kind: 'ignorato'; type: string };

export interface PaymentProvider {
  readonly name: 'prova' | 'stripe' | 'in-arrivo';
  createCheckout(req: CheckoutRequest): Promise<{ url: string }>;
  /** Pagamento unico per le carte NFC, con l'indirizzo di spedizione chiesto dal fornitore. */
  createCardCheckout(req: CardCheckoutRequest): Promise<{ url: string }>;
  /** Pagamento unico per i regali (codici da un anno), anche per chi non ha una cassaforte. */
  createGiftCheckout(req: GiftCheckoutRequest): Promise<{ url: string }>;
  /** Pagamento unico per MEMORIAE a vita, con l'indirizzo per spedire la Carta inclusa. */
  createVitaCheckout(req: VitaCheckoutRequest): Promise<{ url: string }>;
  /** Chiude subito un abbonamento annuale (chi passa a vita non paga più rinnovi). */
  cancelSubscription(subscriptionId: string): Promise<void>;
  /** Pagina del fornitore per cambiare metodo di pagamento, scaricare ricevute o disdire. */
  createPortal(customerId: string, returnUrl: string): Promise<{ url: string }>;
  /** Verifica la firma e traduce l'evento. Lancia un errore se la firma non è valida. */
  parseWebhook(rawBody: string, signature: string | undefined): Promise<PaymentEvent>;
}

// ---------------------------------------------------------------------------
// Stripe (TWINT, carte). Chiamate dirette all'API REST, senza librerie aggiuntive.
// ---------------------------------------------------------------------------

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  prices: Record<Plan, string>;
  /** Aliquota IVA 8,1% «inclusa nel prezzo», creata nel pannello Stripe (txr_…): va su ogni fattura. */
  taxRateId?: string;
  /** Piè di pagina delle fatture dei pagamenti unici (ragione sociale e numero IVA). */
  invoiceFooter?: string;
  /** Tolleranza sull'orario della firma, in secondi. */
  toleranceSeconds?: number;
  fetchFn?: typeof fetch;
}

function form(params: Record<string, string | number | boolean | undefined>): string {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) body.append(k, String(v));
  return body.toString();
}

const STRIPE_STATUS: Record<string, 'attivo' | 'in-ritardo' | 'annullato'> = {
  active: 'attivo',
  trialing: 'attivo',
  past_due: 'in-ritardo',
  unpaid: 'in-ritardo',
  incomplete: 'in-ritardo',
  canceled: 'annullato',
  incomplete_expired: 'annullato',
  paused: 'annullato',
};

/** Verifica la firma «Stripe-Signature» (t=…, v1=…) come da documentazione Stripe. */
export function verifyStripeSignature(rawBody: string, header: string | undefined, secret: string, toleranceSeconds = 300, now = Date.now()): void {
  if (!header) throw new Error('Firma mancante');
  const parts = header.split(',').map((p) => p.split('=') as [string, string]);
  const t = parts.find(([k]) => k === 't')?.[1];
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || signatures.length === 0) throw new Error('Firma non valida');
  if (Math.abs(now / 1000 - Number(t)) > toleranceSeconds) throw new Error('Firma scaduta');
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const ok = signatures.some((s) => {
    const got = Buffer.from(s, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  if (!ok) throw new Error('Firma non valida');
}

/** Indirizzo di spedizione (e «presso») raccolto dalla pagina di pagamento di Stripe. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function spedizioneDa(o: Record<string, any>): IndirizzoSpedizione | null {
  const sd = o.collected_information?.shipping_details ?? o.shipping_details ?? null;
  const a = sd?.address;
  if (!a) return null;
  return {
    nome: String(sd.name ?? ''),
    presso: (o.custom_fields as { key: string; text?: { value?: string | null } }[] | undefined)?.find((f) => f.key === 'presso')?.text?.value ?? null,
    riga1: String(a.line1 ?? ''),
    riga2: a.line2 ?? null,
    cap: String(a.postal_code ?? ''),
    citta: String(a.city ?? ''),
    paese: String(a.country ?? ''),
  };
}

export class StripeProvider implements PaymentProvider {
  readonly name = 'stripe' as const;
  private readonly fetchFn: typeof fetch;
  constructor(private readonly cfg: StripeConfig) {
    this.fetchFn = cfg.fetchFn ?? fetch;
  }

  private async post<T>(path: string, params: Record<string, string | number | boolean | undefined>): Promise<T> {
    const res = await this.fetchFn(`https://api.stripe.com/v1/${path}`, {
      method: 'POST',
      // Versione dell'API con TWINT anche per gli abbonamenti (pagamenti ricorrenti).
      headers: { authorization: `Bearer ${this.cfg.secretKey}`, 'content-type': 'application/x-www-form-urlencoded', 'stripe-version': '2026-05-27.dahlia' },
      body: form(params),
    });
    const data = (await res.json()) as T & { error?: { message?: string } };
    if (!res.ok) throw new Error(`Stripe: ${data.error?.message ?? res.status}`);
    return data;
  }

  /**
   * Fatturazione, uguale per ogni pagamento: nome e indirizzo obbligatori, IVA 8,1% inclusa sulla riga,
   * e per i pagamenti unici una fattura vera (gli abbonamenti la ricevono sempre da Stripe).
   */
  private fatturazione(mode: 'payment' | 'subscription', customerId: string | null, email: string) {
    return {
      billing_address_collection: 'required',
      ...(this.cfg.taxRateId ? { 'line_items[0][tax_rates][0]': this.cfg.taxRateId } : {}),
      ...(customerId
        ? { customer: customerId, 'customer_update[name]': 'auto', 'customer_update[address]': 'auto' }
        : { customer_email: email, ...(mode === 'payment' ? { customer_creation: 'always' } : {}) }),
      ...(mode === 'payment'
        ? { 'invoice_creation[enabled]': 'true', ...(this.cfg.invoiceFooter ? { 'invoice_creation[invoice_data][footer]': this.cfg.invoiceFooter } : {}) }
        : {}),
    };
  }

  async cancelSubscription(subscriptionId: string) {
    const res = await this.fetchFn(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${this.cfg.secretKey}`, 'stripe-version': '2026-05-27.dahlia' },
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(`Stripe: ${data.error?.message ?? res.status}`);
    }
  }

  async createCheckout(req: CheckoutRequest) {
    const s = await this.post<{ url: string }>('checkout/sessions', {
      mode: 'subscription',
      'line_items[0][price]': this.cfg.prices[req.plan],
      'line_items[0][quantity]': 1,
      // TWINT e carte: l'elenco preciso si decide nel pannello Stripe (metodi di pagamento attivi).
      client_reference_id: req.userId,
      ...this.fatturazione('subscription', req.customerId, req.email),
      'metadata[userId]': req.userId,
      'metadata[piano]': req.plan,
      'subscription_data[metadata][userId]': req.userId,
      'subscription_data[metadata][piano]': req.plan,
      // Stripe accetta la fine della prova solo se mancano almeno 48 ore; altrimenti si paga subito.
      ...(req.trialEnd && req.trialEnd.getTime() - Date.now() > 49 * 3600 * 1000
        ? { 'subscription_data[trial_end]': Math.floor(req.trialEnd.getTime() / 1000) }
        : {}),
      ...(req.payerUserId ? { 'metadata[pagatoDa]': req.payerUserId } : {}),
      locale: 'it',
      success_url: req.successUrl,
      cancel_url: req.cancelUrl,
    });
    return { url: s.url };
  }

  async createCardCheckout(req: CardCheckoutRequest) {
    const s = await this.post<{ url: string }>('checkout/sessions', {
      mode: 'payment',
      'line_items[0][price_data][currency]': 'chf',
      'line_items[0][price_data][unit_amount]': PREZZO_CARTA_CHF * 100,
      'line_items[0][price_data][product_data][name]': 'Carta MEMORIAE',
      'line_items[0][quantity]': req.quantity,
      // Spedizione solo in Svizzera e Liechtenstein; l'indirizzo può essere di chi riceve il regalo.
      'shipping_address_collection[allowed_countries][0]': 'CH',
      'shipping_address_collection[allowed_countries][1]': 'LI',
      // «Presso» (c/o): chi vive in una casa per anziani o da parenti riceve la carta lì.
      'custom_fields[0][key]': 'presso',
      'custom_fields[0][label][type]': 'custom',
      'custom_fields[0][label][custom]': 'Presso (c/o), facoltativo',
      'custom_fields[0][type]': 'text',
      'custom_fields[0][optional]': 'true',
      client_reference_id: req.userId,
      ...this.fatturazione('payment', null, req.email),
      'metadata[ordineCarte]': req.orderId,
      locale: 'it',
      success_url: req.successUrl,
      cancel_url: req.cancelUrl,
    });
    return { url: s.url };
  }

  async createGiftCheckout(req: GiftCheckoutRequest) {
    const s = await this.post<{ url: string }>('checkout/sessions', {
      mode: 'payment',
      'line_items[0][price_data][currency]': 'chf',
      'line_items[0][price_data][unit_amount]': req.chfCadauno * 100,
      'line_items[0][price_data][product_data][name]': 'MEMORIAE in regalo – un anno, piano Essenziale',
      'line_items[0][quantity]': req.quantity,
      ...this.fatturazione('payment', null, req.email),
      'metadata[regalo]': req.orderId,
      locale: 'it',
      success_url: req.successUrl,
      cancel_url: req.cancelUrl,
    });
    return { url: s.url };
  }

  async createVitaCheckout(req: VitaCheckoutRequest) {
    const s = await this.post<{ url: string }>('checkout/sessions', {
      mode: 'payment',
      'line_items[0][price_data][currency]': 'chf',
      'line_items[0][price_data][unit_amount]': PIANO_VITA.chf * 100,
      'line_items[0][price_data][product_data][name]': 'MEMORIAE a vita – senza scadenza, Carta MEMORIAE inclusa',
      'line_items[0][quantity]': 1,
      ...this.fatturazione('payment', req.customerId, req.email),
      // La Carta inclusa: spedizione in Svizzera e Liechtenstein, anche «presso» (c/o).
      'shipping_address_collection[allowed_countries][0]': 'CH',
      'shipping_address_collection[allowed_countries][1]': 'LI',
      'custom_fields[0][key]': 'presso',
      'custom_fields[0][label][type]': 'custom',
      'custom_fields[0][label][custom]': 'Presso (c/o), facoltativo',
      'custom_fields[0][type]': 'text',
      'custom_fields[0][optional]': 'true',
      client_reference_id: req.userId,
      'metadata[vita]': req.userId,
      locale: 'it',
      success_url: req.successUrl,
      cancel_url: req.cancelUrl,
    });
    return { url: s.url };
  }

  async createPortal(customerId: string, returnUrl: string) {
    const s = await this.post<{ url: string }>('billing_portal/sessions', { customer: customerId, return_url: returnUrl, locale: 'it' });
    return { url: s.url };
  }

  async parseWebhook(rawBody: string, signature: string | undefined): Promise<PaymentEvent> {
    verifyStripeSignature(rawBody, signature, this.cfg.webhookSecret, this.cfg.toleranceSeconds);
    const ev = JSON.parse(rawBody) as { id: string; type: string; data: { object: Record<string, unknown> } };
    const o = ev.data.object as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const plan = (p: unknown): Plan | null => (p === 'essenziale' || p === 'famiglia' ? p : null);
    switch (ev.type) {
      case 'checkout.session.completed':
        if (o.metadata?.regalo) return { id: ev.id, kind: 'regali-pagati', orderId: String(o.metadata.regalo) };
        if (o.metadata?.vita) {
          return { id: ev.id, kind: 'vita-pagata', userId: String(o.metadata.vita), customerId: o.customer ? String(o.customer) : null, spedizione: spedizioneDa(o) };
        }
        if (o.metadata?.ordineCarte) return { id: ev.id, kind: 'carte-pagate', orderId: String(o.metadata.ordineCarte), spedizione: spedizioneDa(o) };
        return {
          id: ev.id,
          kind: 'checkout-completato',
          userId: String(o.client_reference_id ?? o.metadata?.userId ?? ''),
          customerId: String(o.customer),
          subscriptionId: o.subscription ? String(o.subscription) : null,
          plan: plan(o.metadata?.piano),
        };
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        // Nelle versioni recenti dell'API la fine del periodo sta sulle singole voci.
        const end = o.current_period_end ?? o.items?.data?.[0]?.current_period_end;
        return {
          id: ev.id,
          kind: 'abbonamento',
          userId: o.metadata?.userId ?? null,
          customerId: String(o.customer),
          subscriptionId: String(o.id),
          plan: plan(o.metadata?.piano),
          status: ev.type === 'customer.subscription.deleted' ? 'annullato' : (STRIPE_STATUS[String(o.status)] ?? 'in-ritardo'),
          paidUntil: typeof end === 'number' ? new Date(end * 1000) : null,
          cancelAtPeriodEnd: !!o.cancel_at_period_end,
        };
      }
      case 'invoice.payment_failed':
        return { id: ev.id, kind: 'pagamento-fallito', customerId: String(o.customer) };
      default:
        return { id: ev.id, kind: 'ignorato', type: ev.type };
    }
  }
}

// ---------------------------------------------------------------------------
// Prova (solo sviluppo): una pagina dell'app imita quella di TWINT, nessun denaro si muove.
// ---------------------------------------------------------------------------

/** Frase mostrata quando i pagamenti non sono ancora aperti. */
export const PAGAMENTI_IN_ARRIVO = 'I pagamenti saranno disponibili a breve. Intanto MEMORIAE si usa gratis, con tutte le funzioni.';

/**
 * Produzione prima dell'attivazione del fornitore: nessun pagamento, né vero né finto.
 * Le rotte controllano `name` e rispondono prima di creare ordini; qui si lancia solo per sicurezza.
 */
export class PagamentiInArrivo implements PaymentProvider {
  readonly name = 'in-arrivo' as const;
  private no(): never {
    throw Object.assign(new Error(PAGAMENTI_IN_ARRIVO), { statusCode: 503 });
  }
  async createCheckout(): Promise<{ url: string }> {
    return this.no();
  }
  async createCardCheckout(): Promise<{ url: string }> {
    return this.no();
  }
  async createGiftCheckout(): Promise<{ url: string }> {
    return this.no();
  }
  async createVitaCheckout(): Promise<{ url: string }> {
    return this.no();
  }
  async cancelSubscription() {}
  async createPortal(): Promise<{ url: string }> {
    return this.no();
  }
  async parseWebhook(): Promise<PaymentEvent> {
    return this.no();
  }
}

export class TrialProvider implements PaymentProvider {
  readonly name = 'prova' as const;
  constructor(
    private readonly createTrialCheckout: (req: { userId: string; plan: PianoSalvato; payerUserId?: string | null }) => Promise<string>,
    private readonly appOrigin: string,
  ) {}

  async createCheckout(req: CheckoutRequest) {
    const id = await this.createTrialCheckout(req);
    return { url: `${this.appOrigin}/?pagamento=${id}` };
  }

  /** In prova l'app mostra una pagina che chiede l'indirizzo, come farebbe Stripe. */
  async createCardCheckout(req: CardCheckoutRequest) {
    return { url: `${this.appOrigin}/?ordine-carte=${req.orderId}` };
  }

  /** In prova la pagina del regalo mostra un pulsante «Paga (prova)». */
  async createGiftCheckout(req: GiftCheckoutRequest) {
    return { url: `${this.appOrigin}/regala?prova=${req.orderId}` };
  }

  /** In prova: la stessa pagina finta dei pagamenti, poi l'indirizzo per la Carta inclusa. */
  async createVitaCheckout(req: VitaCheckoutRequest) {
    const id = await this.createTrialCheckout({ userId: req.userId, plan: 'vita' });
    return { url: `${this.appOrigin}/?pagamento=${id}` };
  }

  async cancelSubscription() {
    // In prova non c'è nessun abbonamento vero da chiudere.
  }

  async createPortal(_customerId: string, returnUrl: string) {
    return { url: `${returnUrl}${returnUrl.includes('?') ? '&' : '?'}portale=prova` };
  }

  async parseWebhook(): Promise<PaymentEvent> {
    throw new Error('In prova non arrivano avvisi dal fornitore');
  }
}
