"""Track browser reads and interrupt a running query when its caller cancels."""

from collections import OrderedDict
from contextlib import contextmanager
from threading import BoundedSemaphore, Condition, Lock

from report_builder.dataset_definition import InvalidDefinition, ModelUnavailable


class QueryCancelled(Exception):
    """The caller abandoned its read."""


class QueryRead:
    def __init__(self):
        self.watcher = Condition()
        self.cancelled = False
        self.interrupt = None

    def check(self):
        if self.cancelled:
            raise QueryCancelled()

    @contextmanager
    def watch(self, interrupt):
        with self.watcher:
            self.check()
            self.interrupt = interrupt
        try:
            yield
        finally:
            with self.watcher:
                self.interrupt = None
                self.watcher.notify_all()
        self.check()

    def cancel(self):
        with self.watcher:
            if self.cancelled:
                return
            self.cancelled = True
            if self.interrupt:
                self.interrupt()
                # A cancel can cross the first SQL statement on the wire.
                if not self.watcher.wait_for(lambda: self.interrupt is None, timeout=0.05):
                    self.interrupt()


class QueryReads:
    def __init__(self):
        self.lock = Lock()
        self.slots = BoundedSemaphore(2)  # Reserve HTTP workers for cancellation and other requests.
        self.active = {}
        self.cancelled = OrderedDict()

    @contextmanager
    def start(self, token):
        read = QueryRead()
        if not self.slots.acquire(blocking=False):
            raise ModelUnavailable("Two reads are already running. Try again in a moment.")
        try:
            if token:
                with self.lock:
                    if token in self.cancelled:
                        raise QueryCancelled()
                    if token in self.active:
                        raise InvalidDefinition("Duplicate read request.")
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
