"""Verify Defect click history SQL with fake connections only."""
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import defect_click_history as history

INFO = {"DB_HOST": "unused", "DB_PORT": 0, "DB_NAME": "unused", "DB_USER": "unused", "DB_PASSWORD": ""}


class HistoryTest(unittest.TestCase):
    def fixture(self):
        connection = MagicMock()
        connection.__enter__.return_value = connection
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.execute.return_value = 1
        return connection, cursor, MagicMock(return_value=connection)

    def test_single_parameterized_insert_and_20_character_limit(self):
        for value, expected in [("ALL", "all"), ("all", "all"), ("가" * 20, "가" * 20), ("가" * 21, "가" * 20), ("A" * 19 + "😀Z", "A" * 19 + "😀"), ("O'HARE", "O'HARE")]:
            with self.subTest(value=value):
                connection, cursor, connect = self.fixture()
                with patch.object(history, "load_db_info", return_value=INFO):
                    result = history.save_history({"lineName": "TEST", "prcGroup": value, "knoxId": "verified"}, connect)
                self.assertEqual(result, {"ok": True, "affectedRows": 1})
                cursor.execute.assert_called_once()
                sql, params = cursor.execute.call_args.args
                self.assertEqual(sql, "INSERT INTO `clicked_history_defect` VALUES (%s, %s, %s, %s)")
                self.assertEqual(params[:2], ("TEST", expected))
                self.assertEqual(params[3], "verified")
                self.assertRegex(params[2], r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")
                connection.commit.assert_called_once()

    def test_failed_or_empty_insert_does_not_commit(self):
        for result in [0, RuntimeError("synthetic failure")]:
            connection, cursor, connect = self.fixture()
            if isinstance(result, Exception):
                cursor.execute.side_effect = result
            else:
                cursor.execute.return_value = result
            with patch.object(history, "load_db_info", return_value=INFO):
                with self.assertRaises(RuntimeError):
                    history.save_history({"lineName": "TEST", "prcGroup": "ETCH", "knoxId": "verified"}, connect)
            connection.commit.assert_not_called()


if __name__ == "__main__":
    unittest.main()
