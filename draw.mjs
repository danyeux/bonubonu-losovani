// Picks the winners of the Bonubonu draw and their replacements.
//
//   node draw.mjs seznam.csv 39680212
//
// The procedure is the annex («Příloha») of the draw's rules; the steps named here are its steps.
// The same list and the same drand rounds always give the same result. If this script and the
// rules differ, the rules decide.

/** The prizes, from the highest draw to the lowest. A draw is named by its amount. */
const PRIZES = [
  { amount: 5000, count: 1 },
  { amount: 1000, count: 5 },
  { amount: 500, count: 20 },
  { amount: 200, count: 50 },
];

/**
 * @typedef {{ n: number, ticket: number, code: string }} Drawn
 * @typedef {{
 *   listSha256: string,
 *   seed: string,
 *   winners: (Drawn & { draw: string, amount: number })[],
 *   replacements: null | {
 *     seed: string,
 *     orders: { draw: string, order: Drawn[] }[],
 *     prizes: { draw: string, n: number, amount: number, from: string, to: string | null }[],
 *   },
 * }} Output
 */

/**
 * Computes the whole draw from the published files (as bytes) and the drand randomness (as hex).
 * Without the file of the excluded, `replacements` is null.
 *
 * @param {{
 *   list: Uint8Array,
 *   randomness: string,
 *   excluded?: Uint8Array,
 *   replacementRandomness?: string,
 *   excludedLater?: Uint8Array,
 * }} input
 * @returns {Promise<Output>}
 */
export async function computeDraw({
  list,
  randomness,
  excluded,
  replacementRandomness,
  excludedLater,
}) {
  const people = parseList(list);
  const fingerprint = await sha256(list);
  const seed = await computeSeed(fingerprint, randomness);
  const winners = await drawWinners(people, seed);

  let replacements = null;
  if (excluded) {
    const replacementSeed = await computeSeed(fingerprint, replacementRandomness);
    replacements = {
      seed: toHex(replacementSeed),
      ...(await drawReplacements(
        people,
        winners,
        replacementSeed,
        parseExcluded(excluded, 'vyrazeni.csv'),
        excludedLater ? parseExcluded(excludedLater, 'vyrazeni-nahradnici.csv') : [],
      )),
    };
  }
  return { listSha256: toHex(fingerprint), seed: toHex(seed), winners, replacements };
}

/** Step 1: checks the published list and reads its people. It never repairs a list. */
export function parseList(bytes) {
  const fileName = 'seznam.csv';
  const row = /^([0-9a-f]{8}),([1-9][0-9]*),(200(?:\+500)?(?:\+1000)?(?:\+5000)?)$/;
  const people = readRows(bytes, fileName, 'kod,listky,losovani', row, '3fa94c1e,47,200+500').map(
    ([, code, tickets, draws]) => ({ code, tickets: Number(tickets), draws: draws.split('+') }),
  );
  let total = 0;
  people.forEach(({ code, tickets }, index) => {
    if (index > 0 && code <= people[index - 1].code) {
      refuse(fileName, index + 2, 'kódy musí být seřazené vzestupně a každý jen jednou');
    }
    total += tickets;
    if (!Number.isSafeInteger(total)) refuse(fileName, index + 2, 'lístků je příliš mnoho');
  });
  return people;
}

/** Reads the codes of the excluded, in the order of the file. */
export function parseExcluded(bytes, fileName) {
  const codes = readRows(bytes, fileName, 'kod', /^[0-9a-f]{8}$/, '3fa94c1e').map(([code]) => code);
  const seen = new Set();
  codes.forEach((code, index) => {
    if (seen.has(code)) refuse(fileName, index + 2, `kód ${code} se opakuje`);
    seen.add(code);
  });
  return codes;
}

function readRows(bytes, fileName, header, row, example) {
  // Keeping the BOM makes the header differ, so a file with one is refused.
  const lines = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes).split('\n');
  if (lines[0] !== header) {
    refuse(fileName, 1, `má být přesně „${header}“, v UTF-8 bez BOM a s konci řádků LF`);
  }
  if (lines.pop() !== '') refuse(fileName, lines.length + 1, 'chybí konec řádku');
  return lines
    .slice(1)
    .map(
      (line, index) =>
        row.exec(line) ??
        refuse(fileName, index + 2, `${JSON.stringify(line)} nemá tvar „${example}“`),
    );
}

