// Compares draw.mjs with check.py on random lists: both must give the same result.
//
//   node compare.mjs 300 1
//
// The first number is how many lists to try. The second is the seed: the same seed gives the
// same lists. It ends with how many of them reached each of the cases that matter.

import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { computeDraw, parseExcluded, parseList } from './draw.mjs';

const DRAW = fileURLToPath(new URL('draw.mjs', import.meta.url));
const CHECK = fileURLToPath(new URL('check.py', import.meta.url));
const CHECK_MANY = fileURLToPath(new URL('check_many.py', import.meta.url));

/** So many of the lists also go through the two real commands, which start slowly. */
const COMMAND_LINES = 5;

/** Throws when the programs differ. Returns how many lists reached each case. */
export async function compareRandomLists(count, seed) {
  const reached = Object.fromEntries(Object.keys(CASES).map((name) => [name, 0]));
  const folder = await mkdtemp(join(tmpdir(), 'losovani-'));
  const check = startCheck(folder);
  try {
    for (let index = 0; index < count; index++) {
      const { input, timesPassedOn } = await randomInput(randomSource(`${seed}/${index}`));
      const args = await writeInput(folder, input);
      const [output, ...others] = await Promise.all([draw(input), check.run(args)]);
      if (index < COMMAND_LINES) {
        others.push(await runCommand(process.execPath, [DRAW, ...args, '--json'], folder));
        others.push(await runCommand('python3', [CHECK, ...args], folder));
      }
      if (!others.every((other) => isDeepStrictEqual(other, output))) {
        throw new Error(
          `The programs differ on list ${index} of seed ${seed}. In ${folder}, run:\n` +
            `  node ${DRAW} ${args.join(' ')} --json\n  python3 ${CHECK} ${args.join(' ')}`,
        );
      }
      const facts = output === 'refused' ? null : factsOf(input, output, timesPassedOn);
      for (const [name, isCase] of Object.entries(CASES)) {
        if (facts ? isCase(facts) : name === REFUSED) reached[name]++;
      }
    }
  } finally {
    check.stop();
  }
  await rm(folder, { recursive: true });
  return reached;
}

// ---- The cases that matter ----

const REFUSED = 'broken files, refused by both';
const CASES = {
  [REFUSED]: () => false,
  'nobody on the list': ({ people }) => people.length === 0,
  '1 to 75 people': ({ people }) => people.length > 0 && people.length < 76,
  '1000 people or more': ({ people }) => people.length >= 1000,
  'prizes won in R2 or later': ({ winners }) => winners.some(({ draw }) => draw[0] === 'R'),
  'freed prizes with replacements': ({ prizes }) => prizes.length > 0,
  'a file with nobody excluded': ({ replacements, excluded }) =>
    replacements && excluded.length === 0,
  'only people without a prize excluded': ({ excluded, prizes }) =>
    excluded.length > 0 && prizes.length === 0,
  'somebody excluded who held two prizes': ({ prizes }) =>
    new Set(prizes.map(({ from }) => from)).size < prizes.length,
  'more freed prizes than people without a prize': ({ prizes, withoutPrize }) =>
    prizes.length > withoutPrize.length,
  // The first two groups of step 8: those who met the conditions of the draw, then the others.
  'an order with both groups without a prize': ({ orders, withoutPrize }) => {
    const draw = orders[0]?.draw.replace('N-', '');
    const metConditions = withoutPrize.filter(({ draws }) => draws.includes(draw));
    return metConditions.length > 0 && metConditions.length < withoutPrize.length;
  },
  'a replacement excluded later': ({ later }) => later.length > 0,
  'one prize passed on twice or more': ({ timesPassedOn }) => timesPassedOn >= 2,
  'everybody excluded': ({ people, excluded, later }) =>
    people.length > 0 && excluded.length + later.length === people.length,
};

function factsOf(input, { winners, replacements }, timesPassedOn) {
  const people = parseList(input.list);
  const excluded = input.excluded ? parseExcluded(input.excluded) : [];
  const later = input.excludedLater ? parseExcluded(input.excludedLater) : [];
  const gone = new Set([...winners.map(({ code }) => code), ...excluded]);
  return {
    people,
    winners,
    replacements,
    excluded,
    later,
    orders: replacements?.orders ?? [],
    prizes: replacements?.prizes ?? [],
    withoutPrize: people.filter(({ code }) => !gone.has(code)),
    timesPassedOn,
  };
}

// ---- Random lists ----

/** Random choices that depend only on `seed`. */
function randomSource(seed) {
  let calls = 0;
  /** A whole number from `min` to `max`, up to 2^48 apart. */
  const whole = (min, max) => {
    const hash = createHash('sha256').update(`${seed}/${calls++}`).digest();
    return min + (hash.readUIntBE(0, 6) % (max - min + 1));
  };
  return {
    whole,
    chance: (percent) => whole(1, 100) <= percent,
    pick: (values) => values[whole(0, values.length - 1)],
    hex: (length) => Array.from({ length }, () => whole(0, 15).toString(16)).join(''),
  };
}

const file = (header, rows) => Buffer.from([header, ...rows, ''].join('\n'));
const listOf = (rows) => file('kod,listky,losovani', rows);
const codesOf = (codes) => file('kod', codes);

