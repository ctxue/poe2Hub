import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('prepare_pob', Path(__file__).with_name('prepare-pob.py'))
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)

class PinnedPatchTests(unittest.TestCase):
    def test_exact_context_and_new_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'a.lua').write_text('before\nold\nafter\n')
            prepare.apply_patch(root, '--- a/src/a.lua\n+++ b/src/a.lua\n@@ -1,3 +1,3 @@\n before\n-old\n+new\n after\n')
            self.assertEqual((root / 'a.lua').read_text(), 'before\nnew\nafter\n')
            prepare.apply_patch(root, '--- /dev/null\n+++ b/src/b.lua\n@@ -0,0 +1 @@\n+return 1\n')
            self.assertEqual((root / 'b.lua').read_text(), 'return 1\n')
            with self.assertRaises(ValueError):
                prepare.write(root, '../outside', b'bad')
            with self.assertRaises(ValueError):
                prepare.apply_patch(root, '--- a/src/a.lua\n+++ b/src/a.lua\n@@ -1 +1 @@\n-missing\n+bad\n')

if __name__ == '__main__':
    unittest.main()
