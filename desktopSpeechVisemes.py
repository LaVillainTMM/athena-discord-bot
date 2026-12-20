"""Local speech telemetry; never carries text, audio or account data."""

from collections import deque
import re
import threading
import time

SESSION = re.compile(r'[0-9a-f]{24}')

EVENT = re.compile(
    rb'V ([0-9]{1,2}) ([0-9]{1,2}) ([0-9]{1,4}) ([0-9]{1,5})'
)


def valid_event(values):
    return (
        isinstance(values, (tuple, list))
        and len(values) == 4
        and all(type(v) is int for v in values)
        and 0 <= values[0] <= 21
        and 0 <= values[1] <= 21
        and 1 <= values[2] <= 5000
        and 0 <= values[3] <= 65000
    )


def parse_event(raw):
    match = EVENT.fullmatch(raw.rstrip(b'\r\n'))

    if match:
        values = tuple(map(int, match.groups()))

        if valid_event(values):
            return values

    return None


class SpeechStream:

    def __init__(self, session, pipe=None):
        self.session = session
        self.lock = threading.Lock()
        self.ready = None
        self.failed = False
        self.latest = None
        self.count = 0
        self.sent = None
        self.done = threading.Event()

        if pipe is not None:
            threading.Thread(
                target=self.read,
                args=(pipe,),
                daemon=True
            ).start()

    def feed(self, raw, now):
        with self.lock:

            if raw.rstrip(b'\r\n') == b'R' and self.ready is None:
                self.ready = now

            elif raw.rstrip(b'\r\n') == b'F':
                self.failed = True

            else:
                event = parse_event(raw)

                if event and (
                    self.latest is None
                    or event[3] >= self.latest[0][3]
                ):
                    self.latest = (event, now)
                    self.count += 1

    def read(self, pipe):
        try:
            with pipe:
                long_line = False

                while True:
                    raw = pipe.readline(129)

                    if not raw:
                        return

                    if (
                        not long_line
                        and len(raw) <= 128
                        and raw.endswith(b'\n')
                    ):
                        self.feed(raw, time.monotonic())

                    long_line = not raw.endswith(b'\n')

        except (OSError, ValueError):
            with self.lock:
                self.failed = True

        finally:
            self.done.set()

    def update(self, now):
        with self.lock:

            mode = (
                'timed' if self.latest else
                'fallback' if self.failed or (
                    self.ready is not None
                    and now-self.ready >= 1.25
                ) else 'pending'
            )

            key = (mode, self.count)

            if key == self.sent:
                return None

            self.sent = key

            frame = dict(
                cmd='speech',
                active=True,
                session=self.session,
                mode=mode
            )

            if self.latest:
                frame['event'], frame['stamp'] = self.latest

            return frame

    def stop_frame(self):
        return dict(
            cmd='speech',
            active=False,
            session=self.session
        )

    def status(self):
        with self.lock:
            return (
                f'Timed visemes received: {self.count}.'
                if self.count else
                'No timed visemes received; this voice may use approximate motion.'
            )


class FaceSpeech:
    """Track one speech session and discard expired or reordered telemetry."""

    def __init__(self):
        self.session = None
        self.retired = deque(maxlen=32)
        self.until = 0
        self.mode = 'pending'
        self.event = None

    def apply(self, frame, now):
        active = frame.get('active')

        if type(active) is not bool:
            return

        session = frame.get('session', 'legacy')

        if not isinstance(session, str) or (
            session != 'legacy'
            and not SESSION.fullmatch(session)
        ):
            return

        if not active:

            if session == self.session:

                if session != 'legacy':
                    self.retired.append(session)

                self.session = None
                self.event = None

            return

        mode = frame.get(
            'mode',
            'fallback' if session == 'legacy' else None
        )

        if (
            mode not in ('pending', 'fallback', 'timed')
            or session in self.retired
        ):
            return

        if mode == 'timed':
            event = frame.get('event')
            stamp = frame.get('stamp')

            if (
                not valid_event(event)
                or type(stamp) not in (int, float)
                or not now-65 <= stamp <= now+.1
                or (
                    session == self.session
                    and self.event
                    and (
                        event[3] < self.event[0][3]
                        or stamp < self.event[1]
                    )
                )
            ):
                return

        if session != self.session:

            if self.session not in (None, 'legacy'):
                self.retired.append(self.session)

            self.session = session
            self.until = now + 65
            self.mode = 'pending'
            self.event = None

        if now >= self.until:
            return

        if mode == 'timed':
            self.event = (tuple(event), stamp)

        elif self.mode == 'timed':
            return

        self.mode = mode

    def snapshot(self, now):

        if self.session is None or now >= self.until:
            return (None,), dict(active=False)

        packet = self.event

        key = (self.session, self.mode, packet)

        result = dict(
            active=True,
            session=self.session,
            mode=self.mode
        )

        if packet:
            event, stamp = packet
            age = max(0, round((now-stamp)*1000))

            if age < event[2]+100:
                result.update(
                    event=event,
                    age=age
                )

        return key, result
