import argparse
import copy
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/dev'))
import ci_watch as watch
import ci_wake as wake

SHA = 'a' * 40
RUN = {'id': 10, 'run_attempt': 2, 'head_sha': SHA, 'event': 'push', 'repository': {'full_name': 'Test/repo'}, 'path': '.github/workflows/a.yml', 'status': 'completed', 'conclusion': 'success'}
JOB = {'id': 11, 'run_id': 10, 'run_attempt': 1, 'head_sha': SHA, 'name': 'A', 'status': 'completed', 'conclusion': 'success'}


class FakeAPI:
    def __init__(self, routes):
        self.routes = routes

    def get(self, path):
        return copy.deepcopy(self.routes[path])

    def pages(self, path, key):
        return copy.deepcopy(self.routes[path])


def args(**changes):
    return argparse.Namespace(repo='Test/repo', sha=SHA, event='push', job=None, job_name=None, run=[], attempt=None, pull_request=None, **changes)


class OutcomeTests(unittest.TestCase):
    def test_completeness_and_unexpected_jobs(self):
        self.assertEqual(watch.complete_state(RUN, [JOB], ['A']), 'success')
        self.assertIsNone(watch.complete_state(RUN, [JOB], ['A', 'B']))
        self.assertIsNone(watch.complete_state({**RUN, 'status': 'in_progress'}, [JOB], ['A']))
        for jobs in [[JOB, JOB], [JOB, {**JOB, 'name': 'Other'}]]:
            with self.assertRaises(watch.IdentityError):
                watch.complete_state(RUN, jobs, ['A'])

    def test_all_non_success_conclusions_fail(self):
        for conclusion in watch.TERMINAL_FAILURES:
            with self.subTest(conclusion=conclusion):
                self.assertEqual(watch.complete_state(RUN, [{**JOB, 'conclusion': conclusion}], ['A']), 'failure')
        self.assertEqual(watch.complete_state({**RUN, 'conclusion': 'cancelled'}, [], ['A']), 'failure')

    def test_no_success_before_other_required_workflow_appears(self):
        api = FakeAPI({f'actions/runs?head_sha={SHA}&event=push': [RUN], 'actions/runs/10/jobs?filter=latest': [JOB]})
        self.assertIsNone(watch.inspect(api, args(), {'a.yml': ['A'], 'later.yml': ['B']})[0])
        self.assertEqual(watch.inspect(api, args(), {'a.yml': ['A']})[0], 'success')

    def test_run_identity_and_attempt_are_exact(self):
        for change in [{'head_sha': 'b'*40}, {'event': 'pull_request'}, {'repository': {'full_name': 'Other/repo'}}, {'run_attempt': 3}, {'id': 30}]:
            with self.subTest(change=change), self.assertRaises(watch.IdentityError):
                watch.validate_run({**RUN, **change}, 'Test/repo', SHA, 'push', 10, 2)

    def test_partial_rerun_keeps_previous_successful_jobs_but_records_attempt(self):
        api = FakeAPI({'actions/runs/10': RUN, 'actions/runs/10/jobs?filter=latest': [JOB]})
        a = args();a.run=[10];a.attempt=2
        state, rows, runs = watch.inspect(api, a, {'a.yml': ['A']})
        self.assertEqual(state, 'success');self.assertEqual(rows[0]['run_attempt'], 1);self.assertEqual(runs[0]['run_attempt'], 2)
        api.routes['actions/runs/10/jobs?filter=latest'][0]['run_attempt'] = 3
        with self.assertRaises(watch.IdentityError):
            watch.inspect(api, a, {'a.yml': ['A']})

    def test_wrong_job_or_run_fails(self):
        for change in [{'head_sha': 'b'*40}, {'id': 12}, {'name': 'Unexpected'}, {'run_id': 12}]:
            a=args();a.job=11;a.job_name='A';a.run=[10]
            api=FakeAPI({'actions/jobs/11': {**JOB, **change}, 'actions/runs/10': RUN})
            with self.assertRaises(watch.IdentityError):watch.inspect(api,a,{'a.yml':['A']})

    def test_superseded_requires_positive_current_pr_head_evidence(self):
        a=args();a.event='pull_request';a.pull_request=1
        api=FakeAPI({'pulls/1': {'head': {'sha': 'b'*40, 'repo': {'full_name': 'Test/repo'}}}})
        self.assertEqual(watch.inspect(api,a,{'a.yml':['A']})[0],'superseded')
        api.routes['pulls/1']['head']['repo']['full_name']='Other/repo'
        with self.assertRaises(watch.IdentityError):watch.inspect(api,a,{'a.yml':['A']})

    def test_superseded_does_not_wake_and_failure_does(self):
        a=args();a.notify=False;a.wake_thread='id';a.wake_host='local';a.output=Path('/tmp/result');a.checkpoint=Path('/tmp/checkpoint')
        with patch.object(watch.subprocess,'run') as run:
            watch.notify(a, {'state':'superseded'});run.assert_not_called()
            watch.notify(a, {'state':'failure'});run.assert_called_once()

    def test_failure_context_is_bounded_metadata(self):
        row=watch.job_record({**JOB,'steps':[{'name':'Synthetic check','number':3,'conclusion':'failure','private':'excluded'}]})
        self.assertEqual(row['failedSteps'],[{'name':'Synthetic check','number':3,'conclusion':'failure'}])

    def test_transient_error_bound_creates_durable_monitor_error(self):
        with tempfile.TemporaryDirectory() as directory:
            output=Path(directory)/'result.json'
            with patch.object(watch,'inspect',side_effect=RuntimeError('private failure')), patch.object(watch.time,'monotonic',return_value=0), patch.object(watch.time,'sleep'), patch.object(watch,'notify') as notify:
                status=watch.main(['--repo','Test/repo','--sha',SHA,'--event','push','--output',str(output),'--checkpoint','/checkpoint'])
                self.assertEqual(status,1);self.assertEqual(json.loads(output.read_text())['state'],'monitor_error');notify.assert_called_once()
            self.assertNotIn('private',output.read_text())

    def test_timeout_creates_durable_failure_notification(self):
        with tempfile.TemporaryDirectory() as directory:
            output=Path(directory)/'result.json'
            with patch.object(watch.time,'monotonic',side_effect=[0,2]),patch.object(watch,'notify') as notify:
                status=watch.main(['--repo','Test/repo','--sha',SHA,'--event','push','--timeout','1','--output',str(output),'--checkpoint','/checkpoint'])
                self.assertEqual(status,1);self.assertEqual(json.loads(output.read_text())['state'],'timeout');notify.assert_called_once()