function refuse(fileName, line, reason) {
  throw new Error(`${fileName}, řádek ${line}: ${reason}`);
}

/** Step 3: SHA-256 of the list's fingerprint and the drand randomness, both as 32 bytes. */
export async function computeSeed(fingerprint, randomness) {
  if (!/^[0-9a-f]{64}$/.test(randomness)) {
    throw new Error('Náhoda z drand má mít 64 znaků 0-9 a a-f.');
  }
  return sha256(concat(fingerprint, fromHex(randomness)));
}

/**
 * Steps 4 and 5: draws `count` different people from `people`, given in the order of the list.
 * `n` counts the draws under one name, so a second group may continue where the first ended.
 */
async function drawTickets(seed, name, people, count, firstN = 1) {
  const remaining = [...people];
  let ticketCount = people.reduce((sum, { tickets }) => sum + tickets, 0);
  const drawn = [];
  for (let n = firstN; n < firstN + count; n++) {
    const hash = await sha256(concat(seed, utf8(name), [0], uint64(n)));
    const ticket = Number(BigInt(`0x${toHex(hash)}`) % BigInt(ticketCount));

    // Tickets are numbered from 0 through the people who remain, so walk to the one who holds it.
    let index = 0;
    let ticketsBefore = 0;
    while (ticketsBefore + remaining[index].tickets <= ticket) {
      ticketsBefore += remaining[index].tickets;
      index++;
    }
    const [{ code, tickets }] = remaining.splice(index, 1);
    ticketCount -= tickets;
    drawn.push({ n, ticket, code });
  }
  return drawn;
}

/** Steps 6 and 7: gives out all prizes, from the highest, in the order they are drawn. */
export async function drawWinners(people, seed) {
  const winners = [];
  // Draws as many of the prizes as there are people and returns the rest, the lowest ones.
  const giveOut = async (draw, entrants, prizes) => {
    const drawn = await drawTickets(seed, draw, entrants, Math.min(prizes.length, entrants.length));
    drawn.forEach((ticket, index) => winners.push({ ...ticket, draw, amount: prizes[index] }));
    return prizes.slice(drawn.length);
  };

  let left = [];
  for (const { amount, count } of PRIZES) {
    const draw = String(amount);
    const won = new Set(winners.map(({ code }) => code));
    const entrants = people.filter(({ code, draws }) => draws.includes(draw) && !won.has(code));
    left = await giveOut(draw, entrants, [...left, ...Array(count).fill(amount)]);
  }
  for (let round = 2; left.length > 0 && people.length > 0; round++) {
    left = await giveOut(`R${round}`, people, left);
  }
  return winners;
}

/**
 * Step 8: draws an order of replacements for every draw somebody was excluded from and gives
 * them the freed prizes. `excluded` are the winners excluded before the replacements are drawn,
 * `excludedLater` the replacements excluded afterwards, in the order it happened.
 */
export async function drawReplacements(people, winners, seed, excluded, excludedLater = []) {
  const onList = new Set(people.map(({ code }) => code));
  for (const code of [...excluded, ...excludedLater]) {
    if (!onList.has(code)) throw new Error(`Vyřazený kód ${code} není na seznamu.`);
  }

  const isExcluded = new Set(excluded);
  const hasPrize = new Set(winners.map(({ code }) => code));
  const candidates = people.filter(({ code }) => !isExcluded.has(code));
  // Winners are listed as drawn: draw by draw, and in a draw from the highest prize.
  const freed = winners.filter(({ code }) => isExcluded.has(code));

  const orders = [];
  const prizes = [];
  for (const draw of new Set(freed.map((prize) => prize.draw))) {
    // „R2“ and further rounds have the conditions of the 200 Kč prize.
    const condition = draw.startsWith('R') ? '200' : draw;
    const meetsCondition = ({ draws }) => draws.includes(condition);
    // Three groups: without a prize and in the draw, the others without a prize, everybody left.
    const withoutPrize = candidates.filter(({ code }) => !hasPrize.has(code));
    const groups = [
      withoutPrize.filter(meetsCondition),
      withoutPrize.filter((person) => !meetsCondition(person)),
      candidates.filter(({ code }) => hasPrize.has(code)),
    ];
    const name = `N-${draw}`;
    const order = [];
    for (const group of groups) {
      order.push(...(await drawTickets(seed, name, group, group.length, order.length + 1)));
    }
    orders.push({ draw: name, order });

    freed
      .filter((prize) => prize.draw === draw)
      .forEach(({ n, amount, code: from }, index) => {
        const to = order.length > 0 ? order[index % order.length].code : null;
        prizes.push({ draw, n, amount, from, to });
        if (to) hasPrize.add(to);
      });
  }

  passOnPrizes({ orders, prizes }, winners, excluded, excludedLater);
  return { orders, prizes };
}

