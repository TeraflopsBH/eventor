#!/usr/bin/env python3
"""Check that partitioning preserves every pre-split command and its order."""
import collections
import json
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]


def verify(root=ROOT):
    inventory = json.loads((root / 'scripts/dev/ci-postgres-inventory.json').read_text())
    workflow = yaml.safe_load((root / '.github/workflows/contracts-and-database.yml').read_text())
    jobs = workflow['jobs']
    baseline = inventory['steps']
    by_name = {step['name']: step for step in baseline}
    assert len(by_name) == len(baseline), 'Duplicate original step names'
    additions = inventory.get('additions', {})
    assert set(additions) <= set(inventory['groups']), 'Added acceptance must have an owned isolated group'
    added_names = [step['name'] for steps in additions.values() for step in steps]
    assert len(set(added_names)) == len(added_names) and not set(added_names).intersection(by_name), 'Duplicate added test names'
    moved = set()
    for key, names in inventory['groups'].items():
        assert not moved.intersection(names), 'A test is assigned twice'
        moved.update(names)
        actual = jobs[key]['steps']
        expected = [baseline[i] for i in [0, 1, 2, 17, 18, 46, 50]]
        expected += [by_name[name] for name in names]
        expected += additions.get(key, [])
        assert actual == expected, f'{key}: changed commands, order, flags, environment or prerequisites'
        assert jobs[key]['services'] == jobs['postgres-legacy']['services']
        assert jobs[key]['env'] == jobs['postgres-legacy']['env']
        assert 'needs' not in jobs[key], 'Acceptance must have independent service/database ownership'
    assert jobs['postgres-legacy']['steps'] == [step for step in baseline if step['name'] not in moved], 'Legacy prerequisites/order changed'
    aggregate = jobs['postgres']
    expected = {'postgres-legacy', *inventory['groups']}
    assert set(aggregate['needs']) == expected
    assert aggregate['if'] == '${{ always() }}'
    assert aggregate['name'] == 'PostgreSQL 18.6 migrations, RLS and concurrency'
    assert all(not step.get('continue-on-error') and 'if' not in step for key in expected for step in jobs[key]['steps'] if 'if' not in by_name.get(step['name'], {})), 'Unexpected test skip/soft failure'
    print(f'PASS all {len(baseline)} original PostgreSQL steps preserved plus {len(added_names)} explicitly inventoried additions across {len(expected)} independent groups')


if __name__ == '__main__':
    verify()