class DeliveryTests(unittest.TestCase):
    def test_atomic_result_and_exclusive_notification(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'result.json'
            watch.atomic(path,{'state':'success','repository':'Test/repo','sha':SHA,'runs':[RUN]})
            calls=[]
            def accepted(message):
                calls.append(message)
                return {'threadId':'thread','turnId':'confirmed-turn'}
            self.assertEqual(wake.deliver('thread','local',path,Path('/checkpoint'),accepted),'accepted')
            self.assertEqual(wake.deliver('thread','local',path,Path('/checkpoint'),calls.append),'already_claimed')
            self.assertEqual(len(calls),1)
            self.assertIn('NOT an integration receipt',calls[0]['prompt'])
            self.assertLess(len(calls[0]['prompt']),700)
            self.assertEqual(json.loads(path.with_suffix('.wake.json').read_text())['state'],'accepted')

    def test_uncertain_delivery_is_retained_and_never_retried_automatically(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'result.json';watch.atomic(path,{'state':'failure','repository':'Test/repo','sha':SHA})
            def uncertain(_):raise TimeoutError('private response omitted')
            with patch('shutil.which',return_value=None),self.assertRaises(TimeoutError):wake.deliver('thread','local',path,Path('/checkpoint'),uncertain)
            record=json.loads(path.with_suffix('.wake.json').read_text())
            self.assertEqual(record['state'],'delivery_unknown');self.assertNotIn('private',str(record))
            self.assertEqual(wake.deliver('thread','local',path,Path('/checkpoint'),uncertain),'already_claimed')


if __name__=='__main__':unittest.main()
