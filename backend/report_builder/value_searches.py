"""Track browser value searches so a superseded request can interrupt its read."""

from collections import OrderedDict
from contextlib import contextmanager
from threading import BoundedSemaphore, Lock

from report_builder.dataset_definition import InvalidDefinition, ModelUnavailable, SearchCancelled


class ValueRead:
    def __init__(self):
        self.lock = Lock()
        self.cancelled = False
        self.interrupt = None

    def check(self):
        if self.cancelled:
            raise SearchCancelled()

    @contextmanager
    def watch(self, interrupt):
        with self.lock:
            self.check()
            self.interrupt = interrupt
        try:
            yield
        finally:
            with self.lock:
                self.interrupt = None
        self.check()

    def cancel(self):
        with self.lock:
            self.cancelled = True
            if self.interrupt:
                self.interrupt()


class ValueReads:
    def __init__(self):
        self.lock = Lock()
        self.slots = BoundedSemaphore(2)
        self.active = {}
        self.cancelled = OrderedDict()

    @contextmanager
    def start(self, token):
        read = ValueRead()
        if not self.slots.acquire(blocking=False):
            raise ModelUnavailable("Two filter searches are already running. Retry in a moment.")
        try:
            if token:
                with self.lock:
                    if token in self.cancelled:
                        raise SearchCancelled()
                    if token in self.active:
                        raise InvalidDefinition("Duplicate filter search.")
                    self.active[token] = read
            try:
                yield read
                read.check()
            finally:
                with self.lock:
                    self.active.pop(token, None)
        finally:
            self.slots.release()

    def cancel(self, token):
        with self.lock:
            read = self.active.get(token)
            self.cancelled[token] = None
            if len(self.cancelled) > 128:
                self.cancelled.popitem(last=False)
        if read:
            read.cancel()
