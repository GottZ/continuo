"""Lane w47-t1: the four seams the take-line invariants did not reach (cold review r7: H7-H10).

The four cr4 probes are rewritten here to assert the CORRECT outcome; the further tests the task names
follow each. Real temp ledger and line store, fake engine (nothing reaches ComfyUI); clocks are injected or rows aged,
no test sleeps for the real deadlines. The two-process test starts its own Python child and stops only that child.
"""
import asyncio
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import threading
import time
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, os.getcwd())
from tests.backend.test_w46_queue_video_line import LineRouteFixture  # noqa: E402

ALIVE = lambda _token: True  # noqa: E731 - the owner process still runs (hung, not gone)


class _T1(LineRouteFixture):
    def released_step_ends(self):
        """A step the starter gave up on still runs once it is released: wait for it, or it writes into the folder the
        fixture is deleting (Linux: Directory not empty)."""
        for thread in threading.enumerate():
            if thread.name == 'fs-video-line-step':
                thread.join(30)
                self.assertFalse(thread.is_alive(), 'the released step did not end')

    def second_on_the_line(self, prefix):
        """Take A ran and ended; take B waits at the head (its id answered)."""
        a = self.submit(f'{prefix}-a')
        b = self.submit(f'{prefix}-b', seed=2)
        self.end(a['details']['id'])
        return b['details']['id']

    def ledger_state(self, job):
        connection = self.api._comfy_store()._connect()
        try:
            return tuple(connection.execute('SELECT state, provider_job_id FROM studio_jobs WHERE studio_job_id = ?', (job,)).fetchone())
        finally:
            connection.close()

    def age_ledger(self, job, seconds):
        connection = self.api._comfy_store()._connect()
        try:
            connection.execute('UPDATE studio_jobs SET updated_at = ? WHERE studio_job_id = ?', (time.time() - seconds, job))
        finally:
            connection.close()

    def held_at_health(self):
        """Hold the starter after its ledger row is written and before the provider POST (the H7 seam)."""
        entered, release = threading.Event(), threading.Event()
        real = self.api._comfy_static_health

        async def health(*args, **kwargs):
            entered.set()
            await asyncio.to_thread(release.wait, 60)
            return await real(*args, **kwargs)
        return entered, release, mock.patch.object(self.api, '_comfy_static_health', health)

    def poll_as_other_process(self, job, *, found=False):
        """The real poll route as a process whose in-flight set is empty, the ledger row aged past the limit."""
        record = self.ledger(job)
        lookup = SimpleNamespace(kind='accepted', provider_job_id='comfy-found') if found else SimpleNamespace(kind='not_found')
        with mock.patch.object(self.api.time, 'time', return_value=record.updated_at + 301), \
                mock.patch.object(self.api, '_V4_SUBMITS_IN_FLIGHT', set()), \
                mock.patch.object(self.api._comfy_provider_module, 'comfy_recover_submit_v4', new=mock.AsyncMock(return_value=lookup)):
            return asyncio.run(self.api._poll_route_before_line(self.api.PollRequest(id=job, expected_project_id=None)))


