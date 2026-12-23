import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  computeDraw,
  computeSeed,
  drawReplacements,
  drawWinners,
  fetchRandomness,
  parseExcluded,
  parseList,
  sha256,
  toHex,
} from './draw.mjs';

const bytes = (text) => new TextEncoder().encode(text);
const list = (...rows) => bytes(['kod,listky,losovani', ...rows, ''].join('\n'));

describe('the list', () => {
  it('reads the code, the tickets and the draws of every row', () => {
    assert.deepEqual(parseList(list('0000000a,3,200', '3fa94c1e,47,200+500+1000+5000')), [
      { code: '0000000a', tickets: 3, draws: ['200'] },
      { code: '3fa94c1e', tickets: 47, draws: ['200', '500', '1000', '5000'] },
    ]);
  });

  it('may have only a header', () => {
    assert.deepEqual(parseList(list()), []);
  });

  const refused = [
    ['an empty file', bytes(''), 1],
    ['another header', bytes('code,tickets,draws\n'), 1],
    ['a BOM', bytes('\uFEFFkod,listky,losovani\n'), 1],
    ['CRLF line ends', bytes('kod,listky,losovani\r\n0000000a,3,200\r\n'), 1],
    ['CRLF in one row', list('0000000a,3,200', '0000000b,3,200\r'), 3],
    ['no final line end', bytes('kod,listky,losovani\n0000000a,3,200'), 2],
    ['an empty line at the end', list('0000000a,3,200', ''), 3],
    ['bytes that are not UTF-8', new Uint8Array([...list('0000000a,3,200'), 0xff, 0x0a]), 3],
    ['a short code', list('000000a,3,200'), 2],
    ['a capital letter in a code', list('0000000A,3,200'), 2],
    ['0 tickets', list('0000000a,0,200'), 2],
    ['a leading zero', list('0000000a,03,200'), 2],
    ['a fraction of a ticket', list('0000000a,1.5,200'), 2],
    ['an unknown draw', list('0000000a,3,200+300'), 2],
    ['a row without 200', list('0000000a,3,500'), 2],
    ['draws in another order', list('0000000a,3,500+200'), 2],
    ['a repeated draw', list('0000000a,3,200+200'), 2],
    ['a space', list('0000000a, 3,200'), 2],
    ['a repeated code', list('0000000a,3,200', '0000000a,4,200'), 3],
    ['codes in the wrong order', list('0000000a,3,200', '0000000c,3,200', '0000000b,3,200'), 4],
    ['more tickets than can be counted exactly', list('0000000a,9007199254740993,200'), 2],
  ];
  for (const [what, file, line] of refused) {
    it(`refuses ${what}, naming line ${line}`, () => {
      assert.throws(() => parseList(file), new RegExp(`^Error: seznam\\.csv, řádek ${line}: `));
    });
  }
});

// Worked out outside draw.mjs: sha256sum over the bytes the annex names, and
// h mod L by long division of its hex digits in the shell.
const SMALL_LIST = list(
  '0000000a,3,200',
  '0000000b,5,200+500',
  '0000000c,2,200+500+1000+5000',
  '0000000d,10,200',
);
const SMALL_LIST_SHA256 = '58ccb3e2d8ab5571c7b333a4cfc57ce59fa4d722dbf552b2f6f91756705839de';
const RANDOMNESS = '11'.repeat(32);
const SEED = 'e81b09543263e0dfa6f650653c64b40d88d5c9e63dbca801d3d9c585accec3fd';

const fromHex = (hex) => Uint8Array.from(Buffer.from(hex, 'hex'));

