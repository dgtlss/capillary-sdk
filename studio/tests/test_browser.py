"""Database grants are scoped to a picker result, never a path from the renderer."""
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import launch


class BrowserTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.session = Path(folder.name).resolve()
        self.panel = launch.Studio(self.session, launch.ROOT / "templates/basic")
        self.file = self.session / "Local # data.sqlite"
        db = sqlite3.connect(self.file)
        with db:
            db.execute('CREATE TABLE "A ""table" (id INTEGER PRIMARY KEY, "x""y" TEXT, data BLOB, missing)')
            db.execute('CREATE TABLE empty (name TEXT)')
            db.execute('CREATE VIEW secrets AS SELECT 1')
            db.executemany('INSERT INTO "A ""table" VALUES (?, ?, ?, NULL)',
                           [(i, "<img>" + "x"*400, b"data") for i in range(30)])
        db.close()

    def ask(self):
        with patch("launch.choose_database", return_value=str(self.file)):
            self.panel.dispatch("db-open", "", 0)
        return self.panel.state["database"]

    def test_explicit_selection_and_scoped_data(self):
        with patch("launch.choose_database", return_value=None) as picker:
            self.panel.dispatch("db-open", "", 0)
            with self.assertRaises(ValueError):
                self.panel.dispatch("db-open", str(self.file), 0)
            picker.assert_called_once()
        self.assertNotIn("database", self.panel.state)
        with self.assertRaises(ValueError):
            self.panel.dispatch("db-table", "", 0)
        self.ask()
        self.panel.dispatch("select", "", 1)
        self.assertNotIn("database", self.panel.state)
        self.assertIsNone(self.panel.browser)
        self.panel.smoke = True
        with self.assertRaises(ValueError):
            self.ask()

    def test_paging_is_read_only(self):
        original = self.file.read_bytes()
        page = self.ask()
        self.assertEqual(page["tables"], ['A "table', "empty"])
        self.assertEqual(len(page["rows"]),25)
        self.assertEqual(page["rows"][0], ["0","<img>"+"x"*155+"…",{"bytes":4},None])
        self.assertTrue(page["columns"][0]["primary"])
        self.assertNotIn(str(self.session),json.dumps(page))
        self.panel.dispatch("db-next","",0)
        self.assertEqual(self.panel.state["database"]["rows"][0][0],"25")
        self.panel.dispatch("db-back","",0)
        self.assertEqual(self.panel.state["database"]["offset"],0)
        self.panel.dispatch("db-table","",0,1)
        self.assertEqual(self.panel.state["database"]["rows"],[])
        for value in [-1,99,True,"SELECT *"]:
            with self.assertRaises(ValueError):
                self.panel.dispatch("db-table","",0,value)
        self.panel.dispatch("db-close","",0)
        self.assertNotIn("database", self.panel.state)
        self.assertEqual(self.file.read_bytes(),original)
        self.assertEqual(list(self.session.iterdir()),[self.file])

    def test_rejects_active_invalid_and_replaced_files(self):
        self.ask()
        wal = Path(str(self.file)+"-wal")
        wal.touch()
        with self.assertRaisesRegex(ValueError,"checkpoint"):
            self.ask()
        wal.unlink()
        self.file.write_bytes(b"x"*200)
        with self.assertRaisesRegex(ValueError,"changed"):
            self.panel.dispatch("db-next","",0)
        with self.assertRaisesRegex(ValueError,"Cannot read"):
            self.ask()
        self.file.unlink()
        with self.assertRaises(FileNotFoundError):
            self.ask()
        self.assertFalse(self.file.exists())
