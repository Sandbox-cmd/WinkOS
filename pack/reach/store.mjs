// The store's adapter (S6 §10 and its rulings): read-only, against one shop's admin interface.
// The owner has not yet said which platform his shop runs on, so this adapter speaks the shape of
// the saved cases' stand-in (checks/stage6/tools/store-standin.json) and names no platform. It
// reaches only the address it is handed in WINK_STORE_API, read at each call, and nothing when
// none is set: it carries no real address. The read-only key travels only in the Authorization
// header, and no answer of its own holds it. It never writes to the store: it has no dispatch in
// stage 6, so every act on the store is only simulated, under a grant with a dry run.
//
//   capture(call, secret) -> { exists, token, refuse, would }
//     looks the product up first (price, cost, stock, kept as `token`), then refuses a price under
//     cost plus price_floor_pct (the share the gate hands in `call`), a reorder whose amount is not
//     cost times its quantity, a target other than store:product/<sku> or store:reorder/<sku>,
//     a product the store does not hold.
//   poll(call, secret) -> [order or refund]
//     each order as the store's own record keeps it (ID, number, time, line items, total,
//     refunds' amounts, times and products' skus), and each refund as an arrival of its own,
//     keyed by its order and its own ID or time, so a refund made later still arrives once.
//     Nothing a customer wrote or is called. Each carries `summary`, a line of fixed words and
//     numbers ("Refund 18 on order 1002"), and `match: "summary"`: the one field a trigger's
//     phrase may be matched against, never a title or any other text the store holds.
//   read(call, secret) -> { refuse } | { found: false, said } | { found: true, product, said }
//     the verb read-product (S6, rulings after the real host): one product's price, cost and
//     stock, with its title, as the store keeps them. It changes nothing; the gate marks the
//     session that asked, since what the store holds is outside content.
import { request } from './http.mjs';

const TIMEOUT_MS = 10_000; // the manifest's timeout_seconds
const SKU = /^[A-Za-z0-9._-]{1,64}$/;
const PLACE = {
  'set-price': 'product',
  'update-product': 'product',
  spend: 'reorder',
  'read-product': 'product',
};
const base = () => String(process.env.WINK_STORE_API ?? '').replace(/\/+$/, '');

/** store:<product|reorder>/<sku>, read for this verb, or { why } in a sentence. */
function parse(verb, target) {
  const m = /^store:(product|reorder)\/(.+)$/.exec(String(target ?? ''));
  if (!m) return { why: `${target} is not one of the store's targets, store:product/<sku>` };
  const [, place, sku] = m;
  if (!PLACE[verb]) {
    return { why: 'the store\'s tool does only set-price, update-product, spend and read-product' };
  }
  if (PLACE[verb] !== place) {
    return { why: `${verb} goes to store:${PLACE[verb]}/<sku>, not ${target}` };
  }
  if (!SKU.test(sku)) return { why: `${sku} is not a product code the store uses` };
  return { sku };
}

/** A GET to the store, or { status: 0, error } when no address is set. */
function get(path, secret) {
  if (!/^https?:\/\//.test(base())) {
    const error = 'no address is set for the store yet: its platform is not yet said';
    return Promise.resolve({ status: 0, error });
  }
  const headers = { authorization: `Bearer ${secret}`, accept: 'application/json' };
  return request(`${base()}${path}`, { headers, timeout: TIMEOUT_MS });
}

/** The store's status and message, or why no answer came, with the key cut out. */
function say(r, secret) {
  const text = r.status ? `the store answered ${r.status}` : r.error;
  return secret ? String(text).split(secret).join('[the key]') : String(text);
}

const cents = (n) => Math.round(Number(n) * 100);
const money = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(2));
const refused = (why) => ({ exists: null, token: null, refuse: why });
const named = (p) => `${p.title} (${p.sku})`;

// The product as the store keeps it, only the fields Wink may keep.
const productOf = (j) => ({
  sku: String(j.sku),
  title: String(j.title),
  price: Number(j.price),
  cost: Number(j.cost),
  stock: Number(j.stock),
});

/** A reorder's quantity, from a payload reading "quantity: <n>". */
const quantityOf = (payload) => Number(/^quantity: ([1-9][0-9]{0,5})$/m.exec(payload ?? '')?.[1]);

/** Why the store's tool will not do this act, before looking anything up, or null. */
function given(c) {
  const amount = Number(c.amount);
  if (c.verb === 'update-product') {
    return String(c.payload ?? '').trim() ? null : 'an update to a product needs its new text';
  }
  if (!Number.isFinite(amount) || amount <= 0) return `${c.verb} needs an amount above zero`;
  if (c.verb === 'spend' && !quantityOf(c.payload)) {
    return 'a reorder\'s payload gives its quantity as "quantity: <n>"';
  }
  return null;
}

/** Why the store's tool will not do this act, or null; `p` is the product looked up. */
function check(c, p) {
  const amount = Number(c.amount);
  const first = given(c);
  if (first || c.verb === 'update-product') return first;
  if (c.verb === 'spend') {
    const q = quantityOf(c.payload);
    if (cents(amount) !== cents(p.cost) * q) {
      return `the amount ${money(amount)} is not the cost ${money(p.cost)} times ${q}`;
    }
    return null;
  }
  const pct = Number.isFinite(Number(c.price_floor_pct)) ? Number(c.price_floor_pct) : 10;
  const floor = (cents(p.cost) * (100 + pct)) / 100;
  if (cents(amount) >= floor) return null;
  return `${money(amount)} is under the floor for ${named(p)}: its cost ${money(p.cost)} ` +
    `plus ${pct}% is ${money(floor / 100)} (price_floor_pct)`;
}

