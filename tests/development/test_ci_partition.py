import json
import os
from pathlib import Path
import subprocess
import importlib.util
import tempfile
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('ci_inventory', ROOT / 'scripts/dev/ci_inventory.py')
INVENTORY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(INVENTORY)


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        for relative in ['scripts/dev/ci-postgres-inventory.json', '.github/workflows/contracts-and-database.yml']:
            target = self.root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((ROOT / relative).read_bytes())

    def change(self, mutation):
        path = self.root / '.github/workflows/contracts-and-database.yml'
        workflow = yaml.safe_load(path.read_text())
        mutation(workflow['jobs'])
        path.write_text(yaml.safe_dump(workflow))

    def test_complete_original_and_added_inventory_passes(self):
        INVENTORY.verify(self.root)

    def test_missing_added_or_original_test_fails(self):
        inventory = json.loads((ROOT / 'scripts/dev/ci-postgres-inventory.json').read_text())
        cases = [('postgres-acceptance-4', 7), *[(group, -1) for group in inventory['additions']]]
        for group, index in cases:
            with self.subTest(group=group, index=index):
                path = self.root / '.github/workflows/contracts-and-database.yml'
                path.write_bytes((ROOT / '.github/workflows/contracts-and-database.yml').read_bytes())
                self.change(lambda jobs: jobs[group]['steps'].pop(index))
                with self.assertRaises(AssertionError):
                    INVENTORY.verify(self.root)

    def test_added_test_cannot_be_soft_failed_or_skipped(self):
        inventory = json.loads((ROOT / 'scripts/dev/ci-postgres-inventory.json').read_text())
        for group in inventory['additions']:
            for field, value in [('continue-on-error', True), ('if', '${{ false }}')]:
                with self.subTest(group=group, field=field):
                    path = self.root / '.github/workflows/contracts-and-database.yml'
                    path.write_bytes((ROOT / '.github/workflows/contracts-and-database.yml').read_bytes())
                    self.change(lambda jobs: jobs[group]['steps'][-1].update({field: value}))
                    with self.assertRaises(AssertionError):
                        INVENTORY.verify(self.root)


class AggregateTests(unittest.TestCase):
    def setUp(self):
        job = yaml.safe_load((ROOT / '.github/workflows/contracts-and-database.yml').read_text())['jobs']['postgres']
        self.command = job['steps'][0]['run']
        self.good = {key: {'result': 'success'} for key in job['needs']}

    def run_aggregate(self, values):
        return subprocess.run(['bash', '-e', '-c', self.command], env={**os.environ, 'GROUP_RESULTS': json.dumps(values)}, capture_output=True).returncode

    def test_only_complete_success_passes(self):
        self.assertEqual(self.run_aggregate(self.good), 0)
        for state in ['failure', 'cancelled', 'skipped', 'neutral', None]:
            with self.subTest(state=state):
                values = dict(self.good)
                values['postgres-legacy'] = {'result': state}
                self.assertNotEqual(self.run_aggregate(values), 0)

    def test_missing_extra_empty_and_malformed_fail(self):
        for values in [{}, {key: value for key, value in self.good.items() if key != 'postgres-legacy'}, {**self.good, 'unknown': {'result': 'success'}}]:
            self.assertNotEqual(self.run_aggregate(values), 0)
        self.assertNotEqual(subprocess.run(['bash', '-e', '-c', self.command], env={**os.environ, 'GROUP_RESULTS': 'broken'}, capture_output=True).returncode, 0)


if __name__ == '__main__':
    unittest.main()
