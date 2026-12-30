#!/usr/bin/env python3
"""Bounded, read-only CI notification. A result is never integration credit."""
import argparse
import datetime
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import uuid

DEFAULT_INVENTORY = Path(__file__).with_name('ci-required-checks.json')
TERMINAL_FAILURES = {'failure', 'cancelled', 'timed_out', 'action_required', 'stale', 'startup_failure', 'skipped', 'neutral'}


class IdentityError(ValueError):
    pass


def atomic(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.tmp')
    with temporary.open('w') as handle:
        json.dump(value, handle, indent=2)
        handle.write('\n')
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temporary, path)
    descriptor = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


class GitHub:
    def __init__(self, executable, repo):
        self.executable = executable
        self.repo = repo

    def get(self, path):
        response = subprocess.run([self.executable, 'api', f'repos/{self.repo}/{path}'], capture_output=True, text=True, timeout=40)
        if response.returncode:
            # Never echo credential-bearing command output.
            raise RuntimeError('GitHub read failed')
        return json.loads(response.stdout)

    def pages(self, path, key):
        rows = []
        for page in range(1, 21):
            separator = '&' if '?' in path else '?'
            payload = self.get(f'{path}{separator}per_page=100&page={page}')
            batch = payload[key]
            rows.extend(batch)
            if len(batch) < 100:
                return rows
        raise RuntimeError('GitHub pagination bound exceeded')


def validate_run(run, repo, sha, event, run_id=None, attempt=None):
    if run.get('repository', {}).get('full_name', '').lower() != repo.lower():
        raise IdentityError('Run repository mismatch')
    if run.get('head_sha') != sha or run.get('event') != event:
        raise IdentityError('Run SHA/event mismatch')
    if run_id is not None and run.get('id') != run_id:
        raise IdentityError('Run ID mismatch')
    if attempt is not None and run.get('run_attempt') != attempt:
        raise IdentityError('Run attempt changed; use an explicit new watch')


def job_record(job):
    return {key: job.get(key) for key in ['id', 'name', 'status', 'conclusion', 'head_sha', 'run_id', 'run_attempt', 'html_url']} | {
        'failedSteps': [{'number': step.get('number'), 'name': str(step.get('name', ''))[:180], 'conclusion': step.get('conclusion')}
                        for step in job.get('steps', []) if step.get('conclusion') in TERMINAL_FAILURES and step.get('conclusion') != 'skipped'][:5]
    }


def complete_state(run, jobs, expected):
    """Missing jobs never pass, including when another workflow finished first."""
    names = [job['name'] for job in jobs]
    if len(names) != len(set(names)) or set(names) - set(expected):
        raise IdentityError('Unexpected or duplicate jobs in required workflow')
    if any(job.get('status') == 'completed' and job.get('conclusion') in TERMINAL_FAILURES for job in jobs):
        return 'failure'
    if run.get('status') == 'completed' and run.get('conclusion') != 'success':
        return 'failure'
    if set(names) == set(expected) and run.get('status') == 'completed' and run.get('conclusion') == 'success' and all(job.get('status') == 'completed' and job.get('conclusion') == 'success' for job in jobs):
        return 'success'
    return None


def inspect(api, args, inventory):
    if args.pull_request:
        pr = api.get(f'pulls/{args.pull_request}')
        # Only positive owner-repository/current-head evidence suppresses obsolete work.
        if pr.get('head', {}).get('repo', {}).get('full_name', '').lower() != args.repo.lower():
            raise IdentityError('PR head repository mismatch')
        if pr['head']['sha'] != args.sha:
            args.superseded_by = pr['head']['sha']
            return 'superseded', [], []
    if args.job:
        job = api.get(f'actions/jobs/{args.job}')
        if job.get('id') != args.job or job.get('head_sha') != args.sha:
            raise IdentityError('Job identity mismatch')
        if job.get('name') != args.job_name:
            raise IdentityError('Job name mismatch')
        if args.run and job.get('run_id') != args.run[0]:
            raise IdentityError('Job run mismatch')
        run = api.get(f"actions/runs/{job['run_id']}")
        validate_run(run, args.repo, args.sha, args.event, attempt=args.attempt)
        if run.get('path', '').split('/')[-1].split('@')[0] not in inventory or job['name'] not in inventory[run['path'].split('/')[-1].split('@')[0]]:
            raise IdentityError('Job workflow/name absent from expected inventory')
        if job.get('run_attempt', 1) > run['run_attempt'] or (args.attempt and job.get('run_attempt') != args.attempt):
            raise IdentityError('Job attempt mismatch')
        state = None
        if job['status'] == 'completed':
            state = 'success' if job['conclusion'] == 'success' else 'failure'
        return state, [job_record(job)], [run_record(run)]
    runs = ([api.get(f'actions/runs/{run_id}') for run_id in args.run] if args.run else
            api.pages(f'actions/runs?head_sha={args.sha}&event={args.event}', 'workflow_runs'))
    if args.run and [r.get('id') for r in runs] != args.run:
        raise IdentityError('Explicit run ID mismatch')
    selected = {}
    for run in runs:
        filename = run.get('path', '').split('/')[-1].split('@')[0]
        if filename not in inventory:
            if args.run:
                raise IdentityError('Explicit run is not in the expected workflow inventory')
            continue
        validate_run(run, args.repo, args.sha, args.event, attempt=args.attempt)
        if args.run and filename in selected:
            raise IdentityError('Duplicate explicitly selected workflow')
        if filename not in selected or (run['id'], run['run_attempt']) > (selected[filename]['id'], selected[filename]['run_attempt']):
            selected[filename] = run
    states, records, identities = [], [], []
    for filename, run in selected.items():
        jobs = api.pages(f"actions/runs/{run['id']}/jobs?filter=latest", 'jobs')
        for job in jobs:
            if job.get('run_id') != run['id'] or job.get('head_sha') != args.sha or not 1 <= job.get('run_attempt', 1) <= run['run_attempt']:
                raise IdentityError('Job does not belong to expected run/SHA/attempt')
        states.append(complete_state(run, jobs, inventory[filename]))
        records.extend(job_record(job) for job in jobs)
        identities.append(run_record(run))
    if 'failure' in states:
        return 'failure', records, identities
    if set(selected) == set(inventory) and all(state == 'success' for state in states):
        return 'success', records, identities
    return None, records, identities


