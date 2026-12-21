import copy
from unittest import mock
from tests.backend import test_image_ready_collect as rc


class TestSelectionCost(rc.ReadyCollectTests):
    def test_list_selection_work_does_not_grow_with_inactive_history(self):
        owned = self.rendered_not_collected(self.project_scope)
        foreign = self.rendered_not_collected(rc.SCRATCH)
        store = self.handoff(self.project_scope).producer_jobs()
        source = store.get_job(owned)
        snapshots = [source['request_snapshot'], store.get_job(foreign)['request_snapshot']]
        select = self.api._oldest_owned_collect_rows

        def measure_selection():
            samples = []

            def observe(owner_scope, jobs, states, exclude):
                ticks = 0
                connect = jobs._connect

                def progress():
                    nonlocal ticks
                    ticks += 1
                    return 0

                def counted_connection():
                    db = connect()
                    db.set_progress_handler(progress, 100)
                    return db

                with mock.patch.object(jobs, '_connect', counted_connection):
                    rows = select(owner_scope, jobs, states, exclude)
                samples.append((ticks, [row['image_producer_job_id'] for row in rows]))
                return rows

            async def status(_):
                return None

            coordinator = self.handoff(self.project_scope).producer_coordinator()
            with mock.patch.object(self.api, '_READY_COLLECT_LAST_TRY', {}), \
                    mock.patch.object(self.api, '_oldest_owned_collect_rows', observe), \
                    mock.patch.object(coordinator, 'status', status):
                self.listed(self.project_scope)
            self.assertEqual(len(samples), 1)
            return samples[0]

        connection = store._connect()
        try:
            connection.execute('BEGIN IMMEDIATE')
            for i in range(199):
                key = f'cost-{i}'
                fresh = store._make_job(key, key, snapshots[0])
                job = copy.deepcopy(source)
                for field in ('image_producer_job_id', 'idempotency_key', 'client_request_id'):
                    job[field] = fresh[field]
                job['provider']['prompt_id'] = f'cost-prompt-{i}'
                job['provider']['client_request_id'] = fresh['client_request_id']
                job['submit_reconciliation']['provider_prompt_id'] = job['provider']['prompt_id']
                job['submit_reconciliation']['client_request_id'] = fresh['client_request_id']
                job['submit_intent']['client_request_id'] = fresh['client_request_id']
                store._insert_job(connection, job)
            connection.execute('COMMIT')
            small, expected = measure_selection()
            self.assertEqual(len(expected), 200)
            self.assertEqual(expected[0], owned)
            self.assertNotIn(foreign, expected)

            connection.execute('BEGIN IMMEDIATE')
            for i in range(199, 9998):
                key = f'cost-{i}'
                store._insert_job(connection, store._make_job(key, key, snapshots[i % 2]))
            # Inactive history is older than ready work: LIMIT cannot hide a full scan.
            connection.execute("UPDATE image_producer_jobs SET rowid = rowid + 10000 WHERE state = 'ready'")
            connection.execute('COMMIT')
        finally:
            connection.close()

        large, actual = measure_selection()
        self.assertEqual(actual, expected)
        self.assertGreater(small, 0)
        # Same ready rows: permit one progress interval of rounding, not work per historical row.
        self.assertLessEqual(large, small + 1, f'SQLite work (100 VM steps/tick): {small} -> {large}')


for _name in dir(rc.ReadyCollectTests):
    if _name.startswith('test_') and _name not in TestSelectionCost.__dict__:
        setattr(TestSelectionCost, _name, None)