describe('the seed', () => {
  it('is SHA-256 of the fingerprint and the randomness as bytes', async () => {
    const fingerprint = await sha256(SMALL_LIST);
    assert.equal(toHex(fingerprint), SMALL_LIST_SHA256);
    assert.equal(toHex(await computeSeed(fingerprint, RANDOMNESS)), SEED);
  });

  it('refuses randomness that is not 32 bytes in hex', async () => {
    const fingerprint = await sha256(SMALL_LIST);
    for (const randomness of ['', '11', 'zz'.repeat(32), '11'.repeat(33)]) {
      await assert.rejects(computeSeed(fingerprint, randomness), /64 znaků/);
    }
  });
});

const ALL_DRAWS = ['200', '500', '1000', '5000'];
/** `count` people with one to five tickets, all in the same draws. */
const crowd = (count, draws = ['200'], first = 0) =>
  Array.from({ length: count }, (_, index) => ({
    code: (first + index).toString(16).padStart(8, '0'),
    tickets: 1 + (index % 5),
    draws,
  }));
const winnersOf = (people) => drawWinners(people, fromHex(SEED));
/** Counts equal values: `{ 200: 50, 500: 20 }`. */
const tally = (values) => {
  const counts = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
};
const ALL_PRIZES = { 5000: 1, 1000: 5, 500: 20, 200: 50 };

describe('the winners', () => {
  it('are drawn as the annex says', async () => {
    const winners = await winnersOf(parseList(SMALL_LIST));
    assert.deepEqual(winners.slice(0, 8), [
      { n: 1, ticket: 1, code: '0000000c', draw: '5000', amount: 5000 },
      // Nobody else is in „1000“, so its five prizes move down and go first.
      { n: 1, ticket: 2, code: '0000000b', draw: '500', amount: 1000 },
      { n: 1, ticket: 0, code: '0000000a', draw: '200', amount: 1000 },
      { n: 2, ticket: 4, code: '0000000d', draw: '200', amount: 1000 },
      // Everybody has won, so all four are back in for every further round.
      { n: 1, ticket: 1, code: '0000000a', draw: 'R2', amount: 1000 },
      { n: 2, ticket: 15, code: '0000000d', draw: 'R2', amount: 1000 },
      { n: 3, ticket: 5, code: '0000000c', draw: 'R2', amount: 500 },
      { n: 4, ticket: 1, code: '0000000b', draw: 'R2', amount: 500 },
    ]);
    assert.deepEqual(tally(winners.map(({ amount }) => amount)), ALL_PRIZES);
    assert.equal(winners.at(-1).draw, 'R19');
  });

  it('are none when nobody is on the list', async () => {
    assert.deepEqual(await winnersOf([]), []);
  });

  it('are one person 76 times when nobody else is on the list', async () => {
    const winners = await winnersOf(crowd(1, ALL_DRAWS));
    assert.deepEqual(tally(winners.map(({ amount }) => amount)), ALL_PRIZES);
    assert.deepEqual(
      winners.map(({ draw }) => draw),
      ['5000', ...Array.from({ length: 75 }, (_, index) => `R${index + 2}`)],
    );
  });

  it('are each of 60 people once, then 16 of them again', async () => {
    const winners = await winnersOf(crowd(60, ALL_DRAWS));
    const [first, second] = [winners.slice(0, 60), winners.slice(60)];
    assert.equal(new Set(first.map(({ code }) => code)).size, 60);
    assert.equal(new Set(second.map(({ code }) => code)).size, 16);
    assert.deepEqual(tally(second.map(({ draw, amount }) => `${draw}: ${amount}`)), {
      'R2: 200': 16,
    });
  });

  for (const count of [76, 200]) {
    it(`are 76 different people of ${count}, every prize in its own draw`, async () => {
      const winners = await winnersOf(crowd(count, ALL_DRAWS));
      assert.equal(new Set(winners.map(({ code }) => code)).size, 76);
      assert.deepEqual(tally(winners.map(({ draw, amount }) => `${draw}: ${amount}`)), {
        '5000: 5000': 1,
        '1000: 1000': 5,
        '500: 500': 20,
        '200: 200': 50,
      });
    });
  }

  it('move a prize nobody may win down, first and with its amount', async () => {
    const winners = await winnersOf(crowd(100, ['200', '500', '1000']));
    assert.deepEqual(
      winners.slice(0, 7).map(({ draw, n, amount }) => [draw, n, amount]),
      [
        ['1000', 1, 5000],
        ['1000', 2, 1000],
        ['1000', 3, 1000],
        ['1000', 4, 1000],
        ['1000', 5, 1000],
        ['1000', 6, 1000],
        ['500', 1, 500],
      ],
    );
  });

  it('move every prize to „200“ when nobody is in a higher draw', async () => {
    const winners = await winnersOf(crowd(100));
    assert.deepEqual(tally(winners.map(({ draw }) => draw)), { 200: 76 });
    assert.deepEqual(
      winners.map(({ amount }) => amount),
      winners.map(({ amount }) => amount).toSorted((a, b) => b - a),
    );
  });

  it('move only the lowest prizes when a draw has fewer people than prizes', async () => {
    // Three people in „1000“ share 5 000 and two of the 1 000; three 1 000 move on.
    const winners = await winnersOf([
      ...crowd(3, ['200', '500', '1000']),
      ...crowd(100, ['200', '500'], 3),
    ]);
    const amounts = (draw) =>
      tally(winners.filter((w) => w.draw === draw).map(({ amount }) => amount));
    assert.deepEqual(amounts('1000'), { 5000: 1, 1000: 2 });
    assert.deepEqual(amounts('500'), { 1000: 3, 500: 20 });
    assert.deepEqual(amounts('200'), { 200: 50 });
  });
});

