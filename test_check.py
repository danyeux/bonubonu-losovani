"""Tests of check.py, through its command line only.

Run them here with: python3 -m unittest

Every hash, seed and ticket number below was worked out without check.py, with
`sha256sum` for the hashes and shell arithmetic for `h mod L`. For example, the
first ticket of the draw "5000" (annex, step 4) is the output of

    printf '<seed as \\x.. bytes>5000\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x00\\x01' | sha256sum

read as one big number, modulo the number of tickets. Who holds that ticket was
then counted off by hand; the counting is shown next to each value.
"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CHECK = Path(__file__).with_name("check.py")
HEADER = "kod,listky,losovani\n"
RANDOMNESS = "01" * 32
REPLACEMENT_RANDOMNESS = "02" * 32

THREE_PEOPLE = (
    HEADER
    + "1a2b3c4d,3,200+500\n"
    + "3fa94c1e,5,200\n"
    + "b7e0d915,2,200+500+1000+5000\n"
)


def equal_people(count, draws="200", first=1):
    """Rows for people with one ticket each and the codes 00000001, 00000002, ..."""
    return "".join(f"{i:08x},1,{draws}\n" for i in range(first, first + count))


def codes(rows):
    return [row["code"] for row in rows]


class CheckTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def check(self, *arguments):
        return subprocess.run(
            [sys.executable, str(CHECK), *arguments],
            cwd=self.folder, capture_output=True, text=True,
        )

    def write(self, name, content):
        if isinstance(content, str):
            content = content.encode()
        (self.folder / name).write_bytes(content)

    def run_draw(self, people, excluded=None, later=None):
        """Run check.py. `excluded` and `later` are lists of codes."""
        self.write("seznam.csv", people)
        arguments = ["seznam.csv", "--randomness", RANDOMNESS]
        if excluded is not None:
            self.write("vyrazeni.csv", "kod\n" + "".join(c + "\n" for c in excluded))
            arguments += ["--excluded", "vyrazeni.csv"]
            arguments += ["--replacement-randomness", REPLACEMENT_RANDOMNESS]
        if later is not None:
            self.write("later.csv", "kod\n" + "".join(c + "\n" for c in later))
            arguments += ["--excluded-later", "later.csv"]
        return self.check(*arguments)

    def draw(self, *arguments, **options):
        result = self.run_draw(*arguments, **options)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)


class Winners(CheckTest):
    def test_three_people_worked_out_by_hand(self):
        output = self.draw(THREE_PEOPLE)

        self.assertEqual(
            output["listSha256"],
            "3a0b2194b2ded77e4fc26843d910f23dabc37e18a0d673f1fe73e1ab8ae6e852",
        )
        self.assertEqual(
            output["seed"],
            "9338100edd614146932c85671b899d70589b45e564e019a9e4fd9ca71f01c188",
        )
        self.assertIsNone(output["replacements"])
        self.assertEqual(len(output["winners"]), 76)
        self.assertEqual(
            output["winners"][:6],
            [
                # Only b7e0d915 is in "5000", with tickets 0-1.
                {"n": 1, "ticket": 1, "code": "b7e0d915", "draw": "5000", "amount": 5000},
                # Nobody is left for "1000": its five prizes move to "500", where
                # only 1a2b3c4d is left, with tickets 0-2. Four of them move on.
                {"n": 1, "ticket": 0, "code": "1a2b3c4d", "draw": "500", "amount": 1000},
                # Only 3fa94c1e is left, with tickets 0-4.
                {"n": 1, "ticket": 2, "code": "3fa94c1e", "draw": "200", "amount": 1000},
                # Everybody again: 1a2b3c4d 0-2, 3fa94c1e 3-7, b7e0d915 8-9.
                {"n": 1, "ticket": 6, "code": "3fa94c1e", "draw": "R2", "amount": 1000},
                # Renumbered: 1a2b3c4d 0-2, b7e0d915 3-4.
                {"n": 2, "ticket": 3, "code": "b7e0d915", "draw": "R2", "amount": 1000},
                {"n": 3, "ticket": 0, "code": "1a2b3c4d", "draw": "R2", "amount": 1000},
            ],
        )
        # 3 prizes before the rounds, 24 rounds of 3, and one prize left for "R26".
        self.assertEqual(
            output["winners"][-1],
            {"n": 1, "ticket": 8, "code": "b7e0d915", "draw": "R26", "amount": 200},
        )

    def test_nobody_on_the_list_draws_nothing(self):
        output = self.draw(HEADER)
        self.assertEqual(output["winners"], [])
        self.assertEqual(
            output["listSha256"],
            "c4e0bf11e757d28405599a65812c60e5c9793face71fe5741cb28d78cb50dec8",
        )

    def test_one_person_wins_every_prize(self):
        winners = self.draw(HEADER + equal_people(1))["winners"]
        self.assertEqual(
            [w["draw"] for w in winners], ["200"] + [f"R{i}" for i in range(2, 77)]
        )
        self.assertEqual(
            [w["amount"] for w in winners], [5000] + [1000] * 5 + [500] * 20 + [200] * 50
        )

    def test_the_most_tickets_a_list_may_have(self):
        people = HEADER + "00000001,1,200\n" + "00000002,9007199254740990,200\n"
        self.assertEqual(len(self.draw(people)["winners"]), 76)

    def test_sixty_people_win_once_and_sixteen_of_them_twice(self):
        winners = self.draw(HEADER + equal_people(60))["winners"]
        self.assertEqual([w["draw"] for w in winners], ["200"] * 60 + ["R2"] * 16)
        self.assertEqual([w["amount"] for w in winners[60:]], [200] * 16)
        self.assertEqual(len(set(codes(winners[:60]))), 60)
        self.assertEqual(len(set(codes(winners[60:]))), 16)

    def test_seventy_six_people_or_more_win_at_most_once(self):
        for people in (76, 100):
            winners = self.draw(HEADER + equal_people(people))["winners"]
            self.assertEqual([w["draw"] for w in winners], ["200"] * 76)
            self.assertEqual(len(set(codes(winners))), 76)

    def test_the_lowest_prizes_move_down_and_are_drawn_first(self):
        # Two people for the six prizes of "5000" and "1000": 5000 and one 1000 stay,
        # four of 1000 move to "500", are drawn before its own 20 and keep their amount.
        people = equal_people(2, "200+500+1000") + equal_people(98, "200+500", first=3)
        winners = self.draw(HEADER + people)["winners"]
        self.assertEqual(
            [(w["draw"], w["n"], w["amount"]) for w in winners],
            [("1000", 1, 5000), ("1000", 2, 1000)]
            + [("500", n, 1000) for n in range(1, 5)]
            + [("500", n, 500) for n in range(5, 25)]
            + [("200", n, 200) for n in range(1, 51)],
        )


class Replacements(CheckTest):
    # 78 people with one ticket each, all in "200": 76 win and two are left.
    # Ticket t is then the t-th person still in, counted from 0. Worked out by hand:
    # n=1 draws ticket 9 of 78, code 0000000a; n=2 draws ticket 5 of 77, code 00000006.
    PEOPLE = HEADER + equal_people(78)
    FIRST, SECOND = "0000000a", "00000006"

    def without_prize(self, people=PEOPLE):
        winners = codes(self.draw(people)["winners"])
        rows = people.splitlines()[1:]
        return [row[:8] for row in rows if row[:8] not in winners]

    def test_two_freed_prizes_worked_out_by_hand(self):
        left = self.without_prize()
        output = self.draw(self.PEOPLE, excluded=[self.FIRST, self.SECOND])
        replacements = output["replacements"]

        self.assertEqual(codes(output["winners"][:2]), [self.FIRST, self.SECOND])
        self.assertEqual(
            replacements["seed"],
            "5ed3c2df6c980da04761a7124cf214717b5bbb24193bb60d9ca0f137fbd9cc54",
        )
        [order] = replacements["orders"]
        self.assertEqual(order["draw"], "N-200")
        self.assertEqual(len(order["order"]), 76)
        # The 74 with a prize are drawn after the two without one, and n goes on.
        others = [
            code for code in (f"{i:08x}" for i in range(1, 79))
            if code not in [self.FIRST, self.SECOND, *left]
        ]
        self.assertEqual(
            order["order"][:3],
            [
                {"n": 1, "ticket": 0, "code": left[0]},   # ticket 0 of 2
                {"n": 2, "ticket": 0, "code": left[1]},   # ticket 0 of 1
                {"n": 3, "ticket": 23, "code": others[23]},  # ticket 23 of 74
            ],
        )
        # The highest freed prize goes to the first in the order.
        self.assertEqual(
            replacements["prizes"],
            [
                {"draw": "200", "n": 1, "amount": 5000, "from": self.FIRST, "to": left[0]},
                {"draw": "200", "n": 2, "amount": 1000, "from": self.SECOND, "to": left[1]},
            ],
        )

    def test_others_without_a_prize_come_before_those_with_one(self):
        # 100 people with one ticket each. Only 00000001 is in "5000", wins it and is
        # excluded. Of the 99 others, 75 win in "200" and 24 have no prize.
        people = HEADER + equal_people(1, "200+500+1000+5000") + equal_people(99, first=2)
        left = self.without_prize(people)
        winners = sorted(codes(self.draw(people)["winners"])[1:])
        replacements = self.draw(people, excluded=["00000001"])["replacements"]

        self.assertEqual(
            replacements["seed"],
            "15c63708d38ba5c2f0c8b255c21a9a252ed5999f712108545e3c8100c40eed4d",
        )
        [order] = replacements["orders"]
        self.assertEqual(order["draw"], "N-5000")
        self.assertEqual(len(order["order"]), 99)
        # n=1 draws ticket 20 of 24, n=2 ticket 0 of 23, n=25 ticket 6 of 75.
        self.assertEqual(
            order["order"][:2],
            [
                {"n": 1, "ticket": 20, "code": left[20]},
                {"n": 2, "ticket": 0, "code": left[0]},
            ],
        )
        self.assertEqual(sorted(codes(order["order"][:24])), left)
        self.assertEqual(order["order"][24], {"n": 25, "ticket": 6, "code": winners[6]})
        self.assertEqual(replacements["prizes"][0]["to"], left[20])

    def test_one_person_excluded_in_several_draws_worked_out_by_hand(self):
        replacements = self.draw(THREE_PEOPLE, excluded=["b7e0d915"])["replacements"]
        self.assertEqual(
            replacements["seed"],
            "d91ff53563637acaa02126e348fd6d2368797bcfa2fd4f75f54860883ced5bac",
        )
        # b7e0d915 won "5000" and one prize in each of the 24 full rounds and "R26".
        self.assertEqual(
            [order["draw"] for order in replacements["orders"]],
            ["N-5000"] + [f"N-R{i}" for i in range(2, 27)],
        )
        # Both others have a prize. Tickets: 1a2b3c4d 0-2, 3fa94c1e 3-7.
        self.assertEqual(
            replacements["orders"][0]["order"],
            [
                {"n": 1, "ticket": 7, "code": "3fa94c1e"},
                {"n": 2, "ticket": 0, "code": "1a2b3c4d"},
            ],
        )
        self.assertEqual(
            replacements["orders"][1]["order"],
            [
                {"n": 1, "ticket": 4, "code": "3fa94c1e"},
                {"n": 2, "ticket": 0, "code": "1a2b3c4d"},
            ],
        )
        self.assertEqual(
            replacements["prizes"][:2],
            [
                {"draw": "5000", "n": 1, "amount": 5000, "from": "b7e0d915", "to": "3fa94c1e"},
                {"draw": "R2", "n": 2, "amount": 1000, "from": "b7e0d915", "to": "3fa94c1e"},
            ],
        )

    def test_a_replacement_of_an_earlier_draw_has_a_prize_in_the_next(self):
        # 60 people in "500" compete for 26 prizes, then 74 for the 50 prizes of "200".
        people = HEADER + equal_people(60, "200+500") + equal_people(40, first=61)
        winners = self.draw(people)["winners"]
        left = set(self.without_prize(people))
        excluded = [winners[0]["code"], winners[26]["code"]]
        replacements = self.draw(people, excluded=excluded)["replacements"]

        n_500, n_200 = (codes(order["order"]) for order in replacements["orders"])
        in_500 = {code for code in left if code <= "0000003c"}
        self.assertTrue(set() < in_500 < left)  # so "N-500" has all three groups
        self.assertEqual(set(n_500[: len(in_500)]), in_500)
        self.assertEqual(set(n_500[: len(left)]), left)
        self.assertEqual(len(set(n_500)), 98)
        left.discard(n_500[0])
        self.assertEqual(set(n_200[: len(left)]), left)
        self.assertEqual(
            [prize["to"] for prize in replacements["prizes"]], [n_500[0], n_200[0]]
        )

    def test_the_order_starts_again_when_prizes_outnumber_people(self):
        # Everybody but two is excluded: 74 or more prizes for two people.
        excluded = [f"{i:08x}" for i in range(3, 79)]
        replacements = self.draw(self.PEOPLE, excluded=excluded)["replacements"]
        order = codes(replacements["orders"][0]["order"])
        self.assertEqual(sorted(order), ["00000001", "00000002"])
        receivers = [prize["to"] for prize in replacements["prizes"]]
        self.assertGreaterEqual(len(receivers), 74)
        self.assertEqual(receivers[:5], [order[0], order[1], order[0], order[1], order[0]])

    def test_everybody_excluded_leaves_the_prizes_without_a_winner(self):
        excluded = ["1a2b3c4d", "3fa94c1e", "b7e0d915"]
        replacements = self.draw(THREE_PEOPLE, excluded=excluded)["replacements"]
        self.assertEqual(replacements["orders"][0], {"draw": "N-5000", "order": []})
        self.assertEqual({prize["to"] for prize in replacements["prizes"]}, {None})

    def test_nobody_excluded_draws_no_replacements(self):
        # The seed is the one worked out for these people above.
        self.assertEqual(
            self.draw(self.PEOPLE, excluded=[])["replacements"],
            {
                "seed": "5ed3c2df6c980da04761a7124cf214717b5bbb24193bb60d9ca0f137fbd9cc54",
                "orders": [],
                "prizes": [],
            },
        )

    def test_an_excluded_person_who_won_nothing_frees_no_prize(self):
        left = self.without_prize()
        output = self.draw(self.PEOPLE, excluded=[left[0]])
        self.assertEqual(output["replacements"]["orders"], [])
        self.assertEqual(output["replacements"]["prizes"], [])
        # But is not drawn as a replacement for somebody else.
        output = self.draw(self.PEOPLE, excluded=[left[0], self.FIRST])
        self.assertNotIn(left[0], codes(output["replacements"]["orders"][0]["order"]))


class LaterExclusions(CheckTest):
    def receivers(self, people, excluded, later):
        """The replacements' order, and who has the freed prizes in the end."""
        replacements = self.draw(people, excluded=excluded, later=later)["replacements"]
        order = codes(replacements["orders"][0]["order"])
        return order, [prize["to"] for prize in replacements["prizes"]]

    def test_the_prize_goes_to_the_first_without_a_prize(self):
        # 79 people: three have no prize, and two of them replace the first two winners.
        people = HEADER + equal_people(79)
        excluded = codes(self.draw(people)["winners"][:2])
        order, to = self.receivers(people, excluded, later=[])
        self.assertEqual(to, [order[0], order[1]])
        # The second in the order has a prize already, so the third gets this one.
        after, to = self.receivers(people, excluded, later=[order[0]])
        self.assertEqual(after, order)
        self.assertEqual(to, [order[2], order[1]])
        # Now everybody has a prize. The third got one last, so the fourth is next.
        _, to = self.receivers(people, excluded, later=[order[0], order[2]])
        self.assertEqual(to, [order[3], order[1]])

    def test_a_prize_passed_to_somebody_without_one_counts_as_the_last(self):
        # The same people. When the first is excluded, the third has no prize and gets
        # one, so the third is last. The second is excluded next: everybody has a prize,
        # and the fourth follows the third. The third is not next after the second.
        people = HEADER + equal_people(79)
        excluded = codes(self.draw(people)["winners"][:2])
        order, _ = self.receivers(people, excluded, later=[])
        _, to = self.receivers(people, excluded, later=order[:2])
        self.assertEqual(to, [order[2], order[3]])

    def test_somebody_with_two_replacement_prizes_frees_both(self):
        # 3fa94c1e replaced b7e0d915 in "5000" and "R2", worked out by hand above.
        _, to = self.receivers(THREE_PEOPLE, ["b7e0d915"], later=["3fa94c1e"])
        self.assertEqual(set(to), {"1a2b3c4d"})
        _, to = self.receivers(THREE_PEOPLE, ["b7e0d915"], later=["3fa94c1e", "1a2b3c4d"])
        self.assertEqual(set(to), {None})


