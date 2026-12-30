"""Exercise saved-query replay via HTTP. Only Codex responses are simulated."""

import unittest

from tests import test_analyst as fixtures

# The refreshed CSV swaps the first two columns and changes the regional leader.
UPDATED = b"amount,region,comment,password\n50,N,x,hidden\n35,S,y,hidden\n80,S,z,hidden\n"


class ReplayTests(unittest.TestCase):
    def setUp(self):
        # Reuse the same isolated app, fake transport and real CSV import as the
        # analyst integration tests, without inheriting their test methods.
        self.app = fixtures.AnalystTests()
        self.addCleanup(self.app.doCleanups)
        self.app.setUp()
        self.base = self.app.project + "/tools/replay/"

    def refresh(self, data=UPDATED):
        token = self.app.client.upload(data, self.app.project)["id"]
        self.app.post(
            self.app.table + "/versions/1/refresh", {"token": token, "epoch": 0, "confirm": True}
        )

    def save(self, sql, *, join=False):
        result = self.app.ask(
            fixtures.query(sql),
            fixtures.reply(answer="Первый регион — [[1:1:1]]."),
            expected="join" if join else "done",
        )
        if join:
            self.app.post(self.base + result["id"], {"query": 0}, 422)
            self.app.post(self.app.action, {"action": "join"})
            result = self.app.wait("done")
        self.assertEqual(self.app.invoke.call_count, 2)
        self.app.post("/assistant", {"enabled": False})
        return self.base + result["id"]

    def test_same_query_fresh_data_original_report_untouched(self):
        app = self.app
        url = self.save(fixtures.TOTAL)
        original = app.get(app.thread)["messages"][0]
        self.assertEqual(original["queries"][0]["rows"], [["N", 1000.5], ["S", 7]])
        # Importing a new unrelated table must not rebind the saved t1 alias.
        app.regions()
        self.refresh()
        current = app.post(url, {"query": 0})
        self.assertEqual(current["result"]["rows"], [["S", 115], ["N", 50]])
        self.assertIsNone(current["approval"])
        self.assertEqual(current["links"], [])
        self.assertEqual([s["versionId"] for s in current["tables"]], [2])
        self.assertEqual(app.get(app.thread)["messages"][0], {**original, "stale": True})
        self.assertEqual(app.invoke.call_count, 2)

    def test_read_only_request_bound_to_its_saved_report_and_project(self):
        app = self.app
        url = self.save(fixtures.TOTAL)
        for body in [
            {"query": -1},
            {"query": 1},
            {"query": True},
            {"query": 0, "sql": fixtures.JOIN},
        ]:
            self.assertEqual(app.post(url, body, 422)["code"], "invalid")
        foreign = app.client.confirm(app.client.upload(fixtures.REGIONS), name="Другой проект")
        other = url.replace(app.project, "/projects/" + foreign["projectId"])
        self.assertEqual(app.post(other, {"query": 0}, 404)["code"], "not_found")
        self.assertEqual(app.invoke.call_count, 2)

    def test_join_needs_new_approval_even_for_matching_row_counts(self):
        app = self.app
        app.regions()
        url = self.save(fixtures.JOIN, join=True)
        pending = app.post(url, {"query": 0})
        self.assertEqual(pending["links"][0]["joinedRows"], 3)
        self.assertIsNone(pending["result"])
        self.assertTrue(pending["approval"])
        self.refresh()
        rejected = app.post(url, {"query": 0, "approval": pending["approval"]}, 409)
        self.assertEqual(rejected["code"], "version_changed")
        updated = app.post(url, {"query": 0})
        self.assertNotEqual(updated["approval"], pending["approval"])
        self.assertIsNone(updated["result"])
        answer = app.post(url, {"query": 0, "approval": updated["approval"]})
        self.assertEqual(answer["result"]["rows"], [["North", 1], ["South", 2]])
        self.assertEqual(app.invoke.call_count, 2)

    def test_no_matching_keys_on_new_version(self):
        self.app.regions()
        url = self.save(fixtures.JOIN, join=True)
        self.refresh(b"amount,region,comment,password\n50,X,x,hidden\n")
        error = self.app.post(url, {"query": 0}, 409)
        self.assertEqual(error["code"], "replay_unavailable")
        self.assertEqual(self.app.invoke.call_count, 2)

    def test_hidden_amount_does_not_turn_into_a_silent_null_total(self):
        url = self.save(fixtures.TOTAL)
        path = self.app.table + "/versions/1/previews"
        action = {"kind": "rename_column", "columnId": "c1", "newName": "api_key"}
        draft = self.app.post(path, {"actions": [action]})
        self.app.post(path + "/" + draft["id"] + "/apply", {"key": "save"})
        error = self.app.post(url, {"query": 0}, 409)
        self.assertEqual(error["code"], "replay_unavailable")
        self.assertEqual(self.app.invoke.call_count, 2)