describe('the excluded', () => {
  it('are read in the order of the file', () => {
    assert.deepEqual(parseExcluded(bytes('kod\n0000000c\n0000000a\n'), 'vyrazeni.csv'), [
      '0000000c',
      '0000000a',
    ]);
    assert.deepEqual(parseExcluded(bytes('kod\n'), 'vyrazeni.csv'), []);
  });

  const refused = [
    ['another header', 'code\n', 1],
    ['CRLF line ends', 'kod\r\n0000000a\r\n', 1],
    ['anything but a code', 'kod\n0000000a,3\n', 2],
    ['a repeated code', 'kod\n0000000a\n0000000b\n0000000a\n', 4],
  ];
  for (const [what, file, line] of refused) {
    it(`refuse ${what}, naming the file and line ${line}`, () => {
      assert.throws(
        () => parseExcluded(bytes(file), 'vyrazeni.csv'),
        new RegExp(`vyrazeni\\.csv, řádek ${line}: `),
      );
    });
  }
});

const person = (letter, tickets, ...draws) => ({ code: letter.repeat(8), tickets, draws });
const win = (letter, draw, n, amount) => ({ n, ticket: 0, code: letter.repeat(8), draw, amount });
/** Codes shortened back to one letter, to read an order as „acbf“. */
const letters = (order) => order.map(({ code }) => code[0]).join('');
const given = ({ prizes }) =>
  prizes.map(({ draw, n, amount, from, to }) => `${draw}/${n} ${amount} ${from[0]}>${to?.[0]}`);