# --- H7: send and give-up are exclusive on the ledger row -----------------------------------------------------------
class TestH7PostLedgerRace(_T1):
    def test_cr4_race_corrected_the_cancel_is_settled_and_no_prompt_is_sent(self):
        """cr4/test_postledger_race.py, same steps, correct outcome: the starter is held after its ledger row and before
        its POST; the cancel comes and recovery runs past the deadline. Recovery's settle ends the still-submitting
        ledger row by the compare-and-set a sender needs (cancelled), so the cancel is settled at once; the other
        process's lost-submit poll then finds the row ended; the released starter sends nothing."""
        job = self.second_on_the_line('h7c')
        before = self.prompts()
        entered, release, patcher = self.held_at_health()
        answers = []
        with patcher:
            t = threading.Thread(target=lambda: answers.append(self.step()))
            t.start()
            try:
                self.assertTrue(entered.wait(30))
                row = self.api._vq_get(job)
                self.assertEqual(row['submit_started'], 2)
                self.assertTrue(self.api._vq_cancel_intent(job))
                self.api._vq_recover(alive=ALIVE, now=lambda: row['claimed_at'] + self.api._VQ_STARTING_DEADLINE_SECONDS + 1)
                self.assertEqual(self.ledger_state(job), ('cancelled', None))
                self.assertEqual(self.api._vq_get(job)['cancel_requested'], 2)
                lost = self.poll_as_other_process(job)
                self.assertEqual(self.ledger(job).state, 'cancelled', lost)  # write-once: the poll changes nothing
                self.api._vq_recover(alive=ALIVE)
            finally:
                release.set()
                t.join(60)
        print('RACE:', 'line=', self.api._vq_get(job)['state'], 'cancel=', self.api._vq_get(job)['cancel_requested'],
              'ledger=', self.ledger(job).state, 'prompts_delta=', self.prompts() - before, 'step=', answers)
        self.assertEqual(self.prompts(), before, 'a prompt was sent after its cancel was settled')
        self.assertEqual(self.ledger_state(job), ('cancelled', None))
        self.assertEqual(self.api._comfy_store().active_rows('comfyui-local'), [])

    def test_lost_submit_gives_up_first_then_the_cancel_is_settled_and_nothing_is_sent(self):
        """The reverse order: the lost-submit rule ends the row by compare-and-set (failed); a cancel that comes after
        is settled on that ended row (it can never be sent); the held starter sends nothing."""
        job = self.second_on_the_line('h7s')
        before = self.prompts()
        entered, release, patcher = self.held_at_health()
        with patcher:
            t = threading.Thread(target=self.step)
            t.start()
            try:
                self.assertTrue(entered.wait(30))
                self.poll_as_other_process(job)
                self.assertEqual(self.ledger_state(job), ('failed', None))
                self.assertTrue(self.api._vq_cancel_intent(job))
                row = self.api._vq_get(job)
                self.api._vq_recover(alive=ALIVE, now=lambda: row['claimed_at'] + self.api._VQ_STARTING_DEADLINE_SECONDS + 1)
                self.assertEqual(self.api._vq_get(job)['cancel_requested'], 2)
            finally:
                release.set()
                t.join(60)
        self.assertEqual(self.prompts(), before)
        self.assertEqual(self.ledger_state(job), ('failed', None))

    def test_without_a_cancel_a_given_up_row_is_not_sent_and_frees_the_engine(self):
        job = self.second_on_the_line('h7n')
        before = self.prompts()
        entered, release, patcher = self.held_at_health()
        answers = []
        with patcher:
            t = threading.Thread(target=lambda: answers.append(self.step()))
            t.start()
            try:
                self.assertTrue(entered.wait(30))
                self.poll_as_other_process(job)
                self.assertEqual(self.ledger(job).state, 'failed')
            finally:
                release.set()
                t.join(60)
        self.assertEqual(self.prompts(), before)
        self.assertEqual(self.api._comfy_store().active_rows('comfyui-local'), [])

    def test_a_row_already_sending_is_never_ended_while_its_marker_is_found_and_its_cancel_reaches_the_engine(self):
        """Past the CAS (sending): the lost-submit rule binds the prompt found by marker instead of ending the row; a
        pending cancel is then carried out on the engine."""
        job = self.second_on_the_line('h7m')
        self.fake_client.submit_error = ConnectionResetError('lost answer')
        try:
            self.step()
        finally:
            self.fake_client.submit_error = None
        self.assertEqual(self.ledger_state(job), ('queued', None))  # sending: handed to ComfyUI, prompt id unknown
        line = self.api._vq_get(job)
        self.api._vq_write("UPDATE video_line SET cancel_requested = 1 WHERE studio_job_id = ?", (job,))
        self.assertEqual(line['state'], 'started')
        answer = self.poll_as_other_process(job, found=True)
        self.assertEqual(answer['details']['provider_job_id'], 'comfy-found', answer)
        self.api._vq_recover(alive=ALIVE)
        self.assertEqual(self.ledger(job).state, 'cancelled')
        self.assertIn(('cancel_prompt', 'comfy-found'), self.fake_client.calls)
        self.assertEqual(self.api._vq_get(job)['cancel_requested'], 2)

    def test_the_local_submit_is_bounded_and_gives_its_own_row_up(self):
        job = self.second_on_the_line('h7t')
        before = self.prompts()
        release = threading.Event()

        async def hung(*args, **kwargs):
            await asyncio.to_thread(release.wait, 30)
            raise RuntimeError('released')
        try:
            with mock.patch.object(self.api, '_comfy_static_health', hung), \
                    mock.patch.object(self.api, 'V4_LOCAL_SUBMIT_TIMEOUT_SECONDS', 0.5):
                self.step()
        finally:
            release.set()
        self.assertEqual(self.ledger_state(job), ('failed', None))
        self.assertEqual(self.ledger(job).reason_code, 'unreachable')
        self.assertEqual(self.prompts(), before)
        self.assertLess(self.api.V4_LOCAL_SUBMIT_TIMEOUT_SECONDS, self.api.V4_LOST_SUBMIT_LIMIT_SECONDS / 2)