class PassedOnWhenEverybodyHasAPrize(CheckTest):
    """Step 8: the prize goes to the next after whoever got one from the order last.

    Ten people with one ticket each win ten prizes in "200" and in "R2", and six of
    them are excluded, so each of these orders hands out six prizes among four people.
    The orders were worked out with sha256sum, and who gets each prize by hand from
    the rules, before check.py followed them. Below, 1 to 4 stand for 00000001 to
    00000004, and "last" is who got a prize from the order last.

    "N-200" has the tickets 2 of 4, 1 of 3, 0 of 2 and 0 of 1: the order is 3 2 1 4.
    "N-R2" has the tickets 3 of 4, 1 of 3, 1 of 2 and 0 of 1: the order is 4 2 3 1.
    """

    def assert_receivers(self, draw, order, later, receivers):
        people = HEADER + equal_people(10)
        excluded = [f"{i:08x}" for i in range(5, 11)]
        later = [f"{i:08x}" for i in later]
        replacements = self.draw(people, excluded=excluded, later=later)["replacements"]
        [drawn] = [o["order"] for o in replacements["orders"] if o["draw"] == f"N-{draw}"]
        self.assertEqual(codes(drawn), [f"{i:08x}" for i in order])
        self.assertEqual(
            [prize["to"] for prize in replacements["prizes"] if prize["draw"] == draw],
            [i and f"{i:08x}" for i in receivers],
        )

    def test_the_prizes_of_one_person_go_to_different_people(self):
        self.assert_receivers("200", [3, 2, 1, 4], [], [3, 2, 1, 4, 3, 2])
        # Last is 2. The first prize of 3 goes to 1, the next after 2; the other to 4.
        self.assert_receivers("200", [3, 2, 1, 4], [3], [1, 2, 1, 4, 4, 2])

    def test_it_starts_again_after_the_end_and_skips_the_excluded(self):
        # As above, then last is 4, the end of the order. 4 had two prizes: from the
        # start, 3 is excluded, so 2 gets the first of them and 1 the other.
        self.assert_receivers("200", [3, 2, 1, 4], [3, 4], [1, 2, 1, 2, 1, 2])

    def test_each_order_has_its_own_last(self):
        self.assert_receivers("R2", [4, 2, 3, 1], [], [4, 2, 3, 1, 4, 2])
        # Last in "N-200" is 4 by now, but here it is 2: 3 is excluded, so 1 is next.
        self.assert_receivers("R2", [4, 2, 3, 1], [3], [4, 2, 1, 1, 4, 2])
        # Last is 1, the end. 2 gets the first prize of 4; 3 is skipped, 1 gets the other.
        self.assert_receivers("R2", [4, 2, 3, 1], [3, 4], [2, 2, 1, 1, 1, 2])

    def test_the_only_one_left_gets_every_prize_and_then_nobody(self):
        self.assert_receivers("200", [3, 2, 1, 4], [3, 4, 1], [2] * 6)
        self.assert_receivers("200", [3, 2, 1, 4], [3, 4, 1, 2], [None] * 6)


