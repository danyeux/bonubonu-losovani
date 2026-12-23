"""Run check.py many times in one process, because starting Python for every list is slow.

compare.mjs uses it. Each line of input is a command line for check.py, as a JSON array.
Each line of output is the result of check.py, or "refused" when it stopped with a message.
"""

import io
import json
import sys
from contextlib import redirect_stdout

import check

for line in sys.stdin:
    sys.argv = ["check.py", *json.loads(line)]
    printed = io.StringIO()
    try:
        with redirect_stdout(printed):
            check.main()
        result = json.loads(printed.getvalue())
    except SystemExit:
        result = "refused"
    print(json.dumps(result), flush=True)