class TestH7TwoProcesses(_T1):
    """A real child process holds the starter between its ledger row and the POST; this process ends the row (the
    lost-submit rule, as another Hermes would); then the child is released: it must not send."""

    def test_one_process_gives_up_the_other_cannot_send(self):
        job = self.second_on_the_line('h7p')
        barrier = Path(self.temp_dir.name) / 'h7p'
        barrier.mkdir()
        child = subprocess.Popen([sys.executable, __file__, str(barrier), str(self.api._vq_path()),
                                  str(self.api._comfy_store().path)], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                 text=True, cwd=os.getcwd())
        try:
            deadline = time.monotonic() + 120
            while not (barrier / 'at-seam').exists():
                self.assertIsNone(child.poll(), child.stderr.read()[-3000:] if child.poll() is not None else '')
                self.assertLess(time.monotonic(), deadline, 'the child never reached the seam')
                time.sleep(.02)
            self.assertEqual(self.ledger_state(job), ('submitting', None))
            self.poll_as_other_process(job)  # this process: the lost-submit rule, the child's in-flight set unseen
            self.assertEqual(self.ledger_state(job), ('failed', None))
            (barrier / 'go').write_text('1', encoding='utf-8')
            out, err = child.communicate(timeout=120)
        except BaseException:
            child.kill()
            child.communicate(timeout=60)
            raise
        self.assertEqual(child.returncode, 0, err[-3000:])
        report = json.loads(out.strip().splitlines()[-1])
        self.assertEqual(report['prompts'], 0, report)  # the child's engine never got the prompt
        self.assertEqual(self.ledger_state(job), ('failed', None))


# --- H8: migration never settles; recovery reconciles every unsettled cancel against the ledger -----------------------
class TestH8Migration(_T1):
    def drop_prepared(self):
        connection = sqlite3.connect(str(self.api._vq_path()))
        try:
            connection.execute('ALTER TABLE video_line DROP COLUMN prepared')
            connection.commit()
        finally:
            connection.close()

    def test_cr4_migration_corrected_an_active_ledger_job_is_cancelled_then_settled(self):
        """cr4/test_legacy_migration.py, correct outcome: the upgrade leaves the intent pending; recovery finds the
        active ledger job by its request id, cancels it on the engine and settles (ledger cancelled, cancel 2)."""
        job = self.submit('h8-legacy')['details']['id']
        self.api._vq_write("UPDATE video_line SET state='removed', cancel_requested=1 WHERE studio_job_id=?", (job,))
        self.drop_prepared()
        row = self.api._vq_get(job)  # runs the schema upgrade
        self.assertEqual(row['cancel_requested'], 1, 'the upgrade must not settle a cancel')
        self.assertFalse(self.ledger(job).is_terminal)
        self.api._vq_recover()
        self.assertEqual(self.ledger(job).state, 'cancelled')
        self.assertEqual(self.api._vq_get(job)['cancel_requested'], 2)
        self.assertEqual(self.fake_client.calls.count(('cancel_prompt', self.ledger(job).provider_job_id)), 1)

    def test_a_legacy_failed_row_without_a_ledger_row_is_settled_as_never_sent(self):
        a = self.submit('h8-a')
        b = self.submit('h8-b', seed=2)['details']['id']
        self.api._vq_write("UPDATE video_line SET state='failed', cancel_requested=3, settle_owner='999999:1'"
                           " WHERE studio_job_id=?", (b,))
        self.drop_prepared()
        self.assertEqual(self.api._vq_get(b)['cancel_requested'], 3)
        self.api._vq_recover(alive=lambda _t: False)
        row = self.api._vq_get(b)
        self.assertEqual((row['state'], row['cancel_requested']), ('failed', 2))
        with self.assertRaises(self.api._comfy_job_store_module.JobNotFoundError):
            self.ledger(b)
        self.assertFalse(self.ledger(a['details']['id']).is_terminal)  # the other take is untouched

    def test_an_interrupted_migration_restarts_and_recovery_still_reconciles(self):
        """The column was added, the process died before any recovery; the next start finds the intent pending and
        settles it against the ledger (here: the job had ended by itself before the cancel reached it)."""
        job = self.submit('h8-int')['details']['id']
        self.api._vq_write("UPDATE video_line SET state='removed', cancel_requested=1 WHERE studio_job_id=?", (job,))
        self.drop_prepared()
        self.api._vq_get(job)  # the upgrade ran (column added) ...
        self.end(job)  # ... the engine finished the take by itself meanwhile, and Hermes restarts
        self.assertEqual(self.api._vq_get(job)['cancel_requested'], 1)
        wakes = self.wakes
        self.api._vq_on_startup()
        self.assertEqual(self.wakes, wakes + 1, 'a start with an unsettled cancel must wake the starter')
        self.api._vq_recover()
        self.assertEqual(self.api._vq_get(job)['cancel_requested'], 2)
        self.assertEqual(self.ledger(job).state, 'failed')  # ended by itself; nothing more to stop