class Refusals(CheckTest):
    def assert_refused(self, result, file, line):
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")
        self.assertIn(f"{file}, line {line}:", result.stderr)

    def test_a_list_in_any_other_format(self):
        good = b"3fa94c1e,47,200+500\n"
        head = HEADER.encode()
        cases = {
            "empty file": (b"", 1),
            "BOM": (b"\xef\xbb\xbf" + head + good, 1),
            "CRLF": ((head + good).replace(b"\n", b"\r\n"), 1),
            "CRLF in one row": (head + good[:-1] + b"\r\n", 2),
            "another header": (b"kod,listky\n" + good, 1),
            "header without LF": (head[:-1], 1),
            "no final LF": (head + good[:-1], 2),
            "empty last row": (head + good + b"\n", 3),
            "code of 7 characters": (head + good[1:], 2),
            "upper case": (head + good.upper(), 2),
            "repeated code": (head + good + good, 3),
            "descending codes": (head + good + b"1a2b3c4d,1,200\n", 3),
            "0 tickets": (head + b"3fa94c1e,0,200\n", 2),
            "2^53 tickets": (head + b"3fa94c1e,9007199254740992,200\n", 2),
            "2^53 tickets together": (
                head + b"1a2b3c4d,1,200\n" + b"3fa94c1e,9007199254740991,200\n", 3
            ),
            "a number of 5000 digits": (head + b"3fa94c1e," + b"9" * 5000 + b",200\n", 2),
            "leading zero": (head + b"3fa94c1e,07,200\n", 2),
            "negative tickets": (head + b"3fa94c1e,-1,200\n", 2),
            "space": (head + b"3fa94c1e, 1,200\n", 2),
            "no draws": (head + b"3fa94c1e,1,\n", 2),
            "without 200": (head + b"3fa94c1e,1,500\n", 2),
            "unknown draw": (head + b"3fa94c1e,1,200+300\n", 2),
            "repeated draw": (head + b"3fa94c1e,1,200+200\n", 2),
            "wrong order of draws": (head + b"3fa94c1e,1,200+1000+500\n", 2),
            "extra column": (head + b"3fa94c1e,1,200,x\n", 2),
        }
        for name, (content, line) in cases.items():
            with self.subTest(name):
                self.assert_refused(self.run_draw(content), "seznam.csv", line)

    def test_an_excluded_file_in_any_other_format(self):
        cases = {
            "CRLF": (b"kod\r\nb7e0d915\r\n", 1),
            "no final LF": (b"kod\nb7e0d915", 2),
            "code not on the list": (b"kod\nb7e0d915\n00000000\n", 3),
            "repeated code": (b"kod\nb7e0d915\nb7e0d915\n", 3),
        }
        self.write("seznam.csv", THREE_PEOPLE)
        for name, (content, line) in cases.items():
            with self.subTest(name):
                self.write("vyrazeni.csv", content)
                result = self.check(
                    "seznam.csv", "--randomness", RANDOMNESS, "--excluded", "vyrazeni.csv",
                    "--replacement-randomness", REPLACEMENT_RANDOMNESS,
                )
                self.assert_refused(result, "vyrazeni.csv", line)

    def test_a_later_code_that_holds_no_replacement_prize(self):
        # b7e0d915 is excluded; 3fa94c1e gets the prize of "5000", as shown above.
        cases = {
            "not on the list": (["b7e0d915"], ["00000000"], 2),
            "in both files": (["b7e0d915"], ["b7e0d915"], 2),
            "twice": (["b7e0d915"], ["3fa94c1e", "3fa94c1e"], 3),
            "nobody was excluded": ([], ["3fa94c1e"], 2),
        }
        for name, (excluded, later, line) in cases.items():
            with self.subTest(name):
                result = self.run_draw(THREE_PEOPLE, excluded=excluded, later=later)
                self.assert_refused(result, "later.csv", line)

    def test_a_wrong_command_line(self):
        self.write("seznam.csv", THREE_PEOPLE)
        self.write("vyrazeni.csv", "kod\n")
        start = ["seznam.csv", "--randomness", RANDOMNESS]
        cases = {
            "no randomness": ["seznam.csv"],
            "31 bytes": ["seznam.csv", "--randomness", "01" * 31],
            "not hex": ["seznam.csv", "--randomness", "xy" * 32],
            "capital letters": ["seznam.csv", "--randomness", "AB" * 32],
            "excluded alone": start + ["--excluded", "vyrazeni.csv"],
            "replacement randomness alone": start + ["--replacement-randomness", RANDOMNESS],
            "later alone": start + ["--excluded-later", "vyrazeni.csv"],
            "a list that is not there": ["nic.csv", "--randomness", RANDOMNESS],
        }
        for name, arguments in cases.items():
            with self.subTest(name):
                result = self.check(*arguments)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, "")
                self.assertNotIn("Traceback", result.stderr)


if __name__ == "__main__":
    unittest.main()
