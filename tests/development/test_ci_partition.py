import json
import os
from pathlib import Path
import subprocess
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[2]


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