/** What goes into one draw, as for computeDraw. */
async function randomInput(random) {
  const input = { list: listOf(randomRows(random)), randomness: random.hex(64) };
  let timesPassedOn = 0;
  if (random.chance(90)) {
    input.replacementRandomness = random.hex(64);
    const { winners } = await computeDraw(input);
    const percent = random.pick([0, 0, 0, 2, 50, 100]);
    const people = parseList(input.list);
    const excluded = people.filter(() => random.chance(percent));
    const few = random.pick([winners, winners, people]);
    for (let left = random.whole(0, 3); left > 0 && people.length > 0; left--) {
      excluded.push(random.pick(few));
    }
    input.excluded = codesOf(new Set(excluded.map(({ code }) => code)));
    timesPassedOn = await excludeLater(input, random);
  }
  if (random.chance(10)) {
    const name = random.pick(['list', 'excluded', 'excludedLater'].filter((key) => input[key]));
    input[name] = random.pick(MISTAKES)(input[name], random);
  }
  return { input, timesPassedOn };
}

function randomRows(random) {
  const size = random.chance(1)
    ? random.whole(1000, 5000)
    : random.whole(0, random.pick([5, 100, 100, 200]));
  const codes = new Set();
  while (codes.size < size) codes.add(random.hex(8));
  const mostTickets = random.pick([1, 10, 1000, Math.floor(2 ** 48 / size)]);
  // How many percent of the people are in each of the higher draws.
  const higher = [500, 1000, 5000].map((draw) => [draw, random.pick([0, 2, 20, 60, 100])]);
  return [...codes].sort().map((code) => {
    const draws = higher.filter(([, percent]) => random.chance(percent)).map(([draw]) => draw);
    return `${code},${random.whole(1, mostTickets)},${[200, ...draws].join('+')}`;
  });
}

/**
 * Excludes replacements one after another, each holding a prize at that moment. Returns how
 * many times the prize that moved the most was passed on.
 */
async function excludeLater(input, random) {
  const holders = async () => (await computeDraw(input)).replacements.prizes.map(({ to }) => to);
  const later = [];
  let now = await holders();
  const timesPassedOn = now.map(() => 0);
  for (let left = random.pick([0, 0, 1, 2, 5]); left > 0 && now.some(Boolean); left--) {
    later.push(random.pick(now.filter(Boolean)));
    input.excludedLater = codesOf(later);
    const next = await holders();
    next.forEach((code, prize) => (timesPassedOn[prize] += code === now[prize] ? 0 : 1));
    now = next;
  }
  return Math.max(0, ...timesPassedOn);
}

/** Ways to break a file. Some leave it valid: then both programs must still agree. */
const MISTAKES = [
  (bytes) => Buffer.concat([Buffer.from('\uFEFF'), bytes]),
  (bytes) => Buffer.from(bytes.toString().replaceAll('\n', '\r\n')),
  (bytes) => bytes.subarray(0, -1),
  (bytes) => Buffer.concat([bytes, Buffer.from('\n')]),
  (bytes) => Buffer.concat([bytes, Buffer.from('ffffffff\n')]),
  // The most tickets a list may have, so with anybody else on it there are too many.
  (bytes) => Buffer.from(bytes.toString().replace(/,\d+,/, `,${Number.MAX_SAFE_INTEGER},`)),
  // One row is repeated at a random place.
  (bytes, random) => {
    const rows = bytes.toString().split('\n');
    rows.splice(random.whole(0, rows.length), 0, random.pick(rows));
    return Buffer.from(rows.join('\n'));
  },
  // One byte is replaced.
  (bytes, random) => {
    const changed = Buffer.from(bytes);
    changed[random.whole(0, bytes.length - 1)] = random.pick([
      ...Buffer.from('019afA,+ \r\n'),
      0xff,
    ]);
    return changed;
  },
];

// ---- Running the programs: each gives the result, or 'refused' ----

async function draw(input) {
  try {
    return await computeDraw(input);
  } catch (error) {
    // Other kinds, such as a TypeError, are a mistake in the program.
    if (error.constructor !== Error) throw error;
    return 'refused';
  }
}

function startCheck(cwd) {
  const python = spawn('python3', [CHECK_MANY], { cwd, stdio: ['pipe', 'pipe', 'inherit'] });
  const results = createInterface({ input: python.stdout })[Symbol.asyncIterator]();
  return {
    run: async (args) => {
      python.stdin.write(`${JSON.stringify(args)}\n`);
      const { value, done } = await results.next();
      if (done) throw new Error('check_many.py stopped.');
      return JSON.parse(value);
    },
    stop: () => python.stdin.end(),
  };
}

function runCommand(command, args, cwd) {
  return new Promise((resolve) => {
    execFile(command, args, { cwd, maxBuffer: Infinity }, (error, stdout) =>
      resolve(error ? 'refused' : JSON.parse(stdout)),
    );
  });
}

/** Writes the files of `input` and returns the arguments, which are the same for both programs. */
async function writeInput(folder, { list, randomness, ...replacements }) {
  const { excluded, replacementRandomness, excludedLater } = replacements;
  const args = ['seznam.csv', '--randomness', randomness];
  await writeFile(join(folder, 'seznam.csv'), list);
  if (excluded) {
    await writeFile(join(folder, 'vyrazeni.csv'), excluded);
    args.push('--excluded', 'vyrazeni.csv', '--replacement-randomness', replacementRandomness);
  }
  if (excludedLater) {
    await writeFile(join(folder, 'vyrazeni-nahradnici.csv'), excludedLater);
    args.push('--excluded-later', 'vyrazeni-nahradnici.csv');
  }
  return args;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [count = 300, seed = 1] = process.argv.slice(2);
  console.table(await compareRandomLists(Number(count), seed));
}
