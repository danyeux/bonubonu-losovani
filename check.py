#!/usr/bin/env python3
"""Check the Bonubonu draw: a second program, written from the rules alone.

It computes the same result as draw.mjs, but its author has not read draw.mjs, so
that a mistake in either program shows. "Step" in the comments is a step of the
annex of the rules ("Příloha: technický postup losování").

    python3 check.py seznam.csv --randomness <hex>
        [--excluded vyrazeni.csv --replacement-randomness <hex>
        [--excluded-later vyrazeni-nahradnici.csv]]

It prints the result as JSON. It needs only Python 3.9 or later and never uses
the network.
"""

import argparse
import io
import json
import re
import sys
from bisect import bisect_right
from hashlib import sha256
from itertools import accumulate, count, groupby
from pathlib import Path
from typing import NamedTuple

# Each draw's own prizes, in the order of the draws (step 6). A draw is named
# after the amount of its prizes in Kč.
PRIZES = {"5000": 1, "1000": 5, "500": 20, "200": 50}

# The most tickets a list may have: the largest whole number JavaScript counts exactly,
# so that both programs accept the same lists. It has 16 digits.
MAX_TICKETS = 2**53 - 1


class Person(NamedTuple):
    code: str
    tickets: int
    draws: list


# ---- Reading the files: a line in any other format is refused, never repaired ----


class InvalidFile(Exception):
    def __init__(self, path, line_number, problem):
        super().__init__(f"{path}, line {line_number}: {problem}")


def read_rows(path, data, header, row_pattern):
    """Yield the line number and the fields of each row after the header.

    Lines are compared as bytes and with their LF, so a BOM, a CRLF and a missing
    LF at the end of the file are all seen.
    """
    lines = io.BytesIO(data).readlines() or [b""]
    if lines[0] != header + b"\n":
        raise InvalidFile(path, 1, f"the header must be {header.decode()} and LF, found {lines[0]}")
    for number, line in enumerate(lines[1:], start=2):
        match = re.fullmatch(row_pattern + rb"\n", line)
        if not match:
            raise InvalidFile(path, number, f"wrong format: {line}")
        yield number, [field.decode() for field in match.groups()]


def read_list(path, data):
    """Step 1: the people, in the order of the list."""
    row = rb"([0-9a-f]{8}),([1-9][0-9]{0,15}),(200(?:\+500)?(?:\+1000)?(?:\+5000)?)"
    people = []
    total = 0
    for number, (code, tickets, draws) in read_rows(path, data, b"kod,listky,losovani", row):
        if people and code <= people[-1].code:
            raise InvalidFile(path, number, f"{code} cannot follow {people[-1].code}")
        total += int(tickets)
        if total > MAX_TICKETS:
            raise InvalidFile(path, number, f"more than {MAX_TICKETS} tickets")
        people.append(Person(code, int(tickets), draws.split("+")))
    return people


def read_codes(path):
    """The line number and the code of each row in a file of excluded people."""
    rows = read_rows(path, Path(path).read_bytes(), b"kod", rb"([0-9a-f]{8})")
    return [(number, code) for number, (code,) in rows]


def read_excluded(path, people):
    on_the_list = {person.code for person in people}
    excluded = set()
    for number, code in read_codes(path):
        if code not in on_the_list:
            raise InvalidFile(path, number, f"{code} is not on the list")
        if code in excluded:
            raise InvalidFile(path, number, f"{code} is repeated")
        excluded.add(code)
    return excluded


# ---- The draw ----


def make_seed(fingerprint, randomness):
    """Step 3."""
    return sha256(fingerprint + randomness).digest()


def draw_people(seed, draw, people, how_many, first_n=1):
    """Steps 4 and 5: draw people one by one; whoever is drawn drops out."""
    codes = [person.code for person in people]
    tickets = [person.tickets for person in people]
    drawn = []
    for n in range(first_n, first_n + how_many):
        # Number the tickets again: person i has those from ends[i - 1] to ends[i] - 1.
        ends = list(accumulate(tickets))
        h = sha256(seed + draw.encode() + b"\x00" + n.to_bytes(8, "big")).digest()
        ticket = int.from_bytes(h, "big") % ends[-1]
        i = bisect_right(ends, ticket)
        drawn.append({"n": n, "ticket": ticket, "code": codes[i]})
        del codes[i], tickets[i]
    return drawn


def draw_winners(seed, people):
    """Steps 6 and 7: the winners, in the order drawn."""
    winners = []
    prizes = []  # amounts not drawn yet, the highest first

    def draw_prizes(draw, entrants):
        for row in draw_people(seed, draw, entrants, min(len(prizes), len(entrants))):
            winners.append({**row, "draw": draw, "amount": prizes.pop(0)})

    # Step 6: prizes moved from the draws above come before the draw's own.
    for draw, number in PRIZES.items():
        prizes += [int(draw)] * number
        won = {winner["code"] for winner in winners}
        draw_prizes(draw, [p for p in people if draw in p.draws and p.code not in won])

    # Step 7: what is left is drawn among everybody, round by round.
    for number in count(2):
        if not prizes or not people:
            return winners
        draw_prizes(f"R{number}", people)