# --- H9: the starter cannot block its own recovery --------------------------------------------------------------------
class TestH9HungWorker(_T1):
    def run_worker(self):
        self.api._take_wake(self.api._VQ_LOCK, self.api._VQ_FLAG, self.api._VQ_THREADS, self.api._vq_worker,
                            't1-owned-worker', stale=self.api._vq_worker_stale)

    def test_cr4_hung_preparation_corrected_a_request_recovers_and_the_take_starts(self):
        """cr4/test_hung_worker.py, correct outcome: the starter hangs in a claimed preparation; past the deadline
        any request (here a poll) fences the claim and a wake replaces the silent starter; the take then starts once
        and the hung preparation's late writes miss."""
        job = self.second_on_the_line('h9p')
        self.api._vq_write("UPDATE video_line SET prepared = 0 WHERE studio_job_id = ?", (job,))
        entered, release = threading.Event(), threading.Event()
        original = self.api._vq_prepare_claimed
        calls = []

        def prepare(*args):
            calls.append(1)
            if len(calls) == 1:
                entered.set()
                release.wait(60)
            return original(*args)
        before = self.prompts()
        with mock.patch.object(self.api, '_vq_prepare_claimed', prepare), \
                mock.patch.object(self.api, '_VQ_POLL_SECONDS', 0.05), \
                mock.patch.object(self.api, '_vq_wake', lambda: self.run_worker()):
            self.run_worker()
            try:
                self.assertTrue(entered.wait(30))
                worker = self.api._VQ_THREADS[0]
                self.api._vq_write('UPDATE video_line SET claimed_at = ? WHERE studio_job_id = ?',
                                   (time.time() - self.api._VQ_STARTING_DEADLINE_SECONDS - 2, job))
                with self.api._VQ_LOCK:
                    self.api._VQ_FLAG['beat'] = time.time() - self.api._VQ_STARTING_DEADLINE_SECONDS - 2
                asyncio.run(self.api.poll(self.api.PollRequest(id=job, expected_project_id=None)))
                deadline = time.monotonic() + 30
                while self.prompts() == before and time.monotonic() < deadline:
                    time.sleep(.05)
                self.assertIsNot(self.api._VQ_THREADS[0], worker, 'a silent starter must be replaced')
                self.assertEqual(self.prompts(), before + 1)
                self.assertEqual(self.ledger(job).client_request_id, 'h9p-b')
            finally:
                release.set()
                self.api._vq_stop(timeout=30)
        self.assertEqual(self.prompts(), before + 1)  # the hung preparation, released, sent nothing more
        self.assertEqual(self.api._vq_get(job)['state'], 'started')

    def test_a_hung_submit_returns_the_starter_to_its_loop_and_the_take_is_not_lost(self):
        job = self.second_on_the_line('h9s')
        release = threading.Event()
        real = self.api._v4_submit_route
        calls = []

        async def hung(request):
            calls.append(1)
            if len(calls) == 1:
                await asyncio.to_thread(release.wait, 30)
            return await real(request)
        before = self.prompts()
        try:
            with mock.patch.object(self.api, '_v4_submit_route', hung), mock.patch.object(self.api, '_VQ_STEP_SECONDS', 0.5):
                started = time.monotonic()
                self.assertTrue(self.api._vq_run_step())
                self.assertLess(time.monotonic() - started, 20)
                row = self.api._vq_get(job)
                self.assertEqual((row['state'], row['claim_generation']), ('waiting', None))  # fenced, at its place
                self.assertTrue(self.api._vq_run_step())
        finally:
            release.set()
            self.released_step_ends()
        self.assertEqual(self.prompts(), before + 1)
        self.assertEqual(self.api._vq_get(job)['state'], 'started')

    def test_a_step_hung_in_synchronous_code_is_bounded_too(self):
        job = self.second_on_the_line('h9y')
        release = threading.Event()
        original = self.api._vq_begin_submit

        def stuck(*args):
            release.wait(30)
            return original(*args)
        try:
            with mock.patch.object(self.api, '_vq_begin_submit', stuck), \
                    mock.patch.object(self.api, '_VQ_STEP_HARD_SECONDS', 0.5):
                started = time.monotonic()
                self.assertTrue(self.api._vq_run_step())
                self.assertLess(time.monotonic() - started, 20)
            self.assertEqual(self.api._vq_get(job)['state'], 'waiting')
        finally:
            release.set()
            self.released_step_ends()
        self.assertEqual(self.api._vq_get(job)['state'], 'waiting')  # its late write missed

    def test_a_wake_replaces_a_starter_with_a_stale_heartbeat_and_the_old_one_leaves(self):
        gate, inside = threading.Event(), threading.Event()
        seen = []

        def blocking_worker():
            me = threading.current_thread().take_epoch
            seen.append(me)
            if len(seen) == 1:
                inside.set()
                gate.wait(30)
            return None
        flag = {'active': False, 'halt': False}
        threads, lock = [], threading.Lock()
        stale = lambda: time.time() - flag.get('beat', 0) > 1  # noqa: E731
        self.api._take_wake(lock, flag, threads, blocking_worker, 't1-a', stale=stale)
        self.assertTrue(inside.wait(10))
        first = threads[0]
        self.api._take_wake(lock, flag, threads, blocking_worker, 't1-b', stale=stale)
        self.assertIs(threads[0], first, 'a fresh heartbeat keeps the starter')
        flag['beat'] = time.time() - 5
        self.api._take_wake(lock, flag, threads, blocking_worker, 't1-c', stale=stale)
        self.assertIsNot(threads[0], first)
        self.assertEqual(seen[-1], flag['epoch'])
        gate.set()
        for thread in threads:
            thread.join(10)

    def test_the_line_mutex_is_timed_and_answers_busy(self):
        """Another thread hangs while holding the in-process line mutex: a submit answers busy within the bound (on
        the base it waited for ever: the thread is joined with a bound so the test fails instead of hanging)."""
        self.assertTrue(self.api._VQ_DB_LOCK.acquire())
        answers = []
        try:
            with mock.patch.object(self.api, '_VQ_BUSY_SECONDS', 0.2):
                t = threading.Thread(target=lambda: answers.append(self.submit('h9-lock')), daemon=True)
                t.start()
                t.join(20)
                self.assertFalse(t.is_alive(), 'a submit waited for ever on a held line mutex')
        finally:
            self.api._VQ_DB_LOCK.release()
            t.join(30)
        answer = answers[0]
        self.assertEqual((answer['reason_code'], answer['reason_text'], answer['details']), ('provider_busy', 'The take line is busy; try again', None))
        self.assertEqual(self.prompts(), 0)