describe('the replacements', () => {
  const seed = fromHex('22'.repeat(32));
  const replace = (people, winners, excluded, later = '') =>
    drawReplacements(
      people,
      winners,
      seed,
      [...excluded].map((letter) => letter.repeat(8)),
      [...later].map((letter) => letter.repeat(8)),
    );

  describe('of two people excluded in „500“', () => {
    const people = [
      person('a', 3, '200', '500'),
      person('b', 5, '200'),
      person('c', 2, '200', '500'),
      person('d', 4, '200', '500'),
      person('e', 1, '200', '500'),
      person('f', 4, '200'),
    ];
    const winners = [win('d', '500', 1, 1000), win('e', '500', 2, 500), win('f', '200', 1, 200)];

    // Worked out like SMALL_LIST, with the name „N-500“. First a and c, who are
    // in „500“ without a prize: n=1 mod 5, n=2 mod 2. Then b, who has no prize
    // either: n=3 mod 5. Last f, who has one: n=4 mod 4.
    it('are drawn as the annex says, the highest prize to the first', async () => {
      const result = await replace(people, winners, 'de');
      assert.deepEqual(result, {
        orders: [
          {
            draw: 'N-500',
            order: [
              { n: 1, ticket: 0, code: 'aaaaaaaa' },
              { n: 2, ticket: 0, code: 'cccccccc' },
              { n: 3, ticket: 4, code: 'bbbbbbbb' },
              { n: 4, ticket: 0, code: 'ffffffff' },
            ],
          },
        ],
        prizes: [
          { draw: '500', n: 1, amount: 1000, from: 'dddddddd', to: 'aaaaaaaa' },
          { draw: '500', n: 2, amount: 500, from: 'eeeeeeee', to: 'cccccccc' },
        ],
      });
    });

    it('pass a prize on to the first without a prize when excluded too', async () => {
      const result = await replace(people, winners, 'de', 'a');
      assert.deepEqual(given(result), ['500/1 1000 d>b', '500/2 500 e>c']);
      assert.equal(letters(result.orders[0].order), 'acbf', 'the order stays as it was drawn');
    });

    // By hand from step 8, in the order acbf: a and c get the freed prizes. Without a, the 1 000
    // goes to b, the only one without a prize, so b is the last to get one. Next after b is f.
    it('pass it to the next after the last given when everybody left has a prize', async () => {
      assert.deepEqual(given(await replace(people, winners, 'de', 'ab')), [
        '500/1 1000 d>f',
        '500/2 500 e>c',
      ]);
    });

    // As above up to b. If b did not count as the last, the 500 of c would go to b as well.
    it('count a prize passed to somebody without one as the last given', async () => {
      assert.deepEqual(given(await replace(people, winners, 'de', 'ac')), [
        '500/1 1000 d>b',
        '500/2 500 e>f',
      ]);
    });

    it('pass on every replacement prize of the excluded, never the original one', async () => {
      const before = structuredClone(winners);
      assert.deepEqual(given(await replace(people, winners, 'de', 'abc')), [
        '500/1 1000 d>f',
        '500/2 500 e>f',
      ]);
      assert.deepEqual(given(await replace(people, winners, 'de', 'abcf')), [
        '500/1 1000 d>undefined',
        '500/2 500 e>undefined',
      ]);
      assert.deepEqual(winners, before);
    });

    it('are processed in the order of the file', async () => {
      // b holds a prize only once a is excluded.
      await assert.rejects(replace(people, winners, 'de', 'ba'), /bbbbbbbb/);
    });

    it('are refused for a wrong list of the excluded', async () => {
      await assert.rejects(replace(people, winners, '9'), /99999999 není na seznamu/);
      await assert.rejects(replace(people, winners, 'de', '9'), /99999999 není na seznamu/);
      await assert.rejects(replace(people, winners, 'de', 'd'), /dddddddd je v obou souborech/);
      await assert.rejects(replace(people, winners, 'de', 'f'), /ffffffff nemá výhru náhradníka/);
    });

    it('are none when the excluded won nothing, and never go to them', async () => {
      assert.deepEqual(await replace(people, winners, ''), { orders: [], prizes: [] });
      assert.deepEqual(await replace(people, winners, 'a'), { orders: [], prizes: [] });
      const result = await replace(people, winners, 'dea');
      assert.deepEqual(given(result), ['500/1 1000 d>c', '500/2 500 e>b']);
    });

    it('do not exist when everybody is excluded', async () => {
      const result = await replace(people, winners, 'abcdef');
      assert.deepEqual(result.orders, [
        { draw: 'N-500', order: [] },
        { draw: 'N-200', order: [] },
      ]);
      assert.deepEqual(given(result), [
        '500/1 1000 d>undefined',
        '500/2 500 e>undefined',
        '200/1 200 f>undefined',
      ]);
    });
  });

  it('start the order again when there are more freed prizes than people', async () => {
    const people = [person('a', 3, '200'), person('b', 5, '200'), person('d', 1, '200')];
    const winners = [
      win('a', '200', 1, 5000),
      win('b', '200', 2, 1000),
      win('d', '200', 3, 1000),
      win('d', 'R2', 1, 1000),
      win('a', 'R2', 2, 1000),
      win('b', 'R2', 3, 1000),
      win('d', 'R3', 1, 500),
    ];
    const result = await replace(people, winners, 'ad');
    assert.deepEqual(given(result), [
      '200/1 5000 a>b',
      '200/3 1000 d>b',
      'R2/1 1000 d>b',
      'R2/2 1000 a>b',
      'R3/1 500 d>b',
    ]);
  });

  // The people of SMALL_LIST, the names „N-200“ and „N-R2“: everybody has a
  // prize, so a, b and c are drawn together, n=1 mod 10 and on.
  it('of one person excluded in two draws get an order for each', async () => {
    const people = [
      person('a', 3, '200'),
      person('b', 5, '200'),
      person('c', 2, '200'),
      person('d', 10, '200'),
    ];
    const winners = [
      ...[
        win('c', '200', 1, 5000),
        win('d', '200', 2, 1000),
        win('a', '200', 3, 1000),
        win('b', '200', 4, 1000),
      ],
      ...[win('a', 'R2', 1, 1000), win('d', 'R2', 2, 1000)],
    ];
    const result = await replace(people, winners, 'd');
    assert.deepEqual(result.orders, [
      {
        draw: 'N-200',
        order: [
          { n: 1, ticket: 1, code: 'aaaaaaaa' },
          { n: 2, ticket: 3, code: 'bbbbbbbb' },
          { n: 3, ticket: 1, code: 'cccccccc' },
        ],
      },
      {
        draw: 'N-R2',
        order: [
          { n: 1, ticket: 7, code: 'bbbbbbbb' },
          { n: 2, ticket: 2, code: 'aaaaaaaa' },
          { n: 3, ticket: 0, code: 'cccccccc' },
        ],
      },
    ]);
    assert.deepEqual(given(result), ['200/2 1000 d>a', 'R2/2 1000 d>b']);

    // By hand: a was the last in „N-200“ (abc), so b is next there. That b was the last in
    // „N-R2“ (bac) does not matter; if it did, the prize would go to c.
    const passedOn = await replace(people, winners, 'd', 'a');
    assert.deepEqual(given(passedOn), ['200/2 1000 d>b', 'R2/2 1000 d>b']);
  });

  describe('excluded when everybody in the order has a prize', () => {
    /** Who holds each of the `count` freed prizes at the end, „-“ for nobody. */
    const holders = async (count, later) => {
      const freed = [...'defg'].slice(0, count);
      const people = [
        person('a', 3, '200'),
        person('b', 5, '200'),
        person('c', 2, '200'),
        ...freed.map((letter) => person(letter, 1, '200')),
      ];
      const winners = people.map(({ code }, index) => win(code[0], '200', index + 1, 200));
      const { orders, prizes } = await replace(people, winners, freed.join(''), later);
      assert.equal(letters(orders[0].order), 'abc');
      return prizes.map(({ to }) => to?.[0] ?? '-').join('');
    };

    // Worked out by hand from step 8. The order is abc, the „N-200“ of the test above. Four freed
    // prizes go to a, b, c, a, so a is the last to get one; three go to a, b, c, so c is.
    const cases = [
      ['pass on several prizes to different people, one by one', 4, 'a', 'bbcc'],
      ['skip whoever is excluded', 4, 'b', 'acca'],
      ['start the order again after its end', 3, 'b', 'aac'],
      ['start it again and skip the excluded first', 3, 'a', 'bbc'],
      ['give everything to the only one left, again and again', 4, 'bc', 'aaaa'],
      ['leave the prizes to nobody when nobody is left', 4, 'abc', '----'],
    ];
    for (const [what, count, later, expected] of cases) {
      it(what, async () => assert.equal(await holders(count, later), expected));
    }
  });

  it('with a prize from a higher draw come last in the next one', async () => {
    // a is the only one without a prize in „1000“, then has one in „500“, where b does not.
    const people = [
      person('a', 1000, '200', '500', '1000'),
      person('b', 1, '200', '500'),
      person('d', 1, '200', '500', '1000'),
      person('e', 1, '200', '500'),
    ];
    const result = await replace(
      people,
      [win('d', '1000', 1, 1000), win('e', '500', 1, 500)],
      'de',
    );
    assert.deepEqual(
      result.orders.map(({ order }) => letters(order)),
      ['ab', 'ba'],
    );
    assert.deepEqual(given(result), ['1000/1 1000 d>a', '500/1 500 e>b']);
  });
});

