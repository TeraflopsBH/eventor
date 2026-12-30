#!/usr/bin/env python3
"""One terminal notification through the official desktop app-tools bridge."""
import argparse
import json
import os
from pathlib import Path
import selectors
import subprocess
import time
import uuid

from ci_watch import atomic

LAUNCH = '/usr/lib/chatgpt/resources/plugins/openai-bundled/plugins/codex-app-tools/scripts/launch_codex_app_tools_mcp'
SERVER = '/usr/lib/chatgpt/resources/plugins/openai-bundled/plugins/codex-app-tools/server.mjs'


def call_app(arguments=None):
    process = subprocess.Popen([LAUNCH, SERVER], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.DEVNULL, text=True, bufsize=1)

    def send(value):
        process.stdin.write(json.dumps(value) + '\n')
        process.stdin.flush()

    def receive(identifier):
        deadline = time.monotonic() + 45
        selector = selectors.DefaultSelector()
        selector.register(process.stdout, selectors.EVENT_READ)
        try:
            while time.monotonic() < deadline:
                if not selector.select(max(0, deadline - time.monotonic())):
                    break
                line = process.stdout.readline()
                if not line:
                    raise RuntimeError('App tools connection closed')
                response = json.loads(line)
                if response.get('id') != identifier:
                    continue
                if 'error' in response:
                    raise RuntimeError('App tools rejected request')
                return response['result']
            raise TimeoutError('App tools response timed out; delivery may be uncertain')
        finally:
            selector.close()

    try:
        send({'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {
            'protocolVersion': '2024-11-05', 'capabilities': {},
            'clientInfo': {'name': 'eventor-ci-watcher', 'version': '2.0'}}})
        receive(1)
        send({'jsonrpc': '2.0', 'method': 'notifications/initialized'})
        send({'jsonrpc': '2.0', 'id': 2, 'method': 'tools/list', 'params': {}})
        listing = receive(2)
        if not any(tool['name'] == 'send_message_to_thread' for tool in listing['tools']):
            raise RuntimeError('App wake tool unavailable')
        if arguments is None:
            return {'bridgeConnected': True, 'wakeToolAvailable': True}
        send({'jsonrpc': '2.0', 'id': 3, 'method': 'tools/call', 'params': {
            'name': 'send_message_to_thread', 'arguments': arguments,
            '_meta': {'openai/threadId': os.environ.get('CODEX_THREAD_ID') or arguments['threadId']}}})
        response = receive(3)
        if response.get('isError'):
            raise RuntimeError('App message operation failed')
        for block in response.get('content', []):
            if block.get('type') != 'text':
                continue
            try:
                entry = json.loads(block['text'])
            except ValueError:
                continue
            if isinstance(entry, dict) and entry.get('threadId') == arguments['threadId'] and entry.get('turnId'):
                return {'threadId': entry['threadId'], 'turnId': entry['turnId']}
        raise RuntimeError('App did not confirm an accepted turn in the requested chat')
    finally:
        process.stdin.close()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait(timeout=3)


def terminal_prompt(result, result_path, checkpoint):
    identities = ', '.join(f"run {run['id']} attempt {run['run_attempt']}" for run in result.get('runs', []))
    return (f"EVENTOR_CI_TERMINAL: {result['state']} {result['repository']} SHA {result['sha']}; "
            f"{identities}; job {result.get('job')}. Result: {result_path}. Checkpoint: {checkpoint}. "
            "Reconcile live checkout/GitHub and follow the owning checkpoint. Notification only, NOT an integration receipt.")


def deliver(thread, host, result_path, checkpoint, sender=call_app):
    result = json.loads(result_path.read_text())
    if result.get('state') not in ['success', 'failure', 'timeout', 'monitor_error']:
        raise ValueError('Actionable terminal result required')
    receipt = result_path.with_suffix('.wake.json')
    record = {'state': 'claimed', 'thread': thread, 'host': host, 'result': str(result_path)}
    try:
        with receipt.open('x') as handle:
            json.dump(record, handle)
            handle.flush()
            os.fsync(handle.fileno())
    except FileExistsError:
        return 'already_claimed'
    descriptor = os.open(receipt.parent, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)
    try:
        confirmation = sender({'threadId': thread, 'hostId': host, 'prompt': terminal_prompt(result, result_path, checkpoint)})
        if not isinstance(confirmation, dict) or confirmation.get('threadId') != thread or not confirmation.get('turnId'):
            raise RuntimeError('Delivery was not confirmed for this thread')
        record['acceptedTurnId'] = confirmation['turnId']
        record['state'] = 'accepted'
        atomic(receipt, record)
        return 'accepted'
    except Exception as error:
        record.update(state='delivery_unknown', errorType=type(error).__name__)
        atomic(receipt, record)
        if __import__('shutil').which('notify-send'):
            subprocess.run(['notify-send', '--app-name=Eventor CI', 'CI chat delivery uncertain', str(receipt)], timeout=5, check=False)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--probe', action='store_true')
    parser.add_argument('--thread')
    parser.add_argument('--host', default='local')
    parser.add_argument('--result', type=Path)
    parser.add_argument('--checkpoint', type=Path)
    args = parser.parse_args()
    if args.probe:
        print(json.dumps(call_app()))
        return
    if not args.thread or not args.result or not args.checkpoint:
        parser.error('--thread, --result and --checkpoint required')
    uuid.UUID(args.thread)
    print(deliver(args.thread, args.host, args.result.resolve(), args.checkpoint.resolve()))


if __name__ == '__main__':
    main()
