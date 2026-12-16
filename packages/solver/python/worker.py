"""The private binary channel used by Python solvers."""

import json
import logging
import os
import signal
import struct
import sys
import traceback
from time import monotonic

from case_data import StudyError


def serve(pipe, info, prepare, selection=None):
    if selection is not None:
        info = {**info, "selection": True}
    pipe.write(json.dumps(info, allow_nan=False).encode() + b"\n")
    pipe.flush()

    # Publish the header immediately and batch short rows between live updates.
    pending, last = bytearray(), 0

    def emit(data):
        nonlocal last
        pipe.write(struct.pack("<i", len(data)))
        pipe.write(data)
        pipe.flush()
        last = monotonic()

    def flush():
        if pending:
            emit(pending)
            pending.clear()

    def send(data):
        if not pending and (len(data) >= 65536 or not last):
            emit(data)
            return
        pending.extend(data)
        if len(pending) >= 65536 or monotonic() - last >= 0.04:
            flush()

    run = None
    for request in sys.stdin.buffer:
        if request == b"\n":
            try:
                last = 0
                seconds = run()
                stats = {} if seconds is None else {"solveSeconds": seconds}
                trailer = json.dumps(stats, allow_nan=False).encode() + b"\n"
                flush()
                pipe.write(struct.pack("<i", 0) + trailer)
            except Exception as error:  # noqa: BLE001 - only study errors are safe to publish
                flush()
                if isinstance(error, StudyError):
                    message = str(error).encode()
                else:
                    traceback.print_exc()
                    message = b"The solver stopped before completing the study."
                pipe.write(struct.pack("<i", -len(message)) + message)
            run = None
        else:
            run = None
            try:
                job = json.loads(request)
                settings = job["settings"]
                if job["loadOnly"]:
                    selection.load_case(settings["system_model_file"])
                    if "state_file" in settings:
                        selection.load_state(settings["state_file"])
                else:
                    run = prepare(settings, send)
                pipe.write(b"ready\n")
            except Exception as error:  # noqa: BLE001 - isolate a failed preparation
                message = None
                if isinstance(error, StudyError):
                    message = str(error)
                elif isinstance(error, (ValueError, TypeError, KeyError, IndexError, ArithmeticError)):
                    message = "The case, state or study settings are incompatible with this solver."
                else:
                    traceback.print_exc()
                pipe.write(json.dumps(message).encode() + b"\n")
        pipe.flush()


if __name__ == "__main__":
    # Reserve stdout before loading numerical libraries. Go owns shutdown.
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    pipe = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    logging.basicConfig(level=logging.ERROR)
    sys.path.insert(0, sys.argv[1])
    from run import session

    with session() as app:
        serve(pipe, *app)