/**
 * The end of step 8: passes the prizes of replacements excluded later to the next in their orders,
 * one excluded person after another. Changes `to` of those prizes.
 */
function passOnPrizes({ orders, prizes }, winners, excluded, excludedLater) {
  const isExcluded = new Set(excluded);
  const hasPrize = new Set([...winners.map(({ code }) => code), ...prizes.map(({ to }) => to)]);
  // Who got a prize from each order last. A draw's later prizes overwrite its earlier ones.
  const lastGiven = new Map(prizes.map(({ draw, to }) => [draw, to]));
  for (const code of excludedLater) {
    if (excluded.includes(code)) throw new Error(`Vyřazený kód ${code} je v obou souborech.`);
    const passedOn = prizes.filter(({ to }) => to === code);
    if (passedOn.length === 0) throw new Error(`Vyřazený kód ${code} nemá výhru náhradníka.`);
    isExcluded.add(code);
    // The prize goes to the first in its order without a prize, or else to the next after whoever
    // got one from that order last, starting again after the end. The excluded are skipped.
    for (const prize of passedOn) {
      const { order } = orders.find(({ draw }) => draw === `N-${prize.draw}`);
      const isEligible = (person) => !isExcluded.has(person.code);
      const last = order.findIndex((person) => person.code === lastGiven.get(prize.draw));
      const afterLast = [...order.slice(last + 1), ...order.slice(0, last + 1)];
      const next =
        order.find((person) => isEligible(person) && !hasPrize.has(person.code)) ??
        afterLast.find(isEligible);
      prize.to = next?.code ?? null;
      if (next) {
        hasPrize.add(next.code);
        lastGiven.set(prize.draw, next.code);
      }
    }
  }
}

export async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  return Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));
}

function utf8(text) {
  return new TextEncoder().encode(text);
}

/** An 8-byte big-endian number. */
function uint64(number) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(number));
  return bytes;
}

function concat(...parts) {
  return Uint8Array.from(parts.flatMap((part) => [...part]));
}

const DRAND_HOSTS = ['api.drand.sh', 'api2.drand.sh', 'api3.drand.sh', 'drand.cloudflare.com'];
/** The quicknet network: its first round came out at `genesis` (in seconds), then one every `period`. */
const QUICKNET = {
  chain: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  genesis: 1692803367,
  period: 3,
};