# --- H10: any acknowledged row wakes a worker ---------------------------------------------------------------------------
class TestH10BusyDirect(_T1):
    def test_cr4_busy_direct_corrected_the_take_starts_without_any_further_call(self):
        """cr4/test_busy_direct.py, correct outcome: the direct start is committed, the line store is held through
        the fenced insert and the release; the answer is a receipt and the starter is woken; once the lock clears
        the take starts with no further call."""
        real_insert = self.api._vq_fenced_insert
        holder = sqlite3.connect(str(self.api._vq_path()), isolation_level=None, check_same_thread=False)

        def busy(crid, insert):
            holder.execute('BEGIN IMMEDIATE')
            return real_insert(crid, insert)
        try:
            with mock.patch.object(self.api, '_vq_fenced_insert', busy), mock.patch.object(self.api, '_VQ_BUSY_SECONDS', 0.1):
                result = self.submit('direct-busy')
        finally:
            if holder.in_transaction:
                holder.execute('ROLLBACK')
            holder.close()
        job = result['details']['id']
        self.assertEqual(result['details']['status'], 'waiting')
        self.assertGreaterEqual(self.wakes, 1, 'an acknowledged take must wake the starter')
        self.assertEqual(self.prompts(), 0)
        # The woken starter runs (the lock is free now): no poll, list or admission in between.
        self.assertTrue(self.step())
        self.assertEqual(self.ledger(job).client_request_id, 'direct-busy')
        self.assertEqual(self.prompts(), 1)
        self.assertEqual(self.api._vq_get(job)['state'], 'started')

    def test_any_error_after_commit_wakes_and_keeps_the_take(self):
        async def boom(_request):
            raise RuntimeError('broken after commit')
        with mock.patch.object(self.api, '_v4_submit_route_before_line', boom):
            result = self.submit('direct-err')
        self.assertEqual(result['details']['status'], 'waiting')
        self.assertGreaterEqual(self.wakes, 1)
        self.assertTrue(self.step())
        self.assertEqual(self.api._vq_get(result['details']['id'])['state'], 'started')
        self.assertEqual(self.prompts(), 1)

    def test_a_cancelled_request_after_commit_still_wakes(self):
        async def cancelled(_request):
            raise asyncio.CancelledError()
        with mock.patch.object(self.api, '_v4_submit_route_before_line', cancelled):
            with self.assertRaises(asyncio.CancelledError):
                self.submit('direct-cancel')
        self.assertGreaterEqual(self.wakes, 1)
        row = self.api._vq_get_by_request('direct-cancel')
        self.assertEqual(row['state'], 'starting')
        self.assertTrue(self.step())
        self.assertEqual(self.api._vq_get(row['studio_job_id'])['state'], 'started')