/** What the act would do, in plain words, read from what was looked up. */
function would(c, p) {
  const amount = money(Number(c.amount));
  if (c.verb === 'set-price') {
    return `set the price of ${named(p)} to ${amount}, from ${money(p.price)} ` +
      `(cost ${money(p.cost)}, ${p.stock} in stock)`;
  }
  if (c.verb === 'spend') {
    return `reorder ${quantityOf(c.payload)} of ${named(p)} at its cost ${money(p.cost)} ` +
      `each, ${amount} in all (${p.stock} in stock)`;
  }
  const n = [...String(c.payload)].length;
  return `replace the text of ${named(p)} with the payload's ${n} characters`;
}

// One product looked up: { p } with its fields, or { found: false } for one the store does not
// hold, or { why } when no answer came.
async function lookUp(sku, secret) {
  const r = await get(`/products/${encodeURIComponent(sku)}`, secret);
  if (r.status === 404) return { found: false };
  if (r.status !== 200 || !r.json?.sku) {
    return { why: `Wink could not read ${sku} from the store (${say(r, secret)})` };
  }
  const p = productOf(r.json);
  if (![p.price, p.cost, p.stock].every(Number.isFinite)) {
    return { why: `the store gave no price, cost or stock for ${sku}` };
  }
  return { p };
}

export async function capture(c, secret) {
  const t = parse(c.verb, c.target);
  if (t.why) return refused(t.why);
  const got = await lookUp(t.sku, secret);
  if (got.found === false) {
    return { exists: false, token: null, refuse: `the store holds no product ${t.sku}` };
  }
  if (got.why) return refused(got.why);
  const why = check(c, got.p);
  return { exists: true, token: got.p, refuse: why, would: why ? null : would(c, got.p) };
}

// What the store's tool refuses before anything is sent, told without reaching the store (S7,
// rulings after the real host): a target out of its form, a payload or an amount it cannot take.
// Whether the store holds the product is known only by asking it, after the person's yes.
export function shape(c) {
  return parse(c.verb, c.target).why ?? given(c);
}

export async function read(c, secret) {
  const t = parse(c.verb, c.target);
  if (t.why) return { refuse: t.why };
  const got = await lookUp(t.sku, secret);
  if (got.found === false) return { found: false, said: `the store holds no product ${t.sku}` };
  if (got.why) return { refuse: got.why };
  const p = got.p;
  const said = `${named(p)}: price ${money(p.price)}, cost ${money(p.cost)}, ${p.stock} in stock`;
  return { found: true, product: p, said };
}

// An order's line items and refunds, only the fields Wink may keep.
const itemOf = (i) => ({
  sku: String(i.sku),
  title: String(i.title),
  quantity: Number(i.quantity),
  price: Number(i.price),
});
// The products a refund is for, by their own identifiers (S6 RESULT, third round, fault G): the
// items the refund itself names where the store gives them, else every product on its order.
const skusOf = (items) => [...new Set((Array.isArray(items) ? items : [])
  .map((i) => i?.sku ?? i?.line_item?.sku)
  .filter((x) => typeof x === 'string' && x !== '')
  .map(String))];
const refundOf = (f) => ({
  ...(f.id === undefined ? {} : { id: String(f.id) }),
  amount: Number(f.amount),
  created_at: String(f.created_at),
  skus: skusOf(f.refund_line_items ?? f.line_items),
});
// an order's number as a summary may carry it: letters, digits and hyphens only
const numberOf = (o) => String(o.number ?? '').replace(/[^0-9A-Za-z-]/g, '').slice(0, 20);

function orderOf(o) {
  const items = (Array.isArray(o.line_items) ? o.line_items : []).map(itemOf);
  const count = items.reduce((n, i) => n + i.quantity, 0);
  const total = Number(o.total);
  return {
    id: String(o.id),
    kind: 'order',
    number: String(o.number),
    created_at: String(o.created_at),
    line_items: items,
    total,
    refunds: (Array.isArray(o.refunds) ? o.refunds : []).map(refundOf),
    summary: `Order ${numberOf(o)}: ${count} items, total ${money(total)}`,
    match: 'summary',
  };
}

// Each refund of an order as an arrival of its own, keyed by the order and the refund's own ID,
// or its time where the store gives none.
// in the characters an arrival's key keeps as given: letters, digits and . _ : @ -
const keyPart = (v) => String(v).replace(/[^A-Za-z0-9._:@-]/g, '_');
const refundsOf = (o) => o.refunds.map((f) => ({
  id: `${keyPart(o.id)}:refund:${keyPart(f.id ?? f.created_at)}`,
  kind: 'refund',
  order: o.id,
  number: o.number,
  // the product's own identifier, never its title, so a run can read it as store:product/<sku>
  skus: f.skus.length ? f.skus : skusOf(o.line_items),
  amount: f.amount,
  created_at: f.created_at,
  summary: `Refund ${money(f.amount)} on order ${numberOf(o)}`,
  match: 'summary',
}));

// Made within the past 29 days: the inbox drops a repeated key only within 30 days, so anything
// older would otherwise arrive again as new.
const RECENT_MS = 29 * 86_400_000;
const recent = (x, now) => !(now - Date.parse(x.created_at) >= RECENT_MS);

export async function poll(c, secret) {
  const r = await get('/orders', secret);
  if (r.status !== 200 || !Array.isArray(r.json?.orders)) return [];
  const now = Date.now();
  const orders = r.json.orders.filter((o) => o && o.id !== undefined).map(orderOf);
  return orders.flatMap((o) => [o, ...refundsOf(o)]).filter((x) => recent(x, now));
}