/** Step 2: downloads the randomness of a round, from the first drand host that has it. */
export async function fetchRandomness(round) {
  if (!Number.isSafeInteger(round) || round < 1) {
    throw new Error('Číslo kola drand má být celé kladné číslo.');
  }
  const failures = [];
  let isTooEarly = false;
  for (const host of DRAND_HOSTS) {
    try {
      const response = await fetch(`https://${host}/${QUICKNET.chain}/public/${round}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 425) isTooEarly = true;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const answer = await response.json();
      if (answer.round !== round) throw new Error('odpověď je o jiném kole');
      if (answer.randomness !== toHex(await sha256(fromHex(answer.signature)))) {
        throw new Error('náhoda nesouhlasí s podpisem');
      }
      return answer.randomness;
    } catch (error) {
      failures.push(`  ${host}: ${error.message}`);
    }
  }
  if (isTooEarly) {
    const time = new Date((QUICKNET.genesis + (round - 1) * QUICKNET.period) * 1000);
    const pragueTime = time.toLocaleString('cs-CZ', {
      timeZone: 'Europe/Prague',
      dateStyle: 'long',
      timeStyle: 'medium',
    });
    throw new Error(`Kolo ${round} ještě nevyšlo. Vyjde ${pragueTime} pražského času.`);
  }
  throw new Error(`Kolo ${round} se nepodařilo stáhnout:\n${failures.join('\n')}`);
}

const USAGE = `Použití:
  node draw.mjs seznam.csv <kolo drand>

Náhradníci:
  --excluded vyrazeni.csv                   vyřazení před losováním náhradníků
  --replacement-round <kolo drand>          kolo, ze kterého losujeme náhradníky
  --excluded-later vyrazeni-nahradnici.csv  později vyřazení náhradníci

Bez internetu, místo čísla kola:
  --randomness <hex>                        pole „randomness“ z kola losování
  --replacement-randomness <hex>            totéž z kola náhradníků

  --json                                    celý výsledek jako JSON`;

/** The command line. Node's modules are loaded here, so the file also works in a browser. */
async function main(args) {
  if (!process.getBuiltinModule) {
    throw new Error(`Skript potřebuje Node.js 22.3 nebo novější, tohle je ${process.version}.`);
  }
  const { readFile } = process.getBuiltinModule('node:fs/promises');
  const read = (path) =>
    readFile(path).catch(() => {
      throw new Error(`Soubor ${path} nejde přečíst.`);
    });

  const options = readArguments(args);
  const output = await computeDraw({
    list: await read(options.list),
    randomness: options.randomness ?? (await fetchRandomness(Number(options.round))),
    ...(options.excluded && {
      excluded: await read(options.excluded),
      replacementRandomness:
        options['replacement-randomness'] ??
        (await fetchRandomness(Number(options['replacement-round']))),
    }),
    ...(options['excluded-later'] && { excludedLater: await read(options['excluded-later']) }),
  });
  console.log(options.json ? JSON.stringify(output, null, 2) : toCzech(output));
}

function readArguments(args) {
  const { parseArgs } = process.getBuiltinModule('node:util');
  const text = { type: 'string' };
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        randomness: text,
        excluded: text,
        'replacement-round': text,
        'replacement-randomness': text,
        'excluded-later': text,
        json: { type: 'boolean' },
      },
    });
  } catch {
    throw new Error(`Neznámý nebo neúplný parametr.\n\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  const [list, round, ...rest] = positionals;
  const exactlyOne = (one, other) => Boolean(one) !== Boolean(other);
  const replacementRound = values['replacement-round'];
  const replacementRandomness = values['replacement-randomness'];
  const isComplete =
    list &&
    rest.length === 0 &&
    exactlyOne(round, values.randomness) &&
    (values.excluded
      ? exactlyOne(replacementRound, replacementRandomness)
      : !replacementRound && !replacementRandomness && !values['excluded-later']);
  if (!isComplete) {
    throw new Error(`Parametry chybí nebo se navzájem vylučují.\n\n${USAGE}`);
  }
  return { list, round, ...values };
}

function toCzech({ listSha256, seed, winners, replacements }) {
  const crowns = (amount) => `${amount.toLocaleString('cs-CZ')} Kč`;
  const lines = [`Otisk seznamu (SHA-256): ${listSha256}`, `Seed: ${seed}`, '', 'Výherci'];
  if (winners.length === 0) lines.push('', 'Na seznamu nikdo není, výhry nelosujeme.');
  for (const amount of new Set(winners.map((winner) => winner.amount))) {
    lines.push('', crowns(amount));
    for (const { code, draw, n, ticket } of winners.filter((winner) => winner.amount === amount)) {
      lines.push(`  ${code}  losování „${draw}“, tah ${n}, lístek ${ticket}`);
    }
  }
  if (replacements) {
    lines.push('', 'Náhradníci', `Seed: ${replacements.seed}`, '');
    if (replacements.prizes.length === 0) lines.push('Žádná výhra se neuvolnila.');
    for (const { amount, draw, n, from, to } of replacements.prizes) {
      const recipient = to ?? 'nikdo, všichni jsou vyřazení';
      lines.push(`  ${crowns(amount)}  losování „${draw}“, tah ${n}: ${from} → ${recipient}`);
    }
  }
  return lines.join('\n');
}

/** Whether Node was started with this file, as opposed to importing it here or in a browser. */
function isCommandLine() {
  const script = globalThis.process?.argv?.[1];
  if (!script) return false;
  // Node older than 22.3 cannot compare the paths; main then says that it is too old.
  if (!process.getBuiltinModule) return script.endsWith('draw.mjs');
  const { existsSync, realpathSync } = process.getBuiltinModule('node:fs');
  return existsSync(script) && realpathSync(script) === import.meta.filename;
}

if (isCommandLine()) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Chyba: ${error.message}`);
    process.exitCode = 1;
  });
}