const excludedFile = (...codes) => bytes(['kod', ...codes, ''].join('\n'));
const REPLACEMENT_RANDOMNESS = '22'.repeat(32);
/** Everything that can go into a draw, with the replacement of „0000000c“ excluded later. */
const FULL_INPUT = {
  list: SMALL_LIST,
  randomness: RANDOMNESS,
  excluded: excludedFile('0000000c'),
  replacementRandomness: REPLACEMENT_RANDOMNESS,
  excludedLater: excludedFile('0000000b'),
};

describe('the whole draw', () => {
  it('gives the fingerprint, the seed and the winners', async () => {
    const output = await computeDraw({ list: SMALL_LIST, randomness: RANDOMNESS });
    assert.deepEqual(Object.keys(output), ['listSha256', 'seed', 'winners', 'replacements']);
    assert.equal(output.listSha256, SMALL_LIST_SHA256);
    assert.equal(output.seed, SEED);
    assert.equal(output.winners.length, 76);
    assert.equal(output.replacements, null);
  });

  it('gives the replacements their own seed from the same list', async () => {
    const { seed, orders, prizes } = (await computeDraw(FULL_INPUT)).replacements;
    // sha256sum of the two 32-byte values, as for SEED.
    assert.equal(seed, 'f55f23ac863bd1d1406fb5829c557cf8a5de24ff20c5a6c2f436d00dc555d5a5');
    assert.equal(orders[0].draw, 'N-5000');
    // c won in „5000“ and in each of „R2“ to „R19“; b was excluded later.
    assert.equal(prizes.length, 19);
    assert.ok(prizes.every(({ from }) => from === '0000000c'));
    assert.ok(prizes.every(({ to }) => ['0000000a', '0000000d'].includes(to)));
  });

  it('counts 10 000 people with replacements in all four draws in under 10 seconds', async () => {
    const rows = crowd(10_000, ALL_DRAWS).map(
      ({ code, tickets, draws }) => `${code},${tickets},${draws.join('+')}`,
    );
    const input = { list: list(...rows), randomness: RANDOMNESS };
    const start = performance.now();
    const { winners } = await computeDraw(input);
    const onePerDraw = ALL_DRAWS.map((name) => winners.find(({ draw }) => draw === name).code);
    const { replacements } = await computeDraw({
      ...input,
      excluded: excludedFile(...onePerDraw),
      replacementRandomness: REPLACEMENT_RANDOMNESS,
    });
    assert.deepEqual(
      replacements.orders.map(({ draw, order }) => [draw, order.length]),
      ['N-5000', 'N-1000', 'N-500', 'N-200'].map((draw) => [draw, 9_996]),
    );
    assert.ok(performance.now() - start < 10_000);
  });
});