# --- Truthful texts -----------------------------------------------------------------------------------------------
class TestTexts(_T1):
    def test_texts_say_only_what_is_true(self):
        root = Path(__file__).resolve().parents[2]
        tools = (root / 'backend' / 'film-suite' / 'agent_tools.py').read_text(encoding='utf-8')
        cancel = next(line for line in tools.splitlines() if '"continuo_video_cancel"' in line)
        self.assertIn('ended by itself', cancel)
        self.assertNotIn('until the take is cancelled on the engine or proven never sent', cancel)
        submit = next(line for line in tools.splitlines() if '"continuo_video_submit"' in line)
        self.assertNotIn('nothing is added or sent', submit)
        self.assertIn('ended by itself', self.api._VQ_CANCEL_PENDING_TEXT)
        self.assertNotIn('or it never runs', self.api._VQ_CANCEL_PENDING_TEXT)
        disclosure = json.loads((root / 'scripts' / 'catalog-disclosures.json').read_text(encoding='utf-8'))
        line = next(entry for entry in json.dumps(disclosure).split('", "') if 'video-take line' in entry)
        self.assertIn('replaced', line)


def child_main():
    barrier, line_path, ledger_path = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    LineRouteFixture.setUpClass()
    fixture = LineRouteFixture('run')
    fixture.setUp()
    api = fixture.api
    api._vq_path = lambda: line_path
    api._comfy_job_store.close()
    api._comfy_job_store = api._comfy_job_store_module.JobStore(ledger_path)
    real = api._comfy_static_health

    async def held(*args, **kwargs):  # after the ledger row, before the POST
        (barrier / 'at-seam').write_text(api._vq_owner_token(), encoding='utf-8')
        while not (barrier / 'go').exists():
            await asyncio.sleep(.02)
        return await real(*args, **kwargs)
    api._comfy_static_health = held
    asyncio.run(api._vq_step())
    print(json.dumps({'prompts': len(fixture.fake_client.submit_bodies)}))


if __name__ == '__main__':
    child_main()