# ---- Replacements (step 8) ----


def met_conditions(person, draw):
    """The rounds "R2", "R3" and on have the conditions of "200"."""
    return ("200" if draw.startswith("R") else draw) in person.draws


def codes_with_prize(winners, prizes):
    """Whoever won on 1 June or has a replacement prize now."""
    return {winner["code"] for winner in winners} | {prize["to"] for prize in prizes}


def draw_replacements(seed, people, winners, excluded):
    """Draw an order of replacements for each draw in which somebody was excluded."""
    people = [person for person in people if person.code not in excluded]
    freed = [winner for winner in winners if winner["code"] in excluded]
    orders = []
    prizes = []
    # The winners are listed draw by draw and, in each draw, from the highest prize.
    for draw, freed_in_draw in groupby(freed, key=lambda winner: winner["draw"]):
        have_prize = codes_with_prize(winners, prizes)
        without_prize = [p for p in people if p.code not in have_prize]
        groups = [
            [p for p in without_prize if met_conditions(p, draw)],
            [p for p in without_prize if not met_conditions(p, draw)],
            [p for p in people if p.code in have_prize],
        ]
        order = []
        for group in groups:
            order += draw_people(seed, f"N-{draw}", group, len(group), first_n=len(order) + 1)
        orders.append({"draw": f"N-{draw}", "order": order})

        # The highest prize goes to the first; after the last, start again.
        for i, winner in enumerate(freed_in_draw):
            prizes.append({
                "draw": draw,
                "n": winner["n"],
                "amount": winner["amount"],
                "from": winner["code"],
                "to": order[i % len(order)]["code"] if order else None,
            })
    return {"seed": seed.hex(), "orders": orders, "prizes": prizes}


def exclude_later(path, winners, replacements):
    """Pass on the prizes of replacements excluded later, one person after another."""
    prizes = replacements["prizes"]
    orders = {order["draw"]: order["order"] for order in replacements["orders"]}
    # Who got a prize last from each order: at first, whoever got its lowest prize.
    last = {prize["draw"]: prize["to"] for prize in prizes}
    excluded = set()
    for number, code in read_codes(path):
        if all(prize["to"] != code for prize in prizes):
            raise InvalidFile(path, number, f"{code} holds no replacement prize")
        excluded.add(code)
        for prize in prizes:
            if prize["to"] == code:
                order = [row["code"] for row in orders["N-" + prize["draw"]]]
                have_prize = codes_with_prize(winners, prizes)
                without_prize = [c for c in order if c not in excluded | have_prize]
                # Everybody after the last one, then again from the first.
                start = order.index(last[prize["draw"]]) + 1
                in_turn = [c for c in order[start:] + order[:start] if c not in excluded]
                prize["to"] = next(iter(without_prize or in_turn), None)
                if prize["to"] is not None:
                    last[prize["draw"]] = prize["to"]


# ---- Command line ----


def randomness(text):
    """R of step 2: 32 bytes in hex."""
    if not re.fullmatch("[0-9a-f]{64}", text):
        raise argparse.ArgumentTypeError("must be 64 characters 0-9 and a-f")
    return bytes.fromhex(text)


def parse_arguments():
    parser = argparse.ArgumentParser(description="Compute the Bonubonu draw as JSON.")
    parser.add_argument("list", help="the published list, seznam.csv")
    parser.add_argument("--randomness", type=randomness, required=True, metavar="HEX",
                        help="drand randomness of the round of 1 June")
    parser.add_argument("--excluded", metavar="FILE", help="vyrazeni.csv")
    parser.add_argument("--replacement-randomness", type=randomness, metavar="HEX",
                        help="drand randomness of the round of 11 June")
    parser.add_argument("--excluded-later", metavar="FILE", help="vyrazeni-nahradnici.csv")
    options = parser.parse_args()
    if (options.excluded is None) != (options.replacement_randomness is None):
        parser.error("--excluded and --replacement-randomness go together")
    if options.excluded_later is not None and options.excluded is None:
        parser.error("--excluded-later needs --excluded")
    return options


def compute(options):
    data = Path(options.list).read_bytes()
    people = read_list(options.list, data)
    fingerprint = sha256(data).digest()
    seed = make_seed(fingerprint, options.randomness)
    winners = draw_winners(seed, people)

    replacements = None
    if options.excluded is not None:
        excluded = read_excluded(options.excluded, people)
        replacement_seed = make_seed(fingerprint, options.replacement_randomness)
        replacements = draw_replacements(replacement_seed, people, winners, excluded)
        if options.excluded_later is not None:
            exclude_later(options.excluded_later, winners, replacements)

    return {
        "listSha256": fingerprint.hex(),
        "seed": seed.hex(),
        "winners": winners,
        "replacements": replacements,
    }


def main():
    options = parse_arguments()
    try:
        output = compute(options)
    except (InvalidFile, OSError) as error:
        sys.exit(str(error))
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