// Round 1000 as drand published it.
const ROUND_1000 = {
  round: 1000,
  randomness: 'fe290beca10872ef2fb164d2aa4442de4566183ec51c56ff3cd603d930e54fdd',
  signature:
    'b44679b9a59af2ec876b1a6b1ad52ea9b1615fc3982b19576350f93447cb1125e342b73a8dd2bacbe47e4b6b63ed5e39',
};
const CHAIN = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';

describe('fetching a round from drand', () => {
  /** Answers each request with the next of `answers`; returns the addresses asked. */
  const stubNetwork = (t, ...answers) => {
    const asked = [];
    t.mock.method(globalThis, 'fetch', async (url) => {
      const answer = answers[asked.length];
      asked.push(url);
      if (answer instanceof Error) throw answer;
      return answer;
    });
    return asked;
  };
  const down = () => new TypeError('fetch failed');
  const tooEarly = () => new Response('Requested future beacon', { status: 425 });

  it('returns its randomness from the first host', async (t) => {
    const asked = stubNetwork(t, Response.json(ROUND_1000));
    assert.equal(await fetchRandomness(1000), ROUND_1000.randomness);
    assert.deepEqual(asked, [`https://api.drand.sh/${CHAIN}/public/1000`]);
  });

  it('asks the next host when one is down or its answer does not fit', async (t) => {
    const asked = stubNetwork(
      t,
      down(),
      Response.json({ ...ROUND_1000, round: 999 }),
      Response.json({ ...ROUND_1000, randomness: RANDOMNESS }),
      Response.json(ROUND_1000),
    );
    assert.equal(await fetchRandomness(1000), ROUND_1000.randomness);
    assert.deepEqual(
      asked.map((url) => new URL(url).host),
      ['api.drand.sh', 'api2.drand.sh', 'api3.drand.sh', 'drand.cloudflare.com'],
    );
  });

  it('says when a round that is not out yet will be', async (t) => {
    // Cloudflare answers 404 where the other hosts answer 425.
    stubNetwork(t, tooEarly(), tooEarly(), tooEarly(), new Response('', { status: 404 }));
    await assert.rejects(
      fetchRandomness(39_680_212),
      /Kolo 39680212 ještě nevyšlo\. Vyjde 1\. června 2027 v 12:00:00 pražského času\./,
    );
  });

  it('names what went wrong at every host when none has the round', async (t) => {
    stubNetwork(
      t,
      down(),
      new Response('', { status: 500 }),
      new Response('<html>'),
      Response.json({}),
    );
    await assert.rejects(fetchRandomness(1000), ({ message }) => {
      const [, ...hosts] = message.split('\n');
      assert.match(hosts[0], /api\.drand\.sh: ./);
      assert.match(hosts[1], /api2\.drand\.sh: HTTP 500/);
      assert.match(hosts[2], /api3\.drand\.sh: ./);
      assert.match(hosts[3], /drand\.cloudflare\.com: ./);
      return true;
    });
  });

  it('refuses what cannot be a round', async () => {
    for (const round of [0, -1, 1.5, NaN]) {
      await assert.rejects(fetchRandomness(round), /Číslo kola/);
    }
  });
});