def run_record(run):
    return {key: run.get(key) for key in ['id', 'run_attempt', 'head_sha', 'event', 'path', 'status', 'conclusion', 'html_url']}


def parser():
    result = argparse.ArgumentParser(description=__doc__)
    result.add_argument('--repo', required=True)
    result.add_argument('--sha', required=True, help='Exact expected head SHA, including job/run modes')
    result.add_argument('--event', required=True, choices=['push', 'pull_request', 'workflow_dispatch', 'schedule'])
    result.add_argument('--job', type=int)
    result.add_argument('--job-name')
    result.add_argument('--run', type=int, action='append', default=[])
    result.add_argument('--attempt', type=int)
    result.add_argument('--pull-request', type=int)
    result.add_argument('--inventory', type=Path, default=DEFAULT_INVENTORY)
    result.add_argument('--workflow', action='append', default=[], help='Explicit expected workflow filename subset')
    result.add_argument('--output', type=Path, required=True)
    result.add_argument('--gh', default=shutil.which('gh') or 'gh')
    result.add_argument('--interval', type=int, default=60)
    result.add_argument('--initial-delay', type=int, default=0)
    result.add_argument('--timeout', type=int, default=14400)
    result.add_argument('--notify', action='store_true')
    result.add_argument('--wake-thread')
    result.add_argument('--wake-host', default='local')
    result.add_argument('--checkpoint', type=Path, required=True)
    return result


def notify(args, result):
    if result['state'] == 'superseded':
        return  # Durable obsolete result retained; no unnecessary model wake.
    if args.notify and shutil.which('notify-send'):
        try:
            subprocess.run(['notify-send', '--app-name=Eventor CI', f"Eventor CI: {result['state']}", str(args.output)], timeout=5, check=False, capture_output=True)
        except (OSError, subprocess.TimeoutExpired):
            pass
    if args.wake_thread:
        # Wake helper owns exclusive claim, durable acceptance/uncertain-delivery record.
        subprocess.run(['python3', str(Path(__file__).with_name('ci_wake.py')), '--thread', args.wake_thread,
                        '--host', args.wake_host, '--result', str(args.output.resolve()), '--checkpoint', str(args.checkpoint.resolve())], check=True, timeout=150)


def main(argv=None):
    cli = parser()
    args = cli.parse_args(argv)
    if not re.fullmatch(r'[\w.-]+/[\w.-]+', args.repo) or not re.fullmatch(r'[a-f0-9]{40}', args.sha):
        cli.error('Use a valid repository and full SHA')
    if args.interval < 30 or args.timeout < 1 or args.initial_delay < 0 or any(n < 1 for n in args.run + [n for n in [args.job, args.attempt, args.pull_request] if n is not None]):
        cli.error('Invalid timing or identity')
    if args.job and not args.job_name:
        cli.error('--job-name is required in job mode')
    if args.job and len(args.run) > 1 or args.attempt and not (args.run or args.job) or args.pull_request and args.event != 'pull_request':
        cli.error('Incompatible identity constraints')
    if args.wake_thread:
        uuid.UUID(args.wake_thread)
    if args.output.exists():
        cli.error('Output already exists; retain it and choose a unique result path')
    inventory = json.loads(args.inventory.read_text())['workflows']
    if args.workflow:
        if not set(args.workflow) <= inventory.keys():
            cli.error('Unknown expected workflow')
        inventory = {key: inventory[key] for key in args.workflow}
    if not inventory or any(not names or len(names) != len(set(names)) for names in inventory.values()):
        cli.error('Expected complete workflow/job inventory required')
    api, start = GitHub(args.gh, args.repo), time.monotonic()
    errors, rows, runs, error_type = 0, [], [], None
    if args.initial_delay:
        time.sleep(min(args.initial_delay, args.timeout))
    while time.monotonic() - start < args.timeout:
        try:
            state, rows, runs = inspect(api, args, inventory)
            errors = 0
            if state:
                break
        except IdentityError as error:
            state, error_type = 'monitor_error', str(error)
            break
        except (RuntimeError, OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.TimeoutExpired) as error:
            errors += 1
            error_type = type(error).__name__
            if errors >= 5:
                state = 'monitor_error'
                break
        time.sleep(min(args.interval, max(0, args.timeout - (time.monotonic() - start))))
    else:
        state = 'timeout'
    receipt = {'repository': args.repo, 'sha': args.sha, 'event': args.event, 'job': args.job, 'attempt': args.attempt,
               'requestedRuns': args.run, 'pullRequest': args.pull_request, 'supersededBy': getattr(args, 'superseded_by', None),
               'state': state, 'observedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'runs': runs,
               'checks': rows, 'monitorError': error_type if state == 'monitor_error' else None}
    atomic(args.output, receipt)
    notify(args, receipt)
    print(json.dumps({'state': state, 'result': str(args.output)}), flush=True)
    return 0 if state in ['success', 'superseded'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