describe('the command line', () => {
  let folder;
  before(async () => {
    folder = await mkdtemp(join(tmpdir(), 'losovani-'));
    await writeFile(join(folder, 'seznam.csv'), FULL_INPUT.list);
    await writeFile(join(folder, 'vyrazeni.csv'), FULL_INPUT.excluded);
    await writeFile(join(folder, 'vyrazeni-nahradnici.csv'), FULL_INPUT.excludedLater);
    await writeFile(join(folder, 'crlf.csv'), 'kod,listky,losovani\r\n');
  });
  after(() => rm(folder, { recursive: true }));

  const script = fileURLToPath(new URL('draw.mjs', import.meta.url));
  const run = (args, nodeOptions = []) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        [...nodeOptions, script, ...args],
        { cwd: folder },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }),
      );
    });

  const OFFLINE = ['seznam.csv', '--randomness', RANDOMNESS];
  const EXCLUDED = [
    '--excluded',
    'vyrazeni.csv',
    '--replacement-randomness',
    REPLACEMENT_RANDOMNESS,
  ];
  const LATER = ['--excluded-later', 'vyrazeni-nahradnici.csv'];

  it('prints the whole result with --json', async () => {
    const { code, stdout } = await run([...OFFLINE, ...EXCLUDED, ...LATER, '--json']);
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(stdout), await computeDraw(FULL_INPUT));
  });

  it('prints the fingerprint, the seed and the winners by prize in Czech', async () => {
    const { code, stdout } = await run(OFFLINE);
    assert.equal(code, 0);
    assert.ok(stdout.startsWith(`Otisk seznamu (SHA-256): ${SMALL_LIST_SHA256}\nSeed: ${SEED}\n`));
    assert.match(stdout, /\n5\s000 Kč\n {2}0000000c .*„5000“.*\n\n1\s000 Kč\n {2}0000000b .*„500“/);
    assert.doesNotMatch(stdout, /Náhradníci/);
  });

  it('prints who gets the freed prizes', async () => {
    const { stdout } = await run([...OFFLINE, ...EXCLUDED]);
    assert.match(stdout, /\nNáhradníci\n[^]*\n {2}5\s000 Kč .*„5000“.*: 0000000c → 0000000[abd]\n/);
  });

  it('fetches the rounds it gets the numbers of', async () => {
    const network = `globalThis.fetch = async () => Response.json(${JSON.stringify(ROUND_1000)})`;
    const { stdout } = await run(
      ['seznam.csv', '1000', '--excluded', 'vyrazeni.csv', '--replacement-round', '1000', '--json'],
      ['--import', `data:text/javascript,${encodeURIComponent(network)}`],
    );
    const { randomness } = ROUND_1000;
    assert.deepEqual(
      JSON.parse(stdout),
      await computeDraw({
        ...FULL_INPUT,
        randomness,
        replacementRandomness: randomness,
        excludedLater: undefined,
      }),
    );
  });

  it('stops with a message and no result on a wrong or missing file', async () => {
    const wrong = await run(['crlf.csv', '--randomness', RANDOMNESS]);
    assert.deepEqual([wrong.code, wrong.stdout], [1, '']);
    assert.match(wrong.stderr, /^Chyba: seznam\.csv, řádek 1: /);
    const missing = await run(['chybi.csv', '--randomness', RANDOMNESS]);
    assert.deepEqual([missing.code, missing.stdout], [1, '']);
    assert.match(missing.stderr, /^Chyba: .*chybi\.csv/);
  });

  it('says which Node it needs when started on an older one', async () => {
    const { code, stdout, stderr } = await run(OFFLINE, [
      '--import',
      'data:text/javascript,delete process.getBuiltinModule',
    ]);
    assert.deepEqual([code, stdout], [1, '']);
    assert.match(stderr, /^Chyba: Skript potřebuje Node\.js 22\.3 nebo novější/);
  });

  const misuses = [
    ['nothing', []],
    ['neither a round nor randomness', ['seznam.csv']],
    ['both a round and randomness', [...OFFLINE, '1000']],
    ['an unknown option', [...OFFLINE, '--exclude', 'vyrazeni.csv']],
    ['the excluded without their randomness', [...OFFLINE, '--excluded', 'vyrazeni.csv']],
    ['randomness for replacements without the excluded', [...OFFLINE, ...EXCLUDED.slice(2)]],
    ['the later excluded without the excluded', [...OFFLINE, ...LATER]],
  ];
  for (const [what, args] of misuses) {
    it(`shows how to use it when it gets ${what}`, async () => {
      const { code, stdout, stderr } = await run(args);
      assert.deepEqual([code, stdout], [1, '']);
      assert.match(stderr, /Použití:/);
    });
  }
});
